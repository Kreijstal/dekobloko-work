import {randomInt} from 'node:crypto';
import packets from './packets.js';
import {deityFavourSpells} from '../../launcher/browser-loader/armies-spell-data.mjs';
import {unitDefinitions} from '../../launcher/browser-loader/armies-unit-data.mjs';
import {attackPower, hasLineOfSight, movementCost} from './armies-units.mjs';

const {PacketBuilder} = packets;
const TURN_TICKS = [12000, 9000, 7500, 6000, 4500, 3000, 1500];
const MAP_ROUNDS = [15, 20, 30];
const RUNE_CAPS = [0, 25, 75, 150, 0];
const GOD_IDS = [0, 1, 2, 3, 4, 5];
const TERRAIN_DAMAGE_PERCENT = [100, 100, 60, 80, 90, 90, 100, 100, 80, 70, 100, 100, 90, 100, 70, 90];
const STRUCTURE_INCOME = {7: 50, 8: 25, 9: 75, 14: 75};
const STRUCTURE_SCORE = {7: 10, 8: 2, 9: 5, 14: 5};
const TILE_AURAS = {43: 16, 53: 8, 58: 2, 59: 4, 63: 1};
const DWARF_CANNON = 34;
const JADE_VINE = 39;
const VINE_UPKEEP = 10;
const DIRECTIONS = [[1, 0], [0, -1], [0, 1], [-1, 0]];
const TICK_MS = 20;
const COMBAT_START_TIMEOUT_MS = 12000;
// The client caps a running presentation at 1,000 game ticks (20 seconds).
const COMBAT_FINISH_TIMEOUT_MS = 30000;
const SNAPSHOT_CHUNK_SIZE = 4800; // The client receives packets in a 5,000-byte buffer.

export const clientBattleLengths = {64: 0, 65: -1, 66: 0, 67: 0, 68: 0, 73: 3, 74: 0};
export const serverBattleLengths = {64: -2, 65: -2, 66: 0, 67: 4, 68: -1, 69: -1, 72: 1, 73: 1, 76: 3, 77: -2};

function parseMovement(packet) {
  if (packet.length < 6 || (packet[0] >>> 5) !== 0) return null;
  const steps = packet.readUInt16BE(0);
  const eventLength = 4 + Math.ceil(steps / 4);
  if (packet.length !== eventLength + 2) return null;
  return {steps, path: packet.subarray(0, eventLength),
    dx: packet.readInt8(eventLength), dy: packet.readInt8(eventLength + 1)};
}

function writeTileChanges(packet, tiles, map) {
  const changes = new PacketBuilder();
  let count = 0;
  let cursor = 0;
  for (const [index, tile] of tiles.entries()) {
    const terrainChanged = tile.terrain !== map.tiles[index].terrain;
    const shrine = tile.terrain === 11;
    const flags = (tile.corpse ? 1 : 0) | (terrainChanged || shrine ? 2 : 0) |
      (tile.resistance !== captureStrength(tile.terrain) ? 4 : 0) |
      (tile.owner >= 0 ? 16 : 0) | (tile.explicitOwner >= 0 ? 64 : 0);
    if (!flags) continue;
    while (cursor < index) {
      const skip = Math.min(127, index - cursor);
      changes.u8(128 | skip);
      cursor += skip;
    }
    changes.u8(flags);
    if (flags & 2) {
      changes.u8(tile.terrain);
      if (shrine) changes.u8((tile.godId << 4) | tile.godFavour);
    }
    if (flags & 16) changes.u8(tile.owner);
    if (flags & 4) changes.u8(tile.resistance);
    if (flags & 64) changes.u8(tile.explicitOwner);
    count++;
    cursor++;
  }
  packet.u16(count).raw(changes.finish());
}

function battleSnapshot({seed, rounds, theme, size, runeOption, units, opponents, playerMana, teamMana,
  active = 0, turn = 0, kingBlackDragonSummoned = false, turnsUsed, tiles = [], map}, seat) {
  const packet = new PacketBuilder().u32(seed).u16(rounds);
  for (const opponent of opponents) packet.raw(opponent.coat);
  packet.u8(128 | (theme << 3) | (size << 1) | Number(kingBlackDragonSummoned)).u8(1).u8(turn).u8(active);
  if (seat < 0) {
    for (const completed of turnsUsed) packet.u16(completed);
  } else {
    const {gods, favour, spells, runeCap} = opponents[seat];
    packet.u8(favour[6]).raw(gods ? gods.map(god => (god << 4) | favour[god]) : [0xf0, 0xf0, 0xf0])
      .u32(playerMana[seat]).u16(turnsUsed[seat]).u8(runeOption);
    if (runeOption) packet.raw(spells);
    if (RUNE_CAPS[runeOption]) packet.u16(runeCap);
  }
  for (const collected of teamMana) packet.u16(collected);
  writeTileChanges(packet, tiles, map);
  const livingUnits = units.filter(alive);
  packet.u16(livingUnits.length);
  for (const unit of livingUnits) {
    const flags = (unit.attacksRemaining & 3) | (unit.moved ? 4 : 0) |
      (unit.deployed ? 8 : 0) | (unit.poisoned ? 16 : 0);
    packet.u8(unit.x).u8(unit.y).u8(unit.type).u8((unit.owner << 5) | (unit.bonus & 7))
      .u16(flags).u8(unit.maximumStrength).u8(unit.strength)
      .u8(0).u8(0).u8(255).u8(0).u8(0).u8(0);
  }
  return packet.finish();
}

function sendOpening(battle, send, player, seat) {
  const flags = Number(battle.rated) | (battle.teamGame ? 2 : 0) | (battle.runeOption << 2);
  const packet = new PacketBuilder().u8(battle.clockOption).u8(flags).u8(battle.opponents.length).u8(seat);
  for (const {player} of battle.opponents) packet.jagex_string(player.accountName);
  send(player, seat < 0 ? 65 : 64, packet.finish());
  const snapshot = battleSnapshot(battle, seat);
  send(player, 77, new PacketBuilder().u16(snapshot.length).raw(snapshot.subarray(0, SNAPSHOT_CHUNK_SIZE)).finish());
  for (let offset = SNAPSHOT_CHUNK_SIZE; offset < snapshot.length; offset += SNAPSHOT_CHUNK_SIZE) {
    send(player, 77, snapshot.subarray(offset, offset + SNAPSHOT_CHUNK_SIZE));
  }
}

function captureStrength(terrain) {
  return terrain === 9 || terrain === 14 ? 15 : 10;
}

const effectiveStrength = unit => unit.strength + unit.bonus;
const alive = unit => effectiveStrength(unit) > 0;
const deployedCannon = unit => unit.type === DWARF_CANNON && unit.deployed;

function makeUnit(type, owner, x, y, startingLeader = false) {
  const definition = unitDefinitions[type];
  const maximumStrength = startingLeader ? 10 : definition.strength;
  return {type, owner, x, y, definition, maximumStrength, strength: maximumStrength,
    bonus: 0, poisoned: false, moved: false, attacksRemaining: definition.attacks, deployed: startingLeader};
}

function availableSpells(loadout) {
  const slots = Buffer.from(loadout.spells);
  const quantities = [...(loadout.spellQuantities ?? [])];
  for (let offset = 0; offset < slots.length; offset += 2) {
    const id = slots.readUInt16BE(offset);
    if (deityFavourSpells.has(id) && quantities[id] > 0) quantities[id]--;
    else slots.writeUInt16BE(65535, offset);
  }
  return slots;
}

function addFavour(favour, god) {
  favour[god] = Math.min(5, favour[god] + 1);
  favour[6] = Math.max(favour[6], favour[god]);
}

export function createArmiesBattle({members, options, maps, send, loadoutFor, awardRunes, consumeSpell,
  rated = false, rateResult, startUnratedRematch}) {
  const [clockOption, size, length, theme, isTeam, runeOption] = options;
  const count = members.length;
  const teamGame = Boolean(isTeam);
  const mapsForRoom = maps[theme]?.[size]?.filter(map => map.capacity >= count) ?? [];
  if (!mapsForRoom.length || count < 2 || (teamGame && count % 2 !== 0)) return null;
  const teams = members.map((_, seat) => teamGame ? seat & 1 : seat);
  const teamIds = [...new Set(teams)];
  const teamMana = teamIds.map(() => 0);
  const playerMana = members.map(() => 0);
  const rounds = MAP_ROUNDS[size] * (length + 1);
  const turnsUsed = members.map(() => 0);
  const eliminatedTeams = [];
  const viewers = new Set(members);
  const spectators = new Set();
  const clockTicks = TURN_TICKS[clockOption];
  let seed, map, opponents, units, tiles, structures, hasMapPortals, manaTarget;
  let active = 0;
  let turn = 0;
  let eliminated = 0;
  let kingBlackDragonSummoned = false;
  let ended = false;
  let deadline = 0;
  let combatId = 0;
  let pendingCombat;
  let result;
  let timer;
  let rematchVotes = 0;

  function initializeRound() {
    const nextSeed = randomInt(0x7fffffff);
    const nextMap = mapsForRoom[nextSeed % mapsForRoom.length];
    const startingUnits = nextMap.units.filter(unit => unit.owner >= 0 && unit.owner < count);
    if (startingUnits.length !== count || startingUnits.some(unit => unit.type !== 0) ||
        new Set(startingUnits.map(unit => unit.owner)).size !== count) return false;
    seed = nextSeed;
    map = nextMap;
    opponents = members.map(player => {
      const loadout = loadoutFor(player);
      const unlocked = GOD_IDS.filter(god => loadout.unlockMasks?.[god + 1]);
      // The client opens its chooser for accounts with additional gods.
      // A partial profile needs three unlocked choices to use that screen.
      const gods = unlocked.length >= 3 && unlocked.some(god => god >= 3) ? null
        : [...new Set([...unlocked, ...GOD_IDS])].slice(0, 3);
      const favour = GOD_IDS.map(god => Number(gods?.includes(god) ?? false));
      favour.push(1); // The final slot is neutral favour.
      return {player, coat: loadout.coat, unlockMasks: loadout.unlockMasks, gods, favour,
        spells: availableSpells(loadout), runeCap: RUNE_CAPS[runeOption]};
    });
    units = startingUnits.map(({type, owner, x, y}) => makeUnit(type, owner, x, y, true));
    tiles = map.tiles.map(tile => ({...tile, owner: teams[tile.owner] === undefined ? -1 : tile.owner,
      resistance: captureStrength(tile.terrain)}));
    structures = tiles.filter(tile => STRUCTURE_INCOME[tile.terrain]);
    hasMapPortals = tiles.some(tile => tile.terrain === 7 || tile.terrain === 11);
    const mapIncome = structures.reduce((sum, tile) => sum + STRUCTURE_INCOME[tile.terrain], 0);
    manaTarget = (Math.floor(mapIncome * Math.floor(2 * rounds / 3) / (teamIds.length * 500)) + 1) * 500;
    teamMana.fill(0);
    playerMana.fill(200);
    playerMana[0] = 150;
    turnsUsed.fill(0);
    eliminatedTeams.length = 0;
    active = turn = eliminated = combatId = rematchVotes = 0;
    deadline = 0;
    kingBlackDragonSummoned = ended = false;
    pendingCombat = result = undefined;
    return true;
  }

  function openingState() {
    return {seed, rounds, theme, size, runeOption, opponents, units, clockOption, teamGame,
      teamMana, playerMana, turnsUsed, active, turn, kingBlackDragonSummoned, map, tiles, rated};
  }

  function startRound() {
    const state = openingState();
    opponents.forEach((opponent, seat) => sendOpening(state, send, opponent.player, seat));
    for (const player of spectators) sendOpening(state, send, player, -1);
    startClock();
  }

  function waitingForGods() {
    return opponents.some(({gods}, seat) => !gods && !(eliminated & (1 << seat)));
  }

  function selectGods(seat, packet) {
    const opponent = opponents[seat];
    if (opponent.gods || (eliminated & (1 << seat)) || packet.length !== 2) return;
    const gods = [packet[0] & 31, packet[1] >>> 4, packet[1] & 15];
    if (new Set(gods).size !== 3 || gods.some(god =>
      !GOD_IDS.includes(god) || !opponent.unlockMasks?.[god + 1])) return;
    opponent.gods = gods;
    for (const god of gods) opponent.favour[god] = 1;
    if (!waitingForGods()) startClock();
  }

  function voteForRematch(seat) {
    if (!ended || viewers.size !== count) return;
    rematchVotes ^= 1 << seat;
    broadcast(72, Buffer.of(rematchVotes));
    if (rematchVotes === (1 << count) - 1) {
      if (!initializeRound()) {
        rematchVotes = 0;
        broadcast(72, Buffer.of(0));
        return;
      }
      rated = false;
      startUnratedRematch?.();
      startRound();
    }
  }

  function removeViewer(player) {
    viewers.delete(player);
    if (rematchVotes) {
      rematchVotes = 0;
      broadcast(72, Buffer.of(0));
    }
  }

  function broadcast(opcode, payload) {
    for (const player of viewers) send(player, opcode, payload);
    for (const player of spectators) send(player, opcode, payload);
  }

  function finish(ranking, winners) {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    pendingCombat = null;
    const outcome = new PacketBuilder().u8(winners).raw(ranking);
    for (const [seat, player] of members.entries()) {
      const earned = awardRunes && turnsUsed.every(used => used >= 3)
        ? (ranking.indexOf(teams[seat]) < winners ? 50 : 25) : 0;
      if (earned) awardRunes(player, earned, viewers.has(player));
      outcome.u8(earned).u16(0);
    }
    result = outcome.finish();
    if (rated) {
      const placements = new Map(ranking.map((team, index) => [team, index < winners || !winners ? 0 : index]));
      for (const tied of eliminatedTeams) {
        const best = Math.min(...tied.map(team => placements.get(team)));
        for (const team of tied) placements.set(team, best);
      }
      rateResult(members, teams.map(team => placements.get(team)));
    }
    broadcast(69, result);
  }

  function survivingTeams(mask) {
    return teamIds.filter(team => teams.some((value, seat) => value === team && !(mask & (1 << seat))));
  }

  function finishIfReady(atTurnEnd = false) {
    const surviving = survivingTeams(eliminated);
    const reachedTarget = atTurnEnd ? surviving.filter(team => teamMana[team] >= manaTarget) : [];
    const roundLimitReached = atTurnEnd && turnsUsed.every((used, seat) => used >= rounds || (eliminated & (1 << seat)));
    if (!roundLimitReached && surviving.length > 1 && !reachedTarget.length) return false;
    const structureScores = teamIds.map(team => structures.reduce((score, tile) =>
      score + (teams[tile.owner] === team ? STRUCTURE_SCORE[tile.terrain] : 0), 0));
    const reserves = teamIds.map(team => playerMana.reduce((sum, mana, seat) => sum + (teams[seat] === team ? mana : 0), 0));
    surviving.sort((a, b) => teamMana[b] - teamMana[a] || structureScores[b] - structureScores[a] ||
      reserves[b] - reserves[a] || a - b);
    const winners = reachedTarget.length || (teamGame ? Math.min(1, surviving.length) :
      surviving.filter(team => teamMana[team] === teamMana[surviving[0]]).length);
    finish([...surviving, ...eliminatedTeams.flat()], winners);
    return true;
  }

  function prepareTurn() {
    const team = teams[active];
    const seats = teams.filter(value => value === team).length;
    const survivors = teams.filter((value, seat) => value === team && !(eliminated & (1 << seat))).length;
    const heldUnits = new Map(units.filter(alive).map(unit => [unit.x + unit.y * map.width, unit]));
    for (const [index, tile] of tiles.entries()) {
      const base = STRUCTURE_INCOME[tile.terrain];
      if (!base || teams[tile.owner] !== team) continue;
      const occupant = heldUnits.get(index);
      const hostile = occupant && teams[occupant.owner] !== team;
      const income = Math.floor((hostile ? Math.floor(base / 2) : base) * seats / survivors);
      playerMana[active] = Math.min(1000000000, playerMana[active] + income);
      teamMana[team] = Math.min(1000000000, teamMana[team] + income);
      if (occupant && !hostile) {
        if (tile.terrain === 7 || !occupant.definition.lifeSteal) {
          heal(occupant, tile.terrain === 7 ? 2 : 1);
          occupant.poisoned = false;
        }
        if (tile.terrain === 7) occupant.owner = active;
      } else if (tile.terrain === 7 && hostile && !occupant.definition.canCapture) {
        wound(occupant, 3);
      }
    }
    for (const unit of units) {
      if (unit.owner !== active || !alive(unit) || !unit.definition.canCapture) continue;
      const tile = tiles[unit.x + unit.y * map.width];
      if ((!STRUCTURE_INCOME[tile.terrain] && tile.terrain !== 11) || teams[tile.owner] === team) continue;
      tile.resistance -= effectiveStrength(unit);
      if (tile.resistance > 0) continue;
      tile.resistance = captureStrength(tile.terrain);
      tile.owner = active;
      if (tile.terrain === 11) {
        tile.terrain = 0;
        tile.owner = -1;
      }
      broadcast(68, Buffer.of(160 | active, unit.x, unit.y));
    }
    const activeUnits = units.filter(unit => unit.owner === active && alive(unit));
    for (const unit of activeUnits) {
      if (unit.bonus) {
        unit.bonus--;
        markDeath(unit);
      }
      if (!alive(unit)) continue;
      if (unit.definition.lifeSteal && !DIRECTIONS.some(([dx, dy]) =>
        unitAt(unit.x + dx, unit.y + dy)?.definition.turns & 8)) wound(unit, 1);
      if (alive(unit) && unit.poisoned) wound(unit, 1);
    }
    for (const unit of activeUnits) {
      if (alive(unit)) applyUnitTurnEffects(unit, team);
    }
    // The client processes upkeep from the newest unit to the oldest.
    for (const unit of activeUnits.reverse()) {
      if (unit.type !== JADE_VINE || !alive(unit)) continue;
      if (playerMana[active] >= VINE_UPKEEP) playerMana[active] -= VINE_UPKEEP;
      else removeVine(unit);
    }
  }

  function applyUnitTurnEffects(unit, team) {
    const flags = unit.definition.turns;
    if (flags & 32) {
      const tile = tileAt(unit.x, unit.y);
      if (tile.corpse) grow(unit);
      tile.corpse = false;
    }
    if (!(flags & 26)) return;
    for (const [dx, dy] of DIRECTIONS) {
      const x = unit.x + dx, y = unit.y + dy;
      const tile = tileAt(x, y);
      if (!tile) continue;
      const neighbour = unitAt(x, y);
      if (neighbour && teams[neighbour.owner] === team) {
        if (flags & 2) heal(neighbour, 3);
        if (flags & 16) neighbour.bonus = 5;
        if (flags & 18) neighbour.poisoned = false;
        if ((flags & 8) && neighbour.type === 20) neighbour.strength = neighbour.maximumStrength;
      } else if (!neighbour && (flags & 8) && tile.corpse) {
        units.push(makeUnit(20, unit.owner, x, y));
        tile.corpse = false;
      }
    }
  }

  function advance() {
    if (ended) return;
    for (const unit of units) {
      if (unit.owner !== active || !alive(unit)) continue;
      if (!unit.moved && unit.attacksRemaining && !unit.poisoned && !unit.definition.lifeSteal) heal(unit, 1);
      unit.moved = deployedCannon(unit);
      unit.attacksRemaining = unit.definition.attacks;
    }
    turnsUsed[active]++;
    eliminate(defeatedPlayers());
    if (finishIfReady(true)) return;
    do { active = (active + 1) % count; } while ((eliminated & (1 << active)) !== 0);
    turn++;
    startClock();
    // The client queues its turn transition before processing capture events.
    // It calculates structure income and healing as part of that transition.
    prepareTurn();
  }

  function startClock(ticks = clockTicks) {
    clearTimeout(timer);
    if (waitingForGods()) {
      // The client needs a turn packet to finish decoding the opening snapshot.
      broadcast(67, turnPacket(0));
      return;
    }
    deadline = performance.now() + ticks * TICK_MS;
    broadcast(67, turnPacket(ticks));
    timer = setTimeout(advance, ticks * TICK_MS);
    timer.unref?.();
  }

  function turnPacket(ticks) {
    return new PacketBuilder().u8(active).u8(turn).u16(ticks).finish();
  }

  function watch(player) {
    const ticks = ended ? 0 : pendingCombat?.remainingTicks ?? Math.max(0, Math.ceil((deadline - performance.now()) / TICK_MS));
    spectators.add(player);
    sendOpening(openingState(), send, player, -1);
    send(player, 67, turnPacket(ticks));
    if (eliminated) send(player, 73, Buffer.of(eliminated));
    if (pendingCombat) send(player, 76, new PacketBuilder().u8(1).u16(ticks).finish());
    if (result) send(player, 69, result);
    return true;
  }

  function eliminate(mask) {
    const newEliminations = mask & ~eliminated;
    if (!newEliminations) return;
    const eliminatedBefore = eliminated;
    for (const [seat, team] of teams.entries()) {
      if (!(newEliminations & (1 << seat))) continue;
      eliminated |= 1 << seat;
      if (!teamGame) {
        for (const tile of tiles) {
          if (tile.owner !== seat) continue;
          tile.owner = -1;
          if (tile.terrain === 11) tile.terrain = 0;
        }
        continue;
      }
      const allies = teams.flatMap((ownerTeam, ally) => ownerTeam === team && !(eliminated & (1 << ally)) ? [ally] : []);
      const survivors = units.filter(unit => unit.owner === seat && alive(unit))
        .sort((a, b) => a.y - b.y || a.x - b.x);
      for (const [index, unit] of survivors.entries()) {
        if (allies.length) unit.owner = allies[index % allies.length];
        else Object.assign(unit, {strength: 0, bonus: 0});
      }
    }
    const remainingTeams = survivingTeams(eliminated);
    const lostTeams = survivingTeams(eliminatedBefore).filter(team => !remainingTeams.includes(team));
    if (lostTeams.length) eliminatedTeams.unshift(lostTeams);
    broadcast(73, Buffer.of(eliminated));
  }

  function resolveCombat() {
    if (!pendingCombat) return;
    const {remainingTicks, lossMask} = pendingCombat;
    pendingCombat = null;
    eliminate(lossMask | defeatedPlayers());
    if (finishIfReady()) return;
    if (eliminated & (1 << active)) advance();
    else startClock(remainingTicks);
  }

  function waitForCombat(timeout) {
    clearTimeout(timer);
    timer = setTimeout(resolveCombat, timeout);
    timer.unref?.();
  }

  function resign(seat, leaving = false) {
    const loss = 1 << seat;
    if (ended || (eliminated & loss)) return;
    if (pendingCombat) {
      pendingCombat.lossMask |= loss;
      if (leaving && seat === active) resolveCombat();
      return;
    }
    eliminate(loss);
    if (finishIfReady()) return;
    if (seat === active) advance();
    else if (!deadline && !waitingForGods()) startClock();
  }

  function unitAt(x, y) {
    return units.find(unit => alive(unit) && unit.x === x && unit.y === y);
  }

  function tileAt(x, y) {
    return x >= 0 && y >= 0 && x < map.width && y < map.height ? tiles[x + y * map.width] : undefined;
  }

  function heal(unit, amount) {
    unit.strength = Math.min(unit.maximumStrength, unit.strength + amount);
  }

  function grow(unit) {
    if (unit.maximumStrength === 99) return;
    unit.maximumStrength++;
    unit.strength++;
  }

  function markDeath(unit) {
    if (alive(unit)) return;
    const tile = tileAt(unit.x, unit.y);
    tile.resistance = captureStrength(tile.terrain);
    if (unit.definition.leavesCorpse) tile.corpse = true;
  }

  function wound(unit, amount) {
    unit.strength -= amount;
    markDeath(unit);
  }

  function tileEffects(owner, x, y) {
    let effects = 0;
    for (const unit of units) {
      const aura = TILE_AURAS[unit.type];
      if (!aura || !alive(unit)) continue;
      const distance = Math.abs(unit.x - x) + Math.abs(unit.y - y);
      if (distance > 2) continue;
      const allied = teams[owner] === teams[unit.owner];
      if (aura === 16 ? allied && distance > 0 : !allied) effects |= aura;
    }
    return effects;
  }

  function defeatedPlayers() {
    let mask = 0;
    for (const [seat, team] of teams.entries()) {
      if (eliminated & (1 << seat)) continue;
      const canContinue = hasMapPortals
        ? tiles.some(tile => teams[tile.owner] === team && (tile.terrain === 7 ||
          (tile.terrain === 11 && opponents[seat].gods?.includes(tile.godId)))) ||
          units.some(unit => alive(unit) && teams[unit.owner] === team && unit.definition.canCapture)
        : units.some(unit => alive(unit) && unit.owner === seat);
      if (!canContinue) mask |= 1 << seat;
    }
    return mask;
  }

  function traceMovement(unit, {steps, path}) {
    if (steps && (unit.moved || (tileEffects(unit.owner, unit.x, unit.y) & 4))) return null;
    let {x, y} = unit;
    const budget = 3 * unit.definition.speed;
    let cost = 0;
    for (let step = 0; step < steps; step++) {
      const from = stepCost(unit, x, y);
      const [dx, dy] = DIRECTIONS[(path[4 + (step >> 2)] >>> (2 * (step & 3))) & 3];
      x += dx;
      y += dy;
      const destination = tileAt(x, y);
      if (!destination || unitAt(x, y)) return null;
      const to = unit.type === 62 && destination.terrain === 2 ? budget : stepCost(unit, x, y);
      if (to < 0) return null;
      cost += Math.max(to, from < 0 ? 6 : from);
      if (cost > budget) return null;
    }
    return {x, y};
  }

  function stepCost(unit, x, y) {
    const {terrain} = tileAt(x, y);
    if (unit.definition.category !== 4 && ![2, 4, 6, 12, 15].includes(terrain) && (tileEffects(unit.owner, x, y) & 1)) return 9;
    return movementCost(unit.definition, terrain);
  }

  function damage(power, target) {
    const tile = tileAt(target.x, target.y);
    const covered = teams[tile.explicitOwner] === teams[target.owner];
    const percent = covered ? 60 : (tileEffects(target.owner, target.x, target.y) & 8) ? 100
      : target.definition.god === 2 && tile.terrain === 3 ? 70 : TERRAIN_DAMAGE_PERCENT[tile.terrain];
    return Math.floor(power * percent / 100);
  }

  function beginCombat(attacker, defender, dx, dy) {
    const melee = Math.abs(dx) + Math.abs(dy) === 1;
    const isEmpowered = unit => Boolean(tileEffects(unit.owner, unit.x, unit.y) & 16);
    const attackDamage = Math.max(1, damage(attackPower(attacker.definition, defender.definition,
      effectiveStrength(attacker), isEmpowered(attacker)), defender));
    let counterDamage = 0;
    if (melee && attackDamage < effectiveStrength(defender)) {
      const response = attackPower(defender.definition, attacker.definition,
        effectiveStrength(defender) - attackDamage, isEmpowered(defender));
      counterDamage = defender.definition.minRange > 1 ? damage(Math.floor(3 * response / 20), attacker)
        : Math.max(1, damage(response, attacker));
    }
    const animations = animationCount(attacker) | (animationCount(defender) << 4);
    attacker.attacksRemaining--;
    wound(attacker, counterDamage);
    wound(defender, attackDamage);
    if (defender.definition.poisonous && counterDamage) attacker.poisoned = true;
    if (attacker.definition.poisonous) defender.poisoned = true;
    const flags = (alive(attacker) ? 0 : 1) | (alive(defender) ? 0 : 2);
    if (flags === 1) grow(defender);
    if (flags === 2) grow(attacker);
    combatId = (combatId % 255) + 1;
    const remainingTicks = Math.max(0, Math.ceil((deadline - performance.now()) / TICK_MS));
    pendingCombat = {id: combatId, remainingTicks, lossMask: 0, presentationStarted: false};
    waitForCombat(COMBAT_START_TIMEOUT_MS);
    broadcast(76, new PacketBuilder().u8(1).u16(remainingTicks).finish());
    broadcast(68, Buffer.of(96 | flags, defender.type, attacker.x, attacker.y, dx & 255, dy & 255,
      attackDamage, counterDamage, animations, combatId));
  }

  function animationCount(unit) {
    return (unit.deployed ? 8 : 0) | Math.ceil(unit.definition.animationSize * effectiveStrength(unit) / (unit.maximumStrength + unit.bonus));
  }

  function summon(seat, packet) {
    if (packet.length !== 4) return;
    const [, requested, x, y] = packet;
    const tile = tileAt(x, y);
    if (!tile || (tile.terrain !== 7 && tile.terrain !== 11) || teams[tile.owner] !== teams[seat] || unitAt(x, y)) return;
    if (requested === 81 && theme !== 2) return;
    let type = requested === 74 && kingBlackDragonSummoned ? 4 : requested;
    if (type === 4 && theme === 2) type = 81;
    const definition = unitDefinitions[type];
    if (!definition?.playable || playerMana[seat] < definition.mana) return;
    const {god, favour, unlockBit} = definition;
    const opponent = opponents[seat];
    if (god >= 0 && (!opponent.gods.includes(god) || !(opponent.unlockMasks?.[god + 1] & unlockBit))) return;
    if (tile.terrain === 11 && god !== tile.godId) return;
    const index = god < 0 ? 6 : god;
    const level = tile.terrain === 11 ? tile.godFavour : opponent.favour[index];
    if (level < favour) return;
    playerMana[seat] -= definition.mana;
    if (level === favour && level < 5) {
      if (tile.terrain === 11) tile.godFavour++;
      else addFavour(opponent.favour, index);
    }
    if (type === 74) kingBlackDragonSummoned = true;
    units.push(makeUnit(type, seat, x, y));
    broadcast(68, Buffer.of(32, type, seat << 5, x, y));
  }

  function castSpell(seat, packet) {
    if (!runeOption || packet.length !== 4) return;
    const slot = packet[1];
    const id = packet.readUInt16BE(2);
    const spell = deityFavourSpells.get(id);
    const opponent = opponents[seat];
    if (!spell || slot >= 5 || opponent.spells.readUInt16BE(2 * slot) !== id || turnsUsed[seat] < spell.completedTurns) return;
    if (runeOption !== 4 && opponent.runeCap < spell.runePrice) return;
    const level = opponent.favour[spell.god];
    if (level === 0 || level >= 5 || !consumeSpell?.(opponent.player, id)) return;
    opponent.spells.writeUInt16BE(65535, 2 * slot);
    opponent.runeCap -= spell.runePrice;
    addFavour(opponent.favour, spell.god);
    // The client reads two unused tile bytes after the global spell payload.
    broadcast(68, Buffer.of(197, (seat << 4) | slot, id >>> 8, id & 255, 0, 0));
  }

  function removeVine(unit) {
    unit.bonus = unit.strength = 0;
    markDeath(unit);
    broadcast(68, Buffer.of(199, unit.x, unit.y));
  }

  function deployUnit(seat, packet) {
    const extended = packet[0] === 98;
    if (packet.length !== (extended ? 4 : 3)) return;
    const [, x, y, godId] = packet;
    const unit = unitAt(x, y);
    const tile = tileAt(x, y);
    if (!unit || unit.owner !== seat || unit.moved || !unit.attacksRemaining) return;
    if (!extended) {
      if (unit.type === JADE_VINE) removeVine(unit);
      else if (unit.type === DWARF_CANNON && !unit.deployed && !STRUCTURE_INCOME[tile.terrain] && tile.terrain !== 11) {
        Object.assign(unit, {deployed: true, moved: true, maximumStrength: 20, strength: 20});
        broadcast(68, Buffer.of(193, x, y));
      }
      return;
    }
    if (unit.type === 7 && tile.terrain === 0 && opponents[seat].gods.includes(godId)) {
      Object.assign(tile, {terrain: 11, owner: seat, godId, godFavour: 1, resistance: captureStrength(11)});
    } else if (unit.type === 17 && godId < 4) {
      const left = x - (godId & 1), top = y - ((godId >>> 1) & 1);
      if (!tileAt(left, top) || !tileAt(left + 1, top + 1)) return;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) tileAt(left + dx, top + dy).explicitOwner = seat;
    } else return;
    Object.assign(unit, {strength: 0, bonus: 0});
    broadcast(68, Buffer.of(194, x, y, godId));
  }

  function spreadVine(unit, movement) {
    const {steps, path, dx, dy} = movement;
    if (steps !== 1 || dx || dy || unit.moved || unit.strength <= 0) return;
    const [offsetX, offsetY] = DIRECTIONS[path[4] & 3];
    const x = unit.x + offsetX, y = unit.y + offsetY;
    const tile = tileAt(x, y);
    if (!tile || [2, 4, 6].includes(tile.terrain) || unitAt(x, y)) return;
    unit.moved = true;
    const strength = unit.strength;
    const vine = makeUnit(JADE_VINE, unit.owner, x, y);
    Object.assign(vine, {strength, maximumStrength: strength, moved: true});
    units.push(vine);
    broadcast(68, Buffer.of(207, x, y, unit.x, unit.y, strength, unit.owner));
  }

  function moveOrAttack(seat, packet) {
    // The usual movement record ends with an attack offset from the final
    // origin. Some client paths also prefix an explicit absolute target.
    const explicitTarget = packet[0] === 96;
    const movement = parseMovement(explicitTarget ? packet.subarray(3) : packet);
    if (!movement) return;
    const unit = unitAt(movement.path[2], movement.path[3]);
    if (!unit || unit.owner !== seat) return;
    if (unit.type === JADE_VINE) {
      if (!explicitTarget) spreadVine(unit, movement);
      return;
    }
    const end = traceMovement(unit, movement);
    if (!end) return;
    const {dx, dy, steps, path} = movement;
    let defender;
    if (dx || dy || explicitTarget) {
      const targetX = end.x + dx;
      const targetY = end.y + dy;
      const distance = Math.abs(dx) + Math.abs(dy);
      const {category, antiFlying} = unit.definition;
      const {minRange, maxRange} = deployedCannon(unit) ? {minRange: 2, maxRange: 7} : unit.definition;
      if (!unit.attacksRemaining || distance < minRange || distance > maxRange) return;
      if (explicitTarget && (targetX !== packet[1] || targetY !== packet[2])) return;
      defender = unitAt(targetX, targetY);
      if (!defender || teams[defender.owner] === teams[seat]) return;
      if (defender.definition.category === 4 && ![2, 3, 4].includes(category) && !antiFlying && !deployedCannon(unit)) return;
      if (distance > 1 && ((tileEffects(seat, end.x, end.y) | tileEffects(seat, defender.x, defender.y)) & 2)) return;
      if (distance > 1 && category !== 4 && !hasLineOfSight(tileAt, end, defender, maxRange)) return;
    } else if (!steps) {
      return;
    }
    if (steps || !unit.moved) {
      if (unit.x !== end.x || unit.y !== end.y) {
        const origin = tiles[unit.x + unit.y * map.width];
        origin.resistance = captureStrength(origin.terrain);
      }
      Object.assign(unit, end, {moved: true});
      broadcast(68, path);
    }
    if (defender) beginCombat(unit, defender, dx, dy);
  }

  if (!initializeRound()) return null;
  return {
    start: startRound,
    computerStep(player) {
      const seat = members.indexOf(player);
      if (ended && rematchVotes && !(rematchVotes & (1 << seat))) return voteForRematch(seat);
      if (ended || eliminated & (1 << seat)) return;
      if (!opponents[seat].gods) {
        const unlocked = GOD_IDS.filter(id => opponents[seat].unlockMasks[id + 1]);
        selectGods(seat, [128 | unlocked[0], unlocked[1] << 4 | unlocked[2]]);
      }
      if (active !== seat || waitingForGods()) return;
      if (pendingCombat) return resolveCombat();
      for (const unit of units) {
        if (!alive(unit) || unit.owner !== seat) continue;
        const distance = target => Math.abs(target.x - unit.x) + Math.abs(target.y - unit.y);
        const enemy = units.filter(other => alive(other) && other.owner !== seat)
          .sort((a, b) => distance(a) - distance(b))[0];
        if (!enemy) break;
        if (unit.attacksRemaining && distance(enemy) <= unit.definition.maxRange) {
          moveOrAttack(seat, Buffer.of(0, 0, unit.x, unit.y, enemy.x - unit.x, enemy.y - unit.y));
          if (pendingCombat) return;
        }
        if (unit.moved) continue;
        const steps = DIRECTIONS.map(([dx, dy], dir) => {
          const path = Buffer.of(0, 1, unit.x, unit.y, dir, 0, 0);
          const end = traceMovement(unit, parseMovement(path));
          return end && {path, cost: Math.abs(enemy.x - end.x) + Math.abs(enemy.y - end.y)};
        }).filter(Boolean).sort((a, b) => a.cost - b.cost);
        if (steps.length) moveOrAttack(seat, steps[0].path);
      }
      if (!ended && !pendingCombat) advance();
    },
    command(player, opcode, payload) {
      const seat = members.indexOf(player);
      if (seat < 0 || !viewers.has(player)) return;
      if (opcode === 66) resign(seat);
      else if (opcode === 67) voteForRematch(seat);
      else if (opcode === 68) {
        resign(seat, true);
        removeViewer(player);
        send(player, 66, []);
      } else if (opcode === 65 && !ended) {
        if (payload[0] >>> 5 === 4) selectGods(seat, payload);
        else if (seat === active && !pendingCombat && !waitingForGods()) {
          if (payload.length === 1 && payload[0] === 64) advance();
          else if (payload[0] === 32) summon(seat, payload);
          else if (payload[0] === 97 || payload[0] === 98) deployUnit(seat, payload);
          else if (payload[0] === 160) castSpell(seat, Buffer.from(payload));
          else moveOrAttack(seat, Buffer.from(payload));
        }
      } else if (opcode === 73 && seat === active && pendingCombat?.id === payload[0]) {
        resolveCombat();
      } else if (opcode === 74 && seat === active && pendingCombat && !pendingCombat.presentationStarted) {
        pendingCombat.presentationStarted = true;
        waitForCombat(COMBAT_FINISH_TIMEOUT_MS);
      }
      return viewers.size === 0;
    },
    leave(player) {
      if (viewers.has(player)) {
        removeViewer(player);
        resign(members.indexOf(player), true);
        send(player, 66, []);
      }
      return viewers.size === 0;
    },
    watch,
    unwatch(player) {
      if (spectators.delete(player)) send(player, 66, []);
    },
    close() {
      ended = true;
      clearTimeout(timer);
      pendingCombat = null;
      broadcast(66, []);
      viewers.clear();
      spectators.clear();
    },
  };
}
