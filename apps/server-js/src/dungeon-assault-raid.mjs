import {randomInt} from 'node:crypto';
import {DUNGEON_ROOMS} from './dungeon-assault-data.mjs';
import {DUNGEON_CENTER, DUNGEON_ENTRANCES, EDITABLE_ROOMS, getDungeonDoors} from './dungeon-assault-layout.mjs';
import packets from './packets.js';

const {PacketBuilder} = packets;
const EMPTY_ROOM = [0, 0, 0, 0];
const LETHAL_ROOMS = new Set([10, 11, 12, 14, 30, 31, 32, 33, 34]);
const ROOM_DAMAGE = new Map([
  [6, [0, 1]], [9, [0, 1]], [13, [0, 3]], [16, [1, 0]], [22, [0, 2]],
  [24, [1, 1]], [27, [2, 0]], [28, [1, 0]],
]);
const OFFERING_TARGETS = new Set([1, 3, 4, 10, 11, 16]); // Goblins and orcs.
const DEFENCE_BUFF = 1;
const SNEAK_BUFF = 2;
const GLAMOUR = 4;
const ABILITY_USED = 1;
const INCAPACITATED = 2;
const DEAD = 4;
const DRAGON_FIRE = 8;
const INJURED = INCAPACITATED | DEAD;
const REVEAL_ENTRANCE = 4;
const EXPLORE = 8;
const ENCOUNTER = 16;
const RECOVER = 32;
const HOARD = 64;
const FINISHED = 128;

function setBit(words, id) { words[id >>> 5] |= 1 << (id & 31); }

function roomIsMonster(type) { return type >= 15 && type <= 34; }
function healthy(raider) { return raider && !(raider.status & INJURED); }

export function openDungeonRaid(defenderId, defender, party) {
  const rooms = Array(49).fill(0);
  for (const [index, room] of EDITABLE_ROOMS.entries()) rooms[room] = defender.rooms[index];
  for (const entrance of DUNGEON_ENTRANCES) rooms[entrance] = 3;
  rooms[DUNGEON_CENTER] = 2;
  return {defenderId, defenderName: defender.name, rooms, passages: [...defender.passages],
    roomStats: rooms.map(type => [...(DUNGEON_ROOMS.get(type)?.stats ?? EMPTY_ROOM)]),
    party: party.map(raider => ({...raider, stats: [...raider.stats], initialUpgrades: raider.upgrades, buffs: 0})),
    treasure: defender.treasure, renown: defender.renown,
    visiblePassages: [0, 0, 0], seen: new Set(DUNGEON_ENTRANCES), cleared: new Set(),
    phase: REVEAL_ENTRANCE, room: -1, target: -1, raider: 255, outcome: 0, protectionTier: 0};
}

export function encodeDungeonRaid(raid) {
  const packet = new PacketBuilder();
  for (const word of raid.visiblePassages) packet.u32(word);
  for (const room of EDITABLE_ROOMS) {
    if (raid.seen.has(room)) packet.u8(raid.rooms[room]).raw(raid.roomStats[room]);
    else packet.u8(0).raw(EMPTY_ROOM);
  }
  for (const set of [raid.seen, raid.cleared]) {
    const mask = [0, 0];
    for (const room of set) setBit(mask, room);
    const [low, high] = mask;
    // The hoard at index 24 is implicit. The high bit represents entrance 48.
    packet.u24(low).u16(high).u8(((low >>> 24) & 254) | ((high >>> 16) & 1));
  }
  packet.u8(raid.room).u8(raid.target);
  for (let slot = 0; slot < 4; slot++) {
    const raider = raid.party[slot];
    if (raider) packet.u8(raider.type).raw(raider.stats).u8(raider.status).u8(raider.buffs).u8(raider.upgrades);
    else packet.raw([0, 0, 0, 0, 0, 0, 0, 0]);
  }
  return packet.u8(raid.raider).u8(raid.outcome).u8(raid.phase).u8(0).u8(raid.protectionTier)
    .jagex_string(raid.defenderName).finish();
}

function approach(raid, target) {
  // Reach a room through cleared passages before entering it.
  if (raid.room === target || getDungeonDoors(raid.passages, target).some(door => door.next === raid.room)) return raid.room;
  const reachable = new Set([raid.room]);
  for (const room of reachable) {
    for (const {next} of getDungeonDoors(raid.passages, room)) {
      if (next === target) return room;
      if (raid.cleared.has(next)) reachable.add(next);
    }
  }
  return undefined;
}

function revealRoom(raid, room) {
  raid.seen.add(room);
  let mask = 0;
  for (const {id, side} of getDungeonDoors(raid.passages, room)) {
    setBit(raid.visiblePassages, id);
    mask |= 1 << side;
  }
  return [raid.rooms[room], ...raid.roomStats[room], mask];
}

function advanceTo(raid, room) {
  if (raid.room !== room && raid.rooms[raid.room] === 20) raid.cleared.delete(raid.room);
  raid.room = room;
}

export function moveDungeonRaider(raid, target, slot) {
  const raider = raid.party[slot];
  if (!healthy(raider) || target >= raid.rooms.length) return null;
  const choosingEntrance = raid.phase === REVEAL_ENTRANCE;
  if (choosingEntrance) {
    if (!DUNGEON_ENTRANCES.includes(target)) return null;
  } else {
    if (raid.phase !== EXPLORE) return null;
    const from = approach(raid, target);
    if (from === undefined) return null;
    advanceTo(raid, from);
  }
  const tile = revealRoom(raid, target);
  raid.target = target;
  raid.raider = slot;
  const type = raid.rooms[target];
  if (type <= 3 || raid.cleared.has(target)) {
    if (target !== DUNGEON_CENTER) raid.cleared.add(target);
    advanceTo(raid, target);
    raid.phase = target === DUNGEON_CENTER ? HOARD : EXPLORE;
  } else raid.phase = ENCOUNTER;
  return {packet: Buffer.of(target, slot, ...tile), atHoard: raid.phase === HOARD};
}

function skillCheck(defense, attack) {
  if (!attack) return !defense && randomInt(2) === 0;
  if (!defense) return true;
  const margin = attack - defense;
  if (margin < -10) return false;
  if (margin > 10) return true;
  const roll = randomInt(1 + (1 << Math.abs(margin)));
  return margin < 0 ? roll === 0 : roll !== 0;
}

function clearRoom(raid) {
  raid.cleared.add(raid.target);
  advanceTo(raid, raid.target);
  resetEncounter(raid);
}

function resetEncounter(raid) {
  for (const member of raid.party) member.buffs = 0;
  raid.phase = EXPLORE;
}

function finishRaid(raid, outcome) {
  raid.phase = FINISHED;
  raid.outcome = outcome;
  if (outcome !== 1) applyFailedRaidCasualties(raid);
}

export function applyFailedRaidCasualties(raid) {
  for (const member of raid.party) if (member.type === 31) markDead(member);
}

function markDead(raider) {
  raider.status = (raider.status & ~INCAPACITATED) | DEAD;
  raider.upgrades = 255;
}

function markIncapacitated(raider) {
  raider.status |= INCAPACITATED;
  raider.upgrades = 3;
}

function offeringTarget(target, caster) {
  return healthy(target) && target !== caster && OFFERING_TARGETS.has(target.type);
}

function reviveTarget(target) {
  return target && (target.status & DEAD) && target.stats[1] > 0;
}

function raiseMonsterDetection(raid, room, amount, nearby = false) {
  for (const [index, type] of raid.rooms.entries()) {
    if (!roomIsMonster(type) || raid.cleared.has(index)) continue;
    if (nearby && (room === index || Math.abs(room % 7 - index % 7) > 1 ||
        Math.abs(Math.trunc(room / 7) - Math.trunc(index / 7)) > 1)) continue;
    raid.roomStats[index][3] += amount;
  }
}

function applyRoomEntryEffects(raid, room) {
  if (raid.rooms[room] === 35) raiseMonsterDetection(raid, room, 1);
  if (raid.rooms[room] === 28) raiseMonsterDetection(raid, room, 2, true);
}

function applyRoomTriggerEffects(raid, room) {
  if (raid.rooms[room] === 36) raiseMonsterDetection(raid, room, 2);
}

function applyRoomDamage(raid, raider) {
  const type = raid.rooms[raid.target];
  const damage = ROOM_DAMAGE.get(type);
  if (damage) {
    const [attackLoss, defenceLoss] = damage;
    const [attack, defence] = raider.stats;
    raider.stats[0] = Math.max(0, attack - attackLoss);
    if (raider.type === 29) {
      const needed = defenceLoss + Math.max(0, attackLoss - attack);
      const absorbed = Math.min(needed, Math.max(0, defence - 1));
      raider.stats[1] -= absorbed;
      if (raider.stats[0] < needed - absorbed) markDead(raider);
      else raider.stats[0] -= needed - absorbed;
    } else if (defence > defenceLoss) raider.stats[1] -= defenceLoss;
    else markDead(raider);
  }
  if (type === 32) {
    const base = DUNGEON_ROOMS.get(type).stats;
    const stats = raid.roomStats[raid.target];
    stats[0] = Math.min(2 * base[0], stats[0] + 1);
    stats[1] = Math.min(2 * base[1], stats[1] + 1);
  }
}

function loseEncounter(raid, raider, lethal) {
  if (lethal && raid.rooms[raid.target] !== 10) {
    if (raider.type === 30) lethal = false;
    if (raider.type === 17 && raider.stats[1] > 1) {
      raider.stats[1]--;
      lethal = false;
    }
  }
  if (lethal || raider.type === 23) markDead(raider);
  else markIncapacitated(raider);
  applyRoomDamage(raid, raider);
  raid.target = raid.room;
  resetEncounter(raid);
  if (!raid.party.some(healthy)) finishRaid(raid, 4);
  else if (raider.type === 16 && !(raider.status & ABILITY_USED) && raider.stats[1] > 0 &&
      raid.party.some(target => offeringTarget(target, raider))) raid.phase = RECOVER;
  return raider.status & DEAD ? 2048 : 0;
}

export function fightDungeonEncounter(raid, strategy, roll = skillCheck) {
  if (raid.phase !== ENCOUNTER) return null;
  const room = raid.rooms[raid.target];
  const stats = raid.roomStats[raid.target];
  const raider = raid.party[raid.raider];
  let [attack, defence, dodge, sneak] = raider.stats;
  const stealth = raid.party.filter(member => healthy(member) && member.type === 21).length;
  const buffs = raider.buffs;
  sneak = Math.max(0, sneak * (buffs & SNEAK_BUFF ? 2 : 1) - stealth);
  if (room <= 14) {
    if (room === 8) clearRoom(raid);
    const lethal = room === 12 ? roll(stats[0], raider.stats[1]) : LETHAL_ROOMS.has(room);
    if (([4, 7, 10].includes(room) && raider.type === 7) || roll(stats[3], sneak)) {
      clearRoom(raid);
      return 36864;
    }
    if (roll(stats[2], dodge)) {
      clearRoom(raid);
      return 20480;
    }
    return loseEncounter(raid, raider, lethal);
  }
  if (room >= 35) {
    const avoided = room === 35 ? roll(stats[3], sneak) : roll(stats[2], dodge);
    if (!avoided) {
      if (room === 35) applyRoomEntryEffects(raid, raid.target);
      else applyRoomTriggerEffects(raid, raid.target);
    }
    clearRoom(raid);
    return avoided ? 36864 : 0;
  }
  const detected = roll(sneak, stats[3]);
  if (detected) applyRoomEntryEffects(raid, raid.target);
  if (room === 21 && !detected) {
    advanceTo(raid, raid.target);
    resetEncounter(raid);
    return 0;
  }
  if (buffs & DEFENCE_BUFF) defence *= 2;
  const glamour = buffs & GLAMOUR;
  const monsterAttack = Math.max(0, (glamour ? (stats[0] + 1) >> 1 : stats[0]) - stealth);
  const monsterDefence = glamour ? (stats[1] + 1) >> 1 : stats[1];
  if (room === 34 && defence * 2 <= monsterAttack) {
    finishRaid(raid, 3);
    return 32768;
  }
  const lethal = LETHAL_ROOMS.has(room);
  const flee = strategy === 2;
  if (strategy === 1) {
    attack++;
    defence--;
  }
  let attackFirst = (!detected || raider.type === 23) && !flee;
  let result = (detected ? 16384 : 0) | (attackFirst ? 8192 : 0) | (flee ? 32768 : 0);
  let endured = false;
  for (let exchange = 1; ; exchange++) {
    if (attackFirst) {
      let strength = flee ? dodge : attack;
      const opposition = flee ? stats[2] : monsterDefence;
      if (!flee && raider.type === 18 && !(result & 1024)) {
        strength *= 2;
        result |= 1024;
      }
      if (roll(opposition, strength) || exchange > 100) {
        if (flee) {
          raid.target = raid.room;
          resetEncounter(raid);
          return result | 4096 | Math.min(5, exchange);
        }
        if (room !== 26 || endured) {
          clearRoom(raid);
          return result | 4096 | Math.min(5, exchange);
        }
        endured = true;
        result |= 512;
      }
      const cannotWin = strength === 0 && opposition !== 0 || opposition > strength + 10;
      const cannotLose = stats[0] === 0 && raider.stats[1] !== 0 || raider.stats[1] > stats[0] + 10;
      if (cannotWin && cannotLose) {
        if (flee) {
          raid.target = raid.room;
          resetEncounter(raid);
        } else clearRoom(raid);
        return result | 4096 | 5;
      }
    }
    attackFirst = true;
    if (roll(defence, monsterAttack)) {
      if (raider.type === 27 && !(result & 1024)) {
        result |= 1024;
        continue;
      }
      return result | loseEncounter(raid, raider, lethal) | Math.min(5, exchange);
    }
  }
}

export function useDungeonRaiderAbility(raid, packet) {
  const [slot, target, second] = packet;
  const caster = raid.party[slot];
  if (!caster || caster.status & ABILITY_USED) return null;
  const {phase} = raid;
  const receiver = raid.party[target];
  const current = slot === raid.raider;
  const atTile = room => room < raid.rooms.length && room !== DUNGEON_CENTER;
  // Each response starts with the raid slot. The service handles the length prefix.
  const buff = {5: DEFENCE_BUFF, 14: GLAMOUR, 34: SNEAK_BUFF}[caster.type];
  if (buff) {
    if (phase !== EXPLORE || !healthy(caster) || !healthy(receiver) || receiver.buffs & buff || packet.length !== 2)
      return null;
    caster.status |= ABILITY_USED;
    receiver.buffs |= buff;
    return packet;
  }
  if (caster.type === 16) { // Offering
    const available = phase === RECOVER && current || phase === FINISHED && caster.status === (DRAGON_FIRE | DEAD);
    if (!available || !caster.stats[1] || !offeringTarget(receiver, caster) || packet.length !== 2) return null;
    markDead(receiver);
    caster.status &= ~INJURED;
    caster.upgrades = caster.initialUpgrades;
    raid.phase = EXPLORE;
    return packet;
  }
  if (!healthy(caster)) return null;
  switch (caster.type) {
    case 9: // Revive
      if (!(phase === EXPLORE || phase === RECOVER && current || phase === FINISHED && caster.status === 0) ||
          !reviveTarget(receiver) || packet.length !== 2) return null;
      receiver.status &= ~DEAD;
      markIncapacitated(receiver);
      if (phase === RECOVER) raid.phase = EXPLORE;
      break;
    case 11: // Retreat
      if (phase !== ENCOUNTER || !current || packet.length !== 1) return null;
      raid.target = raid.room;
      raid.phase = EXPLORE;
      break;
    case 12: // Summon Zombie
    case 28: { // Scout
      if (phase !== EXPLORE || !atTile(target) || approach(raid, target) === undefined || packet.length !== 2) return null;
      if (caster.type === 12) {
        applyRoomEntryEffects(raid, target);
        applyRoomTriggerEffects(raid, target);
      }
      caster.status |= ABILITY_USED;
      return Buffer.of(slot, target, ...revealRoom(raid, target));
    }
    case 19: // Circumvent
      if (phase !== ENCOUNTER || !current || packet.length !== 1) return null;
      clearRoom(raid);
      break;
    case 25: // Reconnoitre
      if (phase !== REVEAL_ENTRANCE || !atTile(target) || !atTile(second) || target === second ||
          raid.seen.has(target) || raid.seen.has(second) || packet.length !== 3) return null;
      caster.status |= ABILITY_USED;
      return Buffer.of(slot, target, second, ...revealRoom(raid, target), ...revealRoom(raid, second));
    case 29: // Dark Arts
      if (phase !== ENCOUNTER || !current || packet.length !== 3 || !second || (!target && caster.stats[0] !== 0) ||
          target + second !== caster.stats[0] + caster.stats[1]) return null;
      caster.stats[0] = target;
      caster.stats[1] = second;
      break;
    case 31: // Master of Chaos
      if (phase !== ENCOUNTER || !current || caster === receiver || !healthy(receiver) || packet.length !== 2) return null;
      markDead(receiver);
      clearRoom(raid);
      return packet;
    default:
      return null;
  }
  caster.status |= ABILITY_USED;
  return packet;
}

export function resumeDungeonRaid(raid) {
  if (raid.phase !== RECOVER && raid.phase !== EXPLORE) return false;
  raid.phase = EXPLORE;
  return true;
}

export function raidHoard(raid) {
  return new PacketBuilder().u24(raid.treasure).u24(raid.renown).u24(raid.bounty ?? 0).finish();
}

export function stealDungeonTreasure(raid, amount, available, attackerRenown, below = randomInt) {
  if (raid.phase !== HOARD) return null;
  const survivors = raid.party.filter(healthy);
  const capacity = 100 * survivors.reduce((sum, member) => sum + member.stats.reduce((total, stat) => total + stat, 0), 0);
  if (amount > Math.min(raid.treasure, capacity, 50000)) return null;
  // Another raid or a purchase may have reduced the hoard after it was shown to this party.
  amount = Math.min(amount, available);
  const specialists = survivors.filter(member => member.type === 20).length;
  const ratingAdjustment = Math.max(0, 0.75 - raid.renown / Math.max(1, attackerRenown));
  const wakeRisk = Math.min(1, amount / raid.treasure * (0.9 - specialists * 0.08) +
    ratingAdjustment + 0.1 - specialists * 0.02 + raid.protectionTier * 0.25);
  const woke = below(1000000) < wakeRisk * 1000000;
  let hit = 0;
  if (woke) {
    for (const [slot, member] of raid.party.entries()) {
      if (!healthy(member) || member.type === 33 || below(3)) continue;
      if (member.type === 17 && member.stats[1] > 1) {
        member.stats[1]--;
        markIncapacitated(member);
      } else if (member.type === 30) markIncapacitated(member);
      else markDead(member);
      member.status |= DRAGON_FIRE;
      hit |= 1 << slot;
    }
  }
  finishRaid(raid, woke ? 2 : 1);
  return {stolen: woke ? 0 : amount, packet: new PacketBuilder().u16(amount).u8(woke ? 16 | hit : 0).finish()};
}
