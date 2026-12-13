import {randomInt} from 'node:crypto';
import {accountRecordCrc} from '../../launcher/browser-loader/escape-account-service.mjs';
import {DUNGEON_RAIDERS, DUNGEON_ROOMS} from './dungeon-assault-data.mjs';
import {accrueDungeonIncome, creditDungeonRenown, creditDungeonTreasure, dungeonBounty, dungeonRaidStake,
  raidProtection, raidTreasureReward, recordDungeonTheft} from './dungeon-assault-economy.mjs';
import {EDITABLE_ROOMS, generateDungeonPassages} from './dungeon-assault-layout.mjs';
import {applyFailedRaidCasualties, encodeDungeonRaid, fightDungeonEncounter, moveDungeonRaider, openDungeonRaid, raidHoard,
  resumeDungeonRaid, stealDungeonTreasure, useDungeonRaiderAbility} from './dungeon-assault-raid.mjs';
import {encode_base37} from './base37.js';
import packets from './packets.js';

const {PacketBuilder} = packets;
const PROFILE_KEY = 'funorb.dungeon-assault.profiles';
const RAIDER_SLOTS = 8;
const INITIAL_RENOWN = 2500;
const INITIAL_TREASURE = 2500;
const MASTERY_PRICES = [2500, 5000, 10000, 20000];
const ARTIFACT_TITLE_COUNTS = [1, 2, 3, 5, 10, 25];
const MASTERY_TITLE_COUNTS = [1, 2, 3, 5, 10, 15, 25, 50];
const RAID_STREAK_TITLES = [2, 3, 4, 5, 6, 7, 8, 9, 10];
const ACHIEVEMENT_TITLES = [6, 11, 12, 13, 7];
const cp1252 = new TextDecoder('windows-1252');

function newProfile(name, time) {
  return {name, published: false, title: 255, renown: INITIAL_RENOWN, treasure: INITIAL_TREASURE,
    peakRenown: INITIAL_RENOWN, renownBeforeLosses: INITIAL_RENOWN, incomeAt: time,
    stage: 0, raidWins: 0, raidLosses: 0, defenseWins: 0, defenseLosses: 0,
    passages: generateDungeonPassages(), rooms: Array(EDITABLE_ROOMS.length).fill(0), roster: Array(RAIDER_SLOTS).fill(null),
    masteryBuilt: Array(6).fill(0), masteryCollected: Array(6).fill(0), artifacts: 0, streak: 0, achievements: []};
}

function writeRaidHistory(packet, history = []) {
  for (let i = 0; i < 10; i++) {
    const entry = history[i];
    packet.u64(entry ? encode_base37(entry.name) : 0n).u24(entry?.renownChange ?? 0);
  }
}

function encodeProfile(profile) {
  const {published, renown, treasure, title, passages, rooms, roster, masteryCollected, masteryBuilt, artifacts, streak} = profile;
  const raidWins = profile.raidWins ?? 0, defenseWins = profile.defenseWins ?? 0;
  const packet = new PacketBuilder().u8(Number(published)).u32(renown)
    .u32(profile.renownBeforeLosses ?? profile.peakRenown ?? renown)
    .u32(treasure).u32(profile.peakRenown ?? renown)
    .u32(0).u32(-1).u8(profile.stage ?? 0);
  packet.u24(raidWins + (profile.raidLosses ?? 0)).u24(raidWins).u16(0)
    .u24(defenseWins + (profile.defenseLosses ?? 0)).u24(defenseWins).u16(0);
  packet.u8(title).u8(0);
  for (const word of passages) packet.u32(word);
  for (const id of rooms) packet.u8(id).raw(DUNGEON_ROOMS.get(id).stats);
  for (const raider of roster) {
    if (raider) packet.u8(raider.type).raw(raider.stats).u8(raider.upgrades);
    else packet.raw([0, 0, 0, 0, 0, 0]);
  }
  for (const count of masteryCollected) packet.u16(count);
  packet.raw(masteryBuilt).u16(artifacts).u32(-1).u8(streak);
  writeRaidHistory(packet, profile.raidHistory);
  writeRaidHistory(packet, profile.defenseHistory);
  for (let i = 0; i < 10; i++) packet.u64(0xffffffffffffffffn).u32(-1);
  return packet.u8(profile.bountyStreak ?? 0).u16(0).u32(profile.earnedTreasure ?? 0).u32(0).u32(-1).finish();
}

function applyConstruction(profile, changes) {
  if (changes.length !== EDITABLE_ROOMS.length) return false;
  let cost = 0;
  for (const [index, id] of changes.entries()) {
    if (!id) continue; // An untouched room is sent as zero.
    const room = DUNGEON_ROOMS.get(id);
    if (!room || room.renown > (profile.peakRenown ?? profile.renown)) return false;
    cost += room.cost - (DUNGEON_ROOMS.get(profile.rooms[index]).cost >> 1);
    profile.rooms[index] = id;
  }
  if (cost > profile.treasure) return false;
  profile.treasure -= Math.max(0, cost);
  return true;
}

function applyRecruitment(profile, changes) {
  if (changes.length !== RAIDER_SLOTS) return false;
  let cost = 0;
  for (const [slot, id] of changes.entries()) {
    if (id === 255) continue;
    const previous = profile.roster[slot];
    if (!id) {
      profile.roster[slot] = null;
      continue;
    }
    const raider = DUNGEON_RAIDERS.get(id);
    if (!raider || raider.renown > (profile.peakRenown ?? profile.renown)) return false;
    const price = Math.max(0, raider.cost - profile.masteryCollected[3] * 50);
    cost += previous?.type === id ? price >> 1 : price;
    profile.roster[slot] = {type: id, stats: raider.stats, upgrades: 0};
  }
  if (cost > profile.treasure) return false;
  profile.treasure -= cost;
  return true;
}

function buildMasteryOrb(profile, id) {
  const price = MASTERY_PRICES[id];
  if (price === undefined) return false;
  const total = profile.masteryBuilt[id] + profile.masteryCollected[id];
  if (id !== 0 && total >= 5 || profile.masteryBuilt[id] === 255) return false;
  const cost = Math.trunc(price * (total + 10) / 10);
  if (cost > profile.treasure) return false;
  profile.masteryBuilt[id]++;
  profile.treasure -= cost;
  return true;
}

function hasTitle(profile, id) {
  if (id === 255) return true;
  const title = id & 127;
  if (title >= 48) return profile.achievements.includes(ACHIEVEMENT_TITLES[title - 48]);
  if (title >= 32) return profile.streak >= RAID_STREAK_TITLES[title - 32];
  if (title >= 16) return profile.masteryCollected.reduce((sum, amount) => sum + amount, 0) >= MASTERY_TITLE_COUNTS[title - 16];
  return profile.artifacts >= ARTIFACT_TITLE_COUNTS[title];
}

function achievementWords(profile) {
  const words = Array(8).fill(0);
  for (const id of profile.achievements) words[id >>> 5] |= 1 << (id & 31);
  const packet = new PacketBuilder().u8(words.length);
  for (const word of words) packet.u32(word);
  return packet.finish();
}

function markedName(bytes) {
  if (bytes.length < 2 || bytes[0] !== 0 || bytes.indexOf(0, 1) !== bytes.length - 1) return null;
  return cp1252.decode(bytes.subarray(1, -1)).trim();
}

const normalize = name => name.toLowerCase().replaceAll('_', ' ');

export function createDungeonAssaultService({storage, send, now = Date.now, lootRoll = randomInt}) {
  const profiles = new Map(JSON.parse(storage.getItem(PROFILE_KEY) ?? '[]'));
  const startup = now();
  const connections = new Map();
  const targets = new WeakMap();
  const raids = new Map();
  let migrated = false;
  for (const profile of profiles.values()) {
    if (profile.incomeAt !== undefined) continue;
    profile.incomeAt = startup;
    migrated = true;
  }
  if (migrated) storage.setItem(PROFILE_KEY, JSON.stringify([...profiles]));

  function saveProfiles(...updates) {
    const next = new Map(profiles);
    for (const [key, profile] of updates) next.set(key, profile);
    storage.setItem(PROFILE_KEY, JSON.stringify([...next].filter(([id]) => id !== 'local-computer')));
    for (const [key, profile] of updates) profiles.set(key, profile);
  }

  function sendProfile(player, profile) { send(player, 55, encodeProfile(profile)); }

  function openRaidScreen(player, raid) {
    send(player, 62, encodeDungeonRaid(raid));
    if (raid.room === 24 && !raid.outcome) send(player, 67, raidHoard(raid));
  }

  function showHoard(key, attacker, raid, time) {
    const defender = {...accrueDungeonIncome(profiles.get(raid.defenderId), time)};
    raid.reachedHoard = true;
    raid.treasure = Math.min(0xffffff, defender.treasure);
    raid.renown = Math.min(0xffffff, defender.renown);
    raid.bounty = dungeonBounty(defender, time);
    if (!raid.bounty) return null;
    const updated = {...attacker, bountyStreak: Math.min(255, (attacker.bountyStreak ?? 0) + 1)};
    creditDungeonTreasure(updated, raid.bounty);
    defender.bountyClaimedAt = time;
    saveProfiles([key, updated], [raid.defenderId, defender]);
    return updated;
  }

  function updateRaidRoster(profile, raid) {
    for (const {slot, stats, upgrades} of raid.party) Object.assign(profile.roster[slot], {stats, upgrades});
  }

  function saveAftermath(key, profile, raid, next) {
    const updated = structuredClone(profile);
    for (const [index, member] of next.party.entries()) {
      const previous = raid.party[index];
      if (member.upgrades === previous.upgrades) continue;
      const current = updated.roster[member.slot];
      // Another session may have replaced this raider after settlement.
      if (current?.type === previous.type && current.upgrades === previous.upgrades)
        current.upgrades = member.upgrades;
    }
    saveProfiles([key, updated]);
    return updated;
  }

  function settleRaid(player, raid, stolen, time) {
    if (raid.settled) return;
    const key = String(player.playerId);
    const attacker = structuredClone(accrueDungeonIncome(profiles.get(key), time));
    const defender = {...accrueDungeonIncome(profiles.get(raid.defenderId), time)};
    const success = raid.outcome === 1;
    const attackerRenown = attacker.renown, defenderRenown = defender.renown;
    if (stolen > 0) {
      const {treasure, repaid} = raidTreasureReward(attacker, stolen);
      creditDungeonTreasure(attacker, treasure);
      creditDungeonRenown(attacker, stolen, repaid);
      defender.treasure -= stolen;
      creditDungeonRenown(defender, -stolen);
      recordDungeonTheft(defender, key, time);
    } else if (!raid.reachedHoard) {
      creditDungeonRenown(attacker, -raid.stake);
      creditDungeonRenown(defender, attackerRenown - attacker.renown);
    }
    attacker.raidHistory = [{name: defender.name, renownChange: attacker.renown - attackerRenown},
      ...(attacker.raidHistory ?? []).slice(0, 9)];
    defender.defenseHistory = [{name: attacker.name, renownChange: defender.renown - defenderRenown},
      ...(defender.defenseHistory ?? []).slice(0, 9)];
    const attackCounter = success ? 'raidWins' : 'raidLosses';
    const defenseCounter = success ? 'defenseLosses' : 'defenseWins';
    attacker[attackCounter] = (attacker[attackCounter] ?? 0) + 1;
    defender[defenseCounter] = (defender[defenseCounter] ?? 0) + 1;
    attacker.streak = success ? Math.min(255, attacker.streak + 1) : 0;
    if (!raid.bounty) attacker.bountyStreak = 0;
    updateRaidRoster(attacker, raid);
    saveProfiles([key, attacker], [raid.defenderId, defender]);
    raid.settled = true;
    raids.set(key, raid);
    for (const [id, profile] of [[key, attacker], [raid.defenderId, defender]]) {
      for (const peer of connections.get(id) ?? []) sendProfile(peer, profile);
    }
  }

  function lookupPage(player, opcode, offset, limit, time, name) {
    const rows = [...profiles.values()].filter(profile => profile.published)
      .map(profile => accrueDungeonIncome(profile, time))
      .sort((a, b) => b.renown - a.renown || a.name.localeCompare(b.name));
    if (name !== undefined) {
      const position = rows.findIndex(row => normalize(row.name) === normalize(name));
      offset = Math.max(0, position - Math.floor(limit / 2));
    }
    const page = rows.slice(offset, offset + Math.min(limit, 10));
    const packet = new PacketBuilder().u24(rows.length).u24(offset).u8(page.length);
    for (const row of page) {
      // The client targets raids by the first name and draws the second in the table.
      packet.jagex_string(row.name).jagex_string(row.name).jagex_string('').jagex_string('')
        .u8(row.title).u8(255).u8(255).u24(Math.min(0xffffff, row.renown)).u24(0).u24(dungeonBounty(row, time));
    }
    send(player, opcode, packet.finish());
  }

  return {
    setLocalAiPlayer(enabled) {
      const key = 'local-computer';
      if (enabled && !profiles.has(key)) {
        const dungeon = newProfile('Computer AI', now());
        dungeon.published = true;
        dungeon.rooms = dungeon.rooms.map((_, slot) => [4, 5, 15, 16, 0][slot % 5]);
        profiles.set(key, dungeon);
      }
      const computer = profiles.get(key);
      if (computer) computer.published = enabled;
    },
    clientLengths: {56: 8, 57: 44, 58: 0, 59: 1, 60: -1, 61: 3, 62: 0, 63: 2, 64: -1, 65: 0, 66: 0,
      67: 0, 68: 0, 69: 2, 70: 4, 71: -1, 72: 1, 73: 1},
    serverLengths: {54: -1, 55: 704, 56: -2, 57: -2, 58: 0, 59: 8, 61: -1, 62: -2, 65: -1,
      66: 2, 67: 9, 68: 3, 70: 0, 72: 0},
    onLogin(player) {
      const key = String(player.playerId);
      const previous = profiles.get(key), time = now();
      const profile = previous ? accrueDungeonIncome(previous, time) : newProfile(player.accountName, time);
      if (profile !== previous) saveProfiles([key, profile]);
      const peers = connections.get(key) ?? new Set();
      peers.add(player);
      connections.set(key, peers);
      send(player, 54, achievementWords(profile));
      sendProfile(player, profile);
      const raid = raids.get(key);
      if (raid && !raid.settled) openRaidScreen(player, raid);
    },
    disconnect(player) {
      const key = String(player.playerId);
      const peers = connections.get(key);
      if (peers?.delete(player) && !peers.size) connections.delete(key);
    },
    handle(player, opcode, bytes) {
      const key = String(player.playerId);
      const previous = profiles.get(key);
      if (!previous) return false;
      const time = now();
      const profile = accrueDungeonIncome(previous, time);
      const packet = Buffer.from(bytes);
      if (opcode === 4) {
        if (packet.length === 1 && packet[0] === 2) {
          send(player, 3, Buffer.concat([Buffer.of(0), achievementWords(profile)]));
        } else if (packet.length === 23 && packet[0] === 1 &&
          accountRecordCrc(packet.subarray(0, -4)) === packet.readUInt32BE(packet.length - 4)) {
          if (!profile.achievements.includes(packet[1])) {
            const updated = {...profile, achievements: [...profile.achievements, packet[1]]};
            saveProfiles([key, updated]);
          }
          send(player, 3, Buffer.of(1));
        }
        return true;
      }
      if (opcode === 70) {
        lookupPage(player, 56, packet.readUIntBE(0, 3), packet[3], time);
        return true;
      }
      if (opcode === 71) {
        const name = markedName(packet.subarray(0, -1));
        if (name !== null) lookupPage(player, 57, 0, packet.at(-1), time, name);
        return true;
      }
      if (opcode === 60) {
        const name = markedName(packet);
        if (name === null) return true;
        const target = [...profiles].find(([id, candidate]) => id !== key && candidate.published && normalize(candidate.name) === normalize(name));
        const token = target ? randomInt(1, 65536) : 0;
        const protection = target ? raidProtection(target[1], key, time) : {tier: 0, expiry: 0};
        if (target) targets.set(player, {id: target[0], token});
        else targets.delete(player);
        send(player, 61, new PacketBuilder().jagex_string(target?.[1].name ?? name)
          .u16(token).u8(protection.tier).u32(protection.expiry).u8(Number(!target)).finish());
        return true;
      }
      const raid = raids.get(key);
      if (opcode === 61) {
        const target = targets.get(player);
        const defender = target && profiles.get(target.id);
        const party = profile.roster.flatMap((member, slot) => (packet[2] & (1 << slot)) && member && member.upgrades !== 255
          ? [{...member, slot, status: 0}] : []);
        if (raid && !raid.settled) openRaidScreen(player, raid);
        else if (defender && target.token === packet.readUInt16BE(0) && party.length && party.length <= 4 &&
            party.reduce((mask, member) => mask | (1 << member.slot), 0) === packet[2]) {
          targets.delete(player);
          const started = openDungeonRaid(target.id, accrueDungeonIncome(defender, time), party);
          started.stake = dungeonRaidStake(profile.renown);
          started.protectionTier = raidProtection(defender, key, time).tier;
          raids.set(key, started);
          openRaidScreen(player, started);
        } else send(player, 72, Buffer.alloc(0));
        return true;
      }
      if (opcode === 62) {
        if (raid && !raid.settled) {
          const next = structuredClone(raid);
          applyFailedRaidCasualties(next);
          settleRaid(player, next, 0, time);
        }
        raids.delete(key);
        send(player, 72, Buffer.alloc(0));
        return true;
      }
      if (opcode === 64) {
        if (!raid) return true;
        const next = structuredClone(raid);
        const result = useDungeonRaiderAbility(next, packet);
        if (!result) return true;
        const aftermath = raid.settled ? saveAftermath(key, profile, raid, next) : null;
        raids.set(key, next);
        send(player, 65, result);
        if (aftermath) for (const peer of connections.get(key) ?? []) sendProfile(peer, aftermath);
        return true;
      }
      if (raid && !raid.settled) {
        if (opcode === 63) {
          const next = structuredClone(raid);
          const move = moveDungeonRaider(next, packet[0], packet[1]);
          if (move) {
            const updated = move.atHoard ? showHoard(key, profile, next, time) : null;
            raids.set(key, next);
            send(player, 59, move.packet);
            if (updated) for (const peer of connections.get(key) ?? []) sendProfile(peer, updated);
            if (move.atHoard) send(player, 67, raidHoard(next));
          }
          return true;
        }
        if (opcode >= 65 && opcode <= 67) {
          const next = structuredClone(raid);
          const outcome = fightDungeonEncounter(next, opcode - 65);
          if (outcome !== null) {
            if (next.outcome) settleRaid(player, next, 0, time);
            else raids.set(key, next);
            send(player, 66, new PacketBuilder().u16(outcome).finish());
          }
          return true;
        }
        if (opcode === 68) {
          if (resumeDungeonRaid(raid)) send(player, 70, Buffer.alloc(0));
          return true;
        }
        if (opcode === 69) {
          const next = structuredClone(raid);
          const treasure = stealDungeonTreasure(next, packet.readUInt16BE(0), profiles.get(raid.defenderId).treasure,
            profile.renown, lootRoll);
          if (treasure) {
            settleRaid(player, next, treasure.stolen, time);
            send(player, 68, treasure.packet);
          }
          return true;
        }
        if (opcode === 56) {
          sendProfile(player, profile);
          return true;
        }
      }
      if (![56, 57, 58, 59, 72, 73].includes(opcode)) return false;
      const updated = structuredClone(profile);
      let accepted;
      switch (opcode) {
        case 56: accepted = applyRecruitment(updated, packet); break;
        case 57: accepted = applyConstruction(updated, packet); break;
        case 58: updated.published = true; accepted = true; break;
        case 59: accepted = hasTitle(profile, packet[0]); updated.title = packet[0]; break;
        case 72: accepted = packet[0] === 1; updated.stage = 1; break;
        case 73: accepted = buildMasteryOrb(updated, packet[0]); break;
      }
      if (accepted) {
        saveProfiles([key, updated]);
        for (const peer of connections.get(key)) sendProfile(peer, updated);
      } else sendProfile(player, profile);
      return true;
    },
  };
}
