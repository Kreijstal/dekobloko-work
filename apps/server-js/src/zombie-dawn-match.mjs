import {ZOMBIE_TILE_SIZE as TILE} from './zombie-dawn-maps.mjs';
import {CHARMED_HUMAN, createZombieDawnHumanAI} from './zombie-dawn-humans.mjs';
import {createMeltdownPuddle, isInMeltdownPuddle} from './zombie-dawn-meltdown.mjs';
import {advanceZombieBlasts, createZombieBlast} from './zombie-dawn-blasts.mjs';
import {advanceScreechWindup, advanceZombieScreeches, moveScreech, screechContains,
  SCREECH_DURATION, SCREECHING, MOBILE_SCREECHING, SCREECHED_HUMAN} from './zombie-dawn-screech.mjs';
import {createZombieDawnTerrain, terrainContains, TERRAIN_TRANSITION_TICKS} from './zombie-dawn-terrain.mjs';
import {createZombieDawnNavigation} from './zombie-dawn-navigation.mjs';
import {advancePowerAnimation, canTransformZombie, createZombieDawnPowers, powerAnnouncement, STARTER_POWERS,
  NO_POWER_MODIFIERS, HASTE, MELTDOWN, PHANTOM, DISGUISE, DETONATE, SCREECH, CURSE, HAMMER, MIASMA, BREACH,
  HAZE, QUAKE, FIREBALL, FEAR, SHACKLES, CHARM, COUNTER, TELEPORT, ANNOYING, LETHAL, MOBILE, DEADLY, REALISTIC,
  SCEPTIC_TRAIT}
  from './zombie-dawn-powers.mjs';
import packets from './packets.js';

const {PacketBuilder} = packets;
const TICK_MS = 20;
const PREPARATION_TICKS = 400;
const EARLIEST_FINAL_PHASE = 4500;
const FINAL_PHASE_TICKS = 3000;
const HUMAN_TIME_VALUE = 250;
const PORTAL_RADIUS = 60;
const ZOMBIE_PORTAL_POINTS = 4;
const HUMAN_PORTAL_POINTS = 10;
const ZOMBIE_PORTAL_BONUS_TRAIT = 53;
const HUMAN_LOVER_TRAIT = 60;
const PREPARED_TRAIT = 52;
const READY_TRAIT = 50;
const FAST_TRAIT = 47;
const DETERMINED_TRAIT = 49;
const RESILIENT_TRAIT = 46;
const FOCUSED_TRAIT = 55;
const RESIST_FLASH_TICKS = 250;
const LONGER_POWERS_TRAIT = 58;
const DOUBLE_DURATION_TRAIT = 57;
const HUNGRY_TRAIT = 61;
const HUNGER_UPGRADE_TRAIT = 54;
const WALK_SPEED = 57344;
const WANDERING = 6;
const HASTE_DURATION = 600;
const SHACKLES_DURATION = 600, SHACKLES_RADIUS = 120;
const HAMMER_DURATION = 400;
const TERRAIN_DURATION = 1000, MIASMA_STUN_TICKS = 200;
const HAZE_DURATION = 500, QUAKE_DURATION = 750;
const DETONATION_WARMUP = 72, BLAST_ZOMBIE_STUN = 400, BLAST_HUMAN_STUN = 800;
const DEAD_ZOMBIE = 9, DYING_HUMAN = 32;
const HUMAN_DEATH_TICKS = 151;
const DISGUISE_TICKS = 55;
const REALISTIC_DISGUISING = 24;
const CURSE_TICKS = 78;
const MELTDOWN_FORM_TICKS = 27, MELTDOWN_END_TICKS = 45;
const TELEPORT_VISUAL_TICKS = 100;
const PHANTOM_DURATION = 3000;
const CREATING_PHANTOM = 14, CREATING_REALISTIC_PHANTOM = 26;
const FEAR_CHARM_DURATION = 2250;
const FEAR_CHARM_ANIMATIONS = {
  [FEAR]: {pose: 28, frameWait: 12, midpoint: 5, lastFrame: 9},
  [CHARM]: {pose: 27, frameWait: 5, midpoint: 5, lastFrame: 10},
};
const DETONATING = 13, MELTING = 17, DISGUISING = 19, CLASHING = 22, STUNNED_ZOMBIE = 23, STUNNED_HUMAN = 25, CURSED = 31;
const TELEPORT_READY = 29, TELEPORTING = 33;
const BITE_RADIUS = 20;
const CHASE_RADIUS = 80;
const CLASH_RADIUS = 40;
const FIGHT_RECOVERY = 35;
// The simulation decrements the 70-tick bite and clash counters twice per tick.
const ENGAGEMENT_TICKS = 35;
const CHASE_TICKS = 62;
const COMBAT_POLL_TICKS = 11;
const COLORS = [[0x45b231, 0x327b24], [0xc44139, 0x852d28], [0x526bd1, 0x35418f], [0xe3b44b, 0x95772c]];

export const zombieClientMatchLengths = {57: 0, 58: 8, 59: 7, 61: 0, 65: 7};
export const zombieServerMatchLengths = {57: -2, 58: -2, 59: 0, 61: 25, 62: -1, 64: 1, 65: 1,
  66: 1, 70: 2, 72: 6, 73: 17, 74: 10, 76: 5, 77: -1, 78: 5, 79: 14, 80: 11, 82: 4};

function findRoute(map, actor, x, y) {
  const {columns, rows, openTiles} = map;
  const tileAt = (px, py) => Math.floor(py / TILE) * columns + Math.floor(px / TILE);
  if (x >= columns * TILE || y >= rows * TILE) return null;
  const goal = tileAt(x, y), start = tileAt(actor.x, actor.y);
  if (!openTiles[start] || !openTiles[goal]) return null;
  if (start === goal) return [[x, y]];
  const parent = new Int32Array(openTiles.length).fill(-1);
  const queue = [start];
  parent[start] = start;
  for (const tile of queue) {
    if (tile === goal) break;
    const column = tile % columns;
    const next = [column ? tile - 1 : -1, column + 1 < columns ? tile + 1 : -1, tile - columns, tile + columns];
    for (const neighbor of next) {
      if (!openTiles[neighbor] || parent[neighbor] !== -1) continue;
      parent[neighbor] = tile;
      queue.push(neighbor);
    }
  }
  if (parent[goal] === -1) return null;
  const route = [[x, y]];
  for (let tile = goal; tile !== start; tile = parent[tile])
    route.push([(tile % columns + 0.5) * TILE, (Math.floor(tile / columns) + 0.5) * TILE]);
  return route.reverse();
}

function createWorld(map, loadouts, navigation, baseTiles, random) {
  const units = new Map(), humans = new Map();
  const humanAI = createZombieDawnHumanAI(map, navigation);
  const traits = loadouts.map(loadout => loadout.traits);
  let nextId = 1;
  for (const actor of map.actors) {
    if (actor.type === 0 && actor.team < map.seats) {
      const teamTraits = traits[actor.team];
      const count = 1 + Number(teamTraits.includes(PREPARED_TRAIT)) + 2 * Number(teamTraits.includes(READY_TRAIT));
      for (let index = 0; index < count; index++) {
        const x = actor.x + (index - 3) * 2, y = actor.y + (index * 11 % 7 - 3) * 2;
        const combatPoll = PREPARATION_TICKS + 1 + (nextId - 1) % COMBAT_POLL_TICKS;
        units.set(nextId, {...actor, x, y, id: nextId++, route: [], combatPoll, idleTicks: random(120)});
      }
    } else if (actor.type === 1) humans.set(nextId, humanAI.createHuman(actor, nextId++));
  }
  return {units, humans, humanAI, puddles: [], blasts: [], screeches: [], phantoms: [], casualties: [],
    terrain: createZombieDawnTerrain(map, baseTiles),
    traits, powers: loadouts.map(loadout => loadout.powers),
    modifiers: loadouts.map(loadout => loadout.modifiers ?? NO_POWER_MODIFIERS),
    research: loadouts.map(loadout => loadout.research ?? []),
    hazeUntil: Array(map.seats).fill(0), quakeUntil: Array(map.seats).fill(0),
    humanTotal: humans.size, nextId, tick: 0, phase: 0, scores: Array(map.seats).fill(0),
    deadline: Math.min(64512, 9000 + HUMAN_TIME_VALUE * humans.size), scoreSyncPending: false};
}

function worldOpening(world, map, members, seat, rated, tick, replayEffects) {
  const deadZombies = [], deadHumans = [];
  if (replayEffects) {
    for (const {actor, pose} of world.casualties) (pose === DEAD_ZOMBIE ? deadZombies : deadHumans).push(actor);
  }
  const packet = new PacketBuilder().u8(Number(rated)).u8(members.length).u8(seat);
  for (const player of members) packet.jagex_string(player.accountName);
  packet.u8(map.id).u16(tick).u8(Number(rated)).u16(world.deadline).u16(world.humanTotal)
    .u16(world.humans.size + deadHumans.length).u8(world.phase);
  for (const [team, score] of world.scores.entries()) {
    const mask = world.traits[team].reduce((mask, trait) => trait === 255 ? mask : mask | (1 << (trait - 40)), 0);
    packet.u8(team).u24(COLORS[team][0]).u24(COLORS[team][1]).u16(score).u24(mask)
      .u16(world.hazeUntil[team] > world.tick ? world.hazeUntil[team] - tick : 0)
      .u16(world.quakeUntil[team] > world.tick ? world.quakeUntil[team] - tick : 0);
  }
  const detonationSources = replayEffects ? world.blasts.map(blast => blast.source).filter(Boolean) : [];
  for (const phantom of world.phantoms) {
    const flags = (phantom.team << 14) | (Number(phantom.realistic) << 13) | phantom.appearance;
    packet.u8(3).u8(0).u16(phantom.x).u16(phantom.y).u16(flags);
  }
  for (const [type, actors] of [[1, world.units], [1, detonationSources], [1, deadZombies], [2, world.humans], [2, deadHumans]]) {
    for (const actor of actors.values()) {
      let flags = (actor.flags & 255) | ((actor.flags >>> 16) & 0xff00);
      if (replayEffects && actor.curse && actors === world.units) flags = (flags & 0x3fff) | (actor.curse.previousTeam << 14);
      const position = (replayEffects && visibleTeleportFlight(actor, world.tick)) || actor;
      packet.u8(type).u8(actor.id).u16(Math.trunc(position.x)).u16(Math.trunc(position.y)).u16(flags);
    }
  }
  for (const puddle of world.puddles) {
    if (!replayEffects || !world.units.has(puddle.sourceId)) {
      packet.u8(4).u8(0).u16(puddle.x).u16(puddle.y).u16(puddle.team << 14);
    }
  }
  for (const zone of world.terrain.zones) {
    if (zone.active) packet.u8(5).u8(Number(zone.miasma)).u16(zone.x).u16(zone.y).u16(zone.expiresAt - tick);
  }
  packet.u8(0).u8(0); // End of actors, then the reserved game mode byte.
  if (seat !== 255) {
    packet.raw(world.powers[seat]).raw(world.modifiers[seat]).raw(world.traits[seat]);
    for (const ready of world.powerReadyTicks[seat]) packet.u16(ready);
  }
  return packet.finish();
}

function unitState(world, actor, state, x, y, speed, tick = world.tick) {
  return new PacketBuilder().u16(tick).u16(actor.id).u8(state)
    .u32(x).u32(y).u32(Math.trunc(actor.x * 65536)).u32(Math.trunc(actor.y * 65536)).u32(speed).finish();
}

function movement(world, unit, tick = world.tick) {
  const [x, y] = unit.route[0] ?? [Math.trunc(unit.x), Math.trunc(unit.y)];
  const walking = unit.route.length !== 0;
  const state = unit.screech?.posing && unit.screech.mobile ? MOBILE_SCREECHING :
    isWandering(unit) ? WANDERING : walking ? 5 : 4;
  // The client must finish the source's animation before a new state can replace it.
  return unitState(world, unit, state, x, y, walking ? walkSpeed(world, unit) : 0, tick + Number(unit.phantomPlacedAt === tick));
}

function humanMovement(world, human) {
  const moving = human.state === 1 || human.state === CHARMED_HUMAN;
  return unitState(world, human, human.state, human.targetX, human.targetY, moving ? human.motionSpeed : 0);
}

function standingState(world, actor, state, tick = world.tick) {
  return unitState(world, actor, state, Math.trunc(actor.x), Math.trunc(actor.y), 0, tick);
}

function resistFlash(unit) {
  return new PacketBuilder().u16(unit.resistedAt).u16(unit.id).finish();
}

function visibleTeleportFlight(unit, tick) {
  const flight = unit.teleport?.flight;
  return flight && tick < flight.tick + TELEPORT_VISUAL_TICKS ? flight : null;
}

function speedMultiplier(unit) {
  return unit.slowUntil ? 0.5 : unit.hastedUntil ? 2 : 1;
}

function walkSpeed(world, unit) {
  if (unit.walkOverride && unit.walkOverride.waypoint === unit.route[0]) return unit.walkOverride.speed;
  const traits = world.traits[unit.team];
  const walkBonus = Number(traits.includes(FAST_TRAIT)) + Number(traits.includes(DETERMINED_TRAIT));
  return WALK_SPEED * (1 + walkBonus / 2) * speedMultiplier(unit);
}

function isWandering(unit) {
  return unit.route.length > 0 && unit.route[0] === unit.idleWaypoint;
}

function setCurrentWalkSpeed(unit, speed) {
  // Effects adjust the current leg. A new waypoint recalculates speed from the loadout.
  const waypoint = unit.route[0];
  if (waypoint && !unit.engagement) unit.walkOverride = {waypoint, speed};
}

function gapSquared(first, second) {
  return (Math.trunc(first.x) - Math.trunc(second.x)) ** 2 + (Math.trunc(first.y) - Math.trunc(second.y)) ** 2;
}

function moveToward(unit, x, y, speed) {
  const dx = x - unit.x, dy = y - unit.y, distance = Math.hypot(dx, dy);
  if (distance <= speed) {
    unit.x = x;
    unit.y = y;
    return true;
  }
  unit.x += speed * dx / distance;
  unit.y += speed * dy / distance;
  return false;
}

function chasePacket(world, unit, human) {
  return new PacketBuilder().u16(world.tick).u16(unit.id).u16(human.id).finish();
}

function bitePacket(world, unit, {human, x, y}) {
  return new PacketBuilder().u16(world.tick).u16(unit.id).u16(human.id).u16(x).u16(y).finish();
}

function fightPacket(world, {first, second}) {
  const packet = new PacketBuilder().u16(world.tick);
  for (const actor of [first, second]) packet.u16(actor.id).u16(Math.trunc(actor.x)).u16(Math.trunc(actor.y));
  return packet.finish();
}

function endOfClash({first, second, ends}, unit) {
  // The target may take its first fight tick in the same pass as the initiator.
  return ends - Number(unit === second && second.id > first.id);
}

export function createZombieDawnMatch({members, map: level, send, rated, getRating, rateResult, startUnratedRematch, finishMatch,
  getTraits = () => [255, 255, 255], getLoadout = (member, seat) => ({traits: getTraits(member, seat), powers: STARTER_POWERS}),
  awardResearch = () => 0, random = limit => Math.floor(Math.random() * limit),
  schedule = callback => setInterval(callback, TICK_MS)}) {
  const players = new Set(members), spectators = new Set();
  const map = {...level, openTiles: level.openTiles.slice()};
  const navigation = createZombieDawnNavigation(map);
  const portals = map.actors.filter(actor => actor.type === 4 && actor.team < map.seats);
  let world, powers, timer, resigned, votes, result, input;

  const hasResigned = seat => Boolean(resigned & (1 << seat));
  const isInPuddle = human => world.puddles.some(puddle => isInMeltdownPuddle(map, puddle, human));

  function broadcast(opcode, packet) {
    for (const player of players) send(player, opcode, packet);
    for (const player of spectators) send(player, opcode, packet);
  }

  function phase(next) {
    world.phase = next;
    broadcast(78, new PacketBuilder().u16(world.tick).u8(next).u16(world.deadline).finish());
  }

  function conclude(survivor) {
    if (result) return;
    clearInterval(timer);
    phase(3);
    const scores = world.scores.map((score, seat) => resigned & (1 << seat) ? -1 : score);
    const top = Math.max(...scores);
    const tied = scores.map((score, seat) => score === top ? seat : -1).filter(seat => seat !== -1);
    const winner = survivor ?? (tied.length === 1 && top >= 0 ? tied[0] : 255);
    const places = scores.map((score, seat) => seat === winner ? 0
      : scores.filter(other => other > score).length + Number(winner !== 255));
    const previousRatings = members.map(player => {
      const current = getRating?.(player);
      return current && (rated || current.games) ? current.rating : 0;
    });
    const changes = rated ? rateResult(members, places, winner === 255) : null;
    if (!rated) finishMatch();
    const packet = new PacketBuilder().u8(winner);
    for (const [seat, score] of world.scores.entries()) {
      const previous = previousRatings[seat];
      packet.u16(score).u16(previous + (changes?.[seat] ?? 0)).u16(previous);
    }
    result = packet.u16(0).finish();
    for (const [seat, player] of members.entries()) {
      if (!players.has(player)) continue;
      const points = rated && !hasResigned(seat) ? awardResearch(player, world.research[seat], world.scores[seat]) : 0;
      const playerResult = points ? Buffer.from(result) : result;
      if (points) playerResult.writeUInt16BE(points, playerResult.length - 2);
      send(player, 62, playerResult);
    }
    for (const spectator of spectators) send(spectator, 62, result);
  }

  function removeHuman(human) {
    world.humanAI.release(human);
    world.humans.delete(human.id);
    if (world.phase === 1) world.deadline -= HUMAN_TIME_VALUE;
  }

  function killActor(actor, zombie, powerStates) {
    if (actor.meltdownAt !== undefined) return;
    const pose = zombie ? DEAD_ZOMBIE : DYING_HUMAN;
    const duration = zombie ? (actor.slowUntil > world.tick ? 25 : 15) : HUMAN_DEATH_TICKS;
    if (zombie) {
      cancelEngagement(actor, true);
      stopScreech(actor);
      world.units.delete(actor.id);
    } else {
      world.humanAI.release(actor);
      world.humans.delete(actor.id);
    }
    // Keep the visual record for spectators while the target is already out of play.
    world.casualties.push({actor, pose, at: world.tick, ends: world.tick + duration});
    powerStates.set(actor, pose);
  }

  function infect(team, human, attackerId = 65535) {
    removeHuman(human);
    const id = world.nextId++;
    const appearance = human.flags & 255;
    const female = appearance >= 6 && ![9, 11, 21].includes(appearance);
    const flags = (team << 30) | Number(!female);
    world.units.set(id, {id, x: Math.trunc(human.x), y: Math.trunc(human.y), team, flags, route: [],
      combatPoll: world.tick + COMBAT_POLL_TICKS, idleTicks: random(120)});
    world.scores[team] += [2, 4, 6].includes(appearance) ? 1 : 2;
    world.scoreSyncPending = true;
    broadcast(73, new PacketBuilder().u16(world.tick).u16(attackerId).u16(human.id).u16(id)
      .u32(human.x * 65536).u32(human.y * 65536).u8(team).finish());
  }

  function enterPortal(actor, human) {
    const x = Math.trunc(actor.x), y = Math.trunc(actor.y);
    const portal = portals.find(portal => (portal.x - x) ** 2 + (portal.y - y) ** 2 < PORTAL_RADIUS ** 2);
    if (!portal) return false;
    let points = ZOMBIE_PORTAL_POINTS;
    if (human) {
      removeHuman(actor);
      points = HUMAN_PORTAL_POINTS;
      if (world.traits[portal.team].includes(HUMAN_LOVER_TRAIT)) points += points / 2;
    } else {
      cancelEngagement(actor, true);
      stopScreech(actor);
      world.units.delete(actor.id);
      if (world.traits[portal.team].includes(ZOMBIE_PORTAL_BONUS_TRAIT)) points += points / 2;
    }
    world.scores[portal.team] += points;
    world.scoreSyncPending = true;
    broadcast(76, new PacketBuilder().u16(world.tick).u16(actor.id).u8(portal.team).finish());
    if (visibleTeleportFlight(actor, world.tick)) broadcast(61, standingState(world, actor, 4));
    return true;
  }

  function clearPath(from, x, y) {
    return onWalkableTile(from) && navigation.trace(Math.trunc(from.x), Math.trunc(from.y), Math.trunc(x), Math.trunc(y));
  }

  function onWalkableTile(actor) {
    return Boolean(map.openTiles[navigation.tileAt(actor.x, actor.y)]);
  }

  function cancelEngagement(unit, resetHuman = false) {
    const action = unit.engagement;
    if (!action) return;
    if (action.kind === 'bite') {
      delete action.human.bittenBy;
      action.human.thinkIn = 1;
      if (resetHuman && world.humans.has(action.human.id)) broadcast(61, humanMovement(world, action.human));
    }
    delete unit.engagement;
  }

  function resumeOrders(unit) {
    const destination = isWandering(unit) ? null : unit.route.at(-1);
    unit.route = destination ? findRoute(map, unit, ...destination) ?? [] : [];
  }

  function startWander(unit, changedUnits) {
    if (unit.idleTicks > 0) unit.idleTicks--;
    if (unit.idleTicks !== 1 && (!unit.hastedUntil || unit.disguised)) {
      if (unit.idleTicks === 0 && !world.traits[unit.team].includes(FOCUSED_TRAIT)) unit.idleTicks = 60 + random(60);
      return;
    }
    const x = Math.trunc(unit.x) + random(48) - 24;
    const y = Math.trunc(unit.y) + random(48) - 24;
    if (!clearPath(unit, x, y)) {
      unit.idleTicks++;
      return;
    }
    if (x === unit.x && y === unit.y) return;
    unit.idleWaypoint = [x, y];
    unit.route = [unit.idleWaypoint];
    setCurrentWalkSpeed(unit, WALK_SPEED * speedMultiplier(unit) / 2);
    changedUnits.add(unit);
  }

  function startBite(unit, human) {
    const x = Math.trunc((Math.trunc(unit.x) + Math.trunc(human.x)) / 2);
    const y = Math.trunc((Math.trunc(unit.y) + Math.trunc(human.y)) / 2);
    world.humanAI.stop(human);
    delete human.stunnedUntil;
    human.bittenBy = unit.id;
    unit.disguised = false;
    unit.engagement = {kind: 'bite', human, x, y, ends: world.tick + ENGAGEMENT_TICKS};
    broadcast(74, bitePacket(world, unit, unit.engagement));
  }

  function chaseMovement(unit, human) {
    return unitState(world, unit, 7, Math.trunc(human.x), Math.trunc(human.y), chaseSpeed(unit));
  }

  function chaseSpeed(unit) {
    const traits = world.traits[unit.team];
    const speed = WALK_SPEED * speedMultiplier(unit);
    return speed * (2 + Number(traits.includes(HUNGRY_TRAIT)) + Number(traits.includes(HUNGER_UPGRADE_TRAIT)));
  }

  function chaseRangeSquared(unit, starting) {
    const traits = world.traits[unit.team];
    const hungry = traits.includes(HUNGRY_TRAIT) ? (starting ? 2 : 3) : 1;
    const upgrade = traits.includes(HUNGER_UPGRADE_TRAIT) ? (starting ? 3 : 5) : 1;
    return CHASE_RADIUS ** 2 * hungry * upgrade;
  }

  function processEngagement(unit, changedUnits) {
    const action = unit.engagement;
    if (!action) return false;
    if (action.kind === 'fight') {
      if (world.tick >= endOfClash(action, unit)) {
        unit.combatPoll = world.tick + FIGHT_RECOVERY;
        cancelEngagement(unit);
        resumeOrders(unit);
        changedUnits.add(unit);
      }
      return true;
    }
    const {human} = action;
    if (action.kind === 'bite' && world.humans.has(human.id)) {
      if (world.tick >= action.ends) {
        cancelEngagement(unit);
        resumeOrders(unit);
        changedUnits.add(unit);
        infect(unit.team, human, unit.id);
        unit.combatPoll = world.tick + COMBAT_POLL_TICKS;
      }
      return true;
    }
    if (action.kind === 'chase' && world.tick < action.ends && world.humans.has(human.id) && !human.bittenBy &&
        gapSquared(unit, human) <= chaseRangeSquared(unit, false) + 10 && clearPath(unit, human.x, human.y)) {
      moveToward(unit, Math.trunc(human.x), Math.trunc(human.y), chaseSpeed(unit) / 65536);
      if (gapSquared(unit, human) < BITE_RADIUS ** 2) startBite(unit, human);
      else changedUnits.add(unit);
      return true;
    }
    cancelEngagement(unit);
    unit.chaseReady = world.tick + CHASE_TICKS;
    resumeOrders(unit);
    changedUnits.add(unit);
    return true;
  }

  function startClash(first, second) {
    const dx = (Math.trunc(second.x) - Math.trunc(first.x)) / 2;
    const dy = (Math.trunc(second.y) - Math.trunc(first.y)) / 2;
    for (const [actor, direction] of [[first, -1], [second, 1]]) {
      const x = actor.x + direction * dx, y = actor.y + direction * dy;
      if (clearPath(actor, x, y)) {
        actor.x = x;
        actor.y = y;
      }
    }
    const fight = {kind: 'fight', first, second, ends: world.tick + ENGAGEMENT_TICKS};
    first.engagement = second.engagement = fight;
    return fight;
  }

  function checkCombat(unit, zombies, changedUnits, combatStarts) {
    if (world.tick < unit.combatPoll) return;
    unit.combatPoll = world.tick + COMBAT_POLL_TICKS;
    let chasedHuman;
    const chaseRange = chaseRangeSquared(unit, true);
    const charmed = unit.fearOrCharm?.type === CHARM && unit.fearOrCharm.until > world.tick;
    for (const human of charmed ? [] : world.humans.values()) {
      const gap = gapSquared(unit, human);
      if (human.bittenBy || gap >= chaseRange || !clearPath(unit, human.x, human.y)) continue;
      if (gap < BITE_RADIUS ** 2) {
        startBite(unit, human);
        return;
      }
      if (!chasedHuman || (human.id + unit.id) % 2 === 0) chasedHuman = human;
    }
    if (unit.disguised) return;
    if (chasedHuman && !(world.tick < unit.chaseReady)) {
      unit.engagement = {kind: 'chase', human: chasedHuman, ends: world.tick + CHASE_TICKS};
      combatStarts.push([72, chasePacket(world, unit, chasedHuman)]);
      changedUnits.add(unit);
      return;
    }
    const opponent = zombies.find(other => other.team !== unit.team && !other.engagement && !other.disguised &&
      !other.disguiseAnimation && !other.stunnedUntil && !other.curse && !other.detonation && !other.teleport &&
      !other.fearOrCharm?.animating && !other.screech?.posing && !other.phantomCast &&
      other.meltdownAt === undefined &&
      world.units.has(other.id) &&
      gapSquared(unit, other) < CLASH_RADIUS ** 2 && clearPath(unit, other.x, other.y));
    if (opponent) combatStarts.push([79, fightPacket(world, startClash(unit, opponent))]);
  }

  function powerDuration(seat, base) {
    const traits = world.traits[seat];
    return base * (1 + 0.5 * Number(traits.includes(LONGER_POWERS_TRAIT)) + Number(traits.includes(DOUBLE_DURATION_TRAIT)));
  }

  function advanceFearOrCharm(unit, changedUnits) {
    const effect = unit.fearOrCharm;
    if (!effect) return;
    if (effect.animating) {
      advancePowerAnimation(effect, effect.frameWait, unit.slowUntil > world.tick);
      if (effect.frame === effect.midpoint) {
        unit.disguised = false;
        effect.until = world.tick + powerDuration(unit.team, FEAR_CHARM_DURATION);
      }
      if (effect.frame === effect.lastFrame) {
        effect.animating = false;
        changedUnits.add(unit);
      }
    }
    if (!effect.animating && effect.until <= world.tick) delete unit.fearOrCharm;
  }

  function replayCue(cast) {
    const cueTick = cast.tick + world.tick - cast.ends;
    return {cueTick, cue: powerAnnouncement({...cast, tick: cueTick})};
  }

  function stopScreech(unit, changedUnits) {
    const screech = unit.screech;
    if (!screech) return;
    screech.finished = true;
    delete unit.screech;
    if (screech.posing) {
      unit.route = [];
      changedUnits?.add(unit);
    }
  }

  function paralyzeFromScreech(human, screech, powerStates) {
    if (human.bittenBy || human.screechedBy) return;
    const thinkIn = human.state === 1 ? human.puddlePoll : human.thinkIn;
    world.humanAI.stop(human);
    delete human.stunnedUntil;
    human.thinkIn = Math.max(1, thinkIn);
    human.screechedBy = screech;
    human.state = SCREECHED_HUMAN;
    powerStates.set(human, SCREECHED_HUMAN);
  }

  function counterEffects(cast, zombie, changedUnits, changedHumans, powerStates) {
    const {id, y, target} = cast;
    if (target) {
      if (target.stunnedUntil) target.stunnedUntil = world.tick + 1;
      if (zombie) {
        target.disguised = false;
        if (target.fearOrCharm?.animating) target.fearOrCharm.until = 0;
        else delete target.fearOrCharm;
        if (target.screech?.started !== undefined) stopScreech(target, changedUnits);
        if (target.teleport && !target.teleport.flight) {
          delete target.teleport;
          if (powerStates.get(target) === TELEPORT_READY) powerStates.delete(target);
          changedUnits.add(target);
        }
        if (target.hastedUntil || target.slowUntil) {
          setCurrentWalkSpeed(target, walkSpeed(world, target) / speedMultiplier(target));
          delete target.hastedUntil;
          delete target.slowUntil;
          changedUnits.add(target);
        }
      } else if (world.humanAI.clearSpeedEffect(target, false)) changedHumans.add(target);
      return;
    }

    // The client processes Counter before it creates any puddles due this tick.
    const index = world.puddles.findIndex(puddle =>
      puddle.formedAt < world.tick && isInMeltdownPuddle(map, puddle, {x: id, y}));
    if (index !== -1) {
      const [puddle] = world.puddles.splice(index, 1);
      const source = world.units.get(puddle.sourceId);
      if (source) source.puddleCounter = replayCue(cast);
      return;
    }
    const screech = world.screeches.find(effect => !effect.finished && screechContains(effect, id, y));
    if (screech) screech.finished = true;
    else {
      world.terrain.counter(id, y, world.tick, replayCue(cast));
      for (const phantom of world.phantoms) {
        if (phantom.formedAt < world.tick && Math.abs(id - phantom.x) < 17 && y > phantom.y - 43 && y < phantom.y + 2)
          phantom.expiresAt = world.tick + 1;
      }
    }
  }

  function stun(target, zombie, duration, powerStates) {
    if (target.bittenBy || target.engagement?.kind === 'bite' || target.curse || target.meltdownAt !== undefined) return;
    if (target.screech?.posing && target.screech.mobile) return;
    target.stunnedUntil = world.tick + duration;
    if (zombie) {
      cancelEngagement(target);
      delete target.disguiseAnimation;
      delete target.detonation;
      target.route = [];
    } else {
      world.humanAI.stop(target);
      target.state = STUNNED_HUMAN;
    }
    powerStates.set(target, zombie ? STUNNED_ZOMBIE : STUNNED_HUMAN);
  }

  function castTerrain(cast, powerStates) {
    const {type, seat, id, y} = cast;
    const zone = world.terrain.add(type, id, y, world.tick, powerDuration(seat, TERRAIN_DURATION), replayCue(cast));
    if (type !== MIASMA) return;
    for (const unit of world.units.values()) {
      if (!hasResigned(unit.team) && terrainContains(zone, unit.x, unit.y)) stun(unit, true, MIASMA_STUN_TICKS, powerStates);
    }
    for (const human of world.humans.values()) {
      if (terrainContains(zone, human.x, human.y)) stun(human, false, MIASMA_STUN_TICKS, powerStates);
    }
  }

  function startBlast(x, y, firstTick, source, visual, lethal) {
    world.blasts.push(createZombieBlast({map, navigation, world, x, y, firstTick, source, visual, lethal,
      resists: resistsPower}));
  }

  function resistsPower(unit) {
    const traits = world.traits[unit.team];
    if (!traits.includes(SCEPTIC_TRAIT) && !(traits.includes(RESILIENT_TRAIT) && random(100) < 40)) return false;
    unit.resistedAt = world.tick;
    broadcast(82, resistFlash(unit));
    return true;
  }

  function applyShackles({seat, modifier, id, y}, changedUnits, changedHumans) {
    const center = {x: id, y};
    const duration = powerDuration(seat, SHACKLES_DURATION);
    for (const human of world.humans.values()) {
      if (gapSquared(center, human) <= SHACKLES_RADIUS ** 2 &&
          world.humanAI.applySpeedEffect(human, false, world.tick + duration * 2)) changedHumans.add(human);
    }
    if (modifier !== ANNOYING) return;
    for (const unit of world.units.values()) {
      if (unit.team === seat || hasResigned(unit.team) || gapSquared(center, unit) > SHACKLES_RADIUS ** 2) continue;
      if (resistsPower(unit)) continue;
      delete unit.hastedUntil;
      unit.slowUntil = world.tick + duration;
      if (!isWandering(unit)) setCurrentWalkSpeed(unit, WALK_SPEED / 2);
      changedUnits.add(unit);
    }
  }

  function applyPower(cast, zombie, changedUnits, changedHumans, powerStates) {
    const {type, seat, target} = cast;
    if (zombie && type !== COUNTER && resistsPower(target)) return;
    if (type === HAZE) {
      world.hazeUntil[seat] = world.tick + powerDuration(seat, HAZE_DURATION);
      return;
    }
    if (type === QUAKE) {
      world.quakeUntil[seat] = world.tick + powerDuration(seat, QUAKE_DURATION);
      return;
    }
    if (type === COUNTER) {
      counterEffects(cast, zombie, changedUnits, changedHumans, powerStates);
      return;
    }
    if (type === MIASMA || type === BREACH) {
      castTerrain(cast, powerStates);
      return;
    }
    if (type === FIREBALL) {
      startBlast(cast.id, cast.y, world.tick + 1, null, replayCue(cast), cast.modifier === DEADLY);
      return;
    }
    if (type === SHACKLES) {
      applyShackles(cast, changedUnits, changedHumans);
      return;
    }
    if (target.meltdownAt !== undefined || (target.curse && type !== CURSE)) return;
    if (target.screech?.posing && target.screech.mobile && type !== HASTE && !(type === HAMMER && cast.modifier === LETHAL))
      return;
    if (type === HASTE) {
      const until = world.tick + powerDuration(seat, HASTE_DURATION);
      if (!zombie) {
        if (world.humanAI.applySpeedEffect(target, true, until)) changedHumans.add(target);
        return;
      }
      delete target.slowUntil;
      target.hastedUntil = until;
      if (!isWandering(target)) setCurrentWalkSpeed(target, WALK_SPEED * 2);
      if (target.engagement?.kind === 'chase' || target.route.length) changedUnits.add(target);
    } else if (type === DISGUISE) {
      if (target.engagement || target.stunnedUntil || target.disguiseAnimation || target.disguised || target.detonation ||
          target.phantomCast) return;
      target.disguisePose = cast.modifier === REALISTIC ? REALISTIC_DISGUISING : DISGUISING;
      target.disguiseAnimation = {at: world.tick, frame: 0, frameTicks: 0};
      target.route = [];
      powerStates.set(target, target.disguisePose);
    } else if (type === MELTDOWN) {
      if (!canTransformZombie(target)) return;
      cancelEngagement(target);
      target.route = [];
      target.meltdownAt = world.tick;
      powerStates.set(target, MELTING);
    } else if (type === DETONATE) {
      if (!canTransformZombie(target)) return;
      cancelEngagement(target);
      target.route = [];
      const lethal = cast.modifier === LETHAL;
      target.detonation = {at: world.tick, ends: world.tick + (target.disguised ? 1 : DETONATION_WARMUP),
        lethal, ...(lethal && replayCue(cast))};
      powerStates.set(target, DETONATING);
    } else if (type === TELEPORT) {
      if (!canTransformZombie(target) || target.teleport?.flight) return;
      cancelEngagement(target);
      target.route = [];
      target.teleport = {at: world.tick};
      powerStates.set(target, TELEPORT_READY);
    } else if (type === FEAR || type === CHARM) {
      if (!canTransformZombie(target)) return;
      cancelEngagement(target);
      target.route = [];
      const animation = FEAR_CHARM_ANIMATIONS[type];
      target.fearOrCharm = {...animation, type, at: world.tick, frame: 0, frameTicks: 0, animating: true, until: 0};
      powerStates.set(target, animation.pose);
    } else if (type === SCREECH) {
      if (!canTransformZombie(target) || (target.screech && !target.screech.finished)) return;
      cancelEngagement(target);
      const mobile = cast.modifier === MOBILE;
      if (!mobile || isWandering(target)) target.route = [];
      target.screech = {at: world.tick, mobile, posing: true, frame: 0, frameTicks: 0};
      powerStates.set(target, mobile ? MOBILE_SCREECHING : SCREECHING);
    } else if (type === PHANTOM) {
      if (!canTransformZombie(target)) return;
      cancelEngagement(target);
      target.route = [];
      target.disguised = false;
      const pose = cast.modifier === REALISTIC ? CREATING_REALISTIC_PHANTOM : CREATING_PHANTOM;
      target.phantomCast = {at: world.tick, pose, frame: 0, frameTicks: 0};
      powerStates.set(target, pose);
    } else if (type === CURSE) {
      if (!zombie) {
        infect(seat, target);
        return;
      }
      cancelEngagement(target);
      delete target.stunnedUntil;
      delete target.disguiseAnimation;
      delete target.detonation;
      target.route = [];
      target.curse = {at: world.tick, previousTeam: target.team, ...replayCue(cast)};
      target.team = seat;
      target.flags = (target.flags & 0x3fffffff) | (seat << 30);
      powerStates.set(target, CURSED);
    } else if (type === HAMMER) {
      if (cast.modifier === LETHAL) killActor(target, zombie, powerStates);
      else {
        const duration = powerDuration(seat, HAMMER_DURATION);
        stun(target, zombie, zombie ? duration : duration * 3 / 4, powerStates);
      }
    }
  }

  function updatePhase() {
    let activeTeamMask = 0;
    for (const unit of world.units.values()) activeTeamMask |= 1 << unit.team;
    activeTeamMask &= ~resigned;
    const atMostOneTeam = (activeTeamMask & (activeTeamMask - 1)) === 0;
    if (world.phase === 1 && world.tick % 32 === 0 && (!activeTeamMask || world.tick > EARLIEST_FINAL_PHASE) &&
        (world.humans.size <= Math.floor(world.humanTotal / 8) || world.tick >= world.deadline - FINAL_PHASE_TICKS ||
          atMostOneTeam)) {
      world.deadline = world.tick + FINAL_PHASE_TICKS;
      phase(2);
    } else if (world.phase === 2 && (!activeTeamMask || world.tick >= world.deadline)) conclude();
  }

  function step() {
    if (result) return;
    world.tick++;
    world.phantoms = world.phantoms.filter(phantom => phantom.expiresAt > world.tick);
    world.casualties = world.casualties.filter(casualty => {
      if (casualty.ends > world.tick) return true;
      if (casualty.pose === DYING_HUMAN && world.phase === 1) world.deadline -= HUMAN_TIME_VALUE;
      return false;
    });
    const syncScores = world.scoreSyncPending;
    world.scoreSyncPending = false;
    const activeZombies = [];
    const detonating = [];
    for (const unit of world.units.values()) {
      if (unit.detonation?.ends === world.tick) detonating.push(unit);
      if (unit.meltdownAt !== undefined) {
        const elapsed = world.tick - unit.meltdownAt;
        if (elapsed === MELTDOWN_FORM_TICKS) {
          world.puddles.push({...createMeltdownPuddle(map, unit), formedAt: world.tick});
        }
        if (elapsed === MELTDOWN_END_TICKS) {
          stopScreech(unit);
          world.units.delete(unit.id);
          continue;
        }
      }
      if (!hasResigned(unit.team)) activeZombies.push(unit);
      else if (unit.curse && world.tick - unit.curse.at >= CURSE_TICKS) delete unit.curse;
    }
    const changedHumans = new Set();
    const changedUnits = new Set();
    const combatStarts = [];
    const teleportDepartures = [];
    for (const unit of activeZombies) advanceFearOrCharm(unit, changedUnits);
    if (world.terrain.advance(world.tick)) {
      for (const unit of activeZombies) {
        if (!unit.route.length) continue;
        resumeOrders(unit);
        changedUnits.add(unit);
      }
      for (const human of world.humans.values()) {
        if ((human.state !== 1 && human.state !== CHARMED_HUMAN) || clearPath(human, human.targetX, human.targetY)) continue;
        world.humanAI.stop(human);
        human.thinkIn = 1;
        changedHumans.add(human);
      }
    }
    if (world.phase && world.humans.size) {
      const charm = [], fear = [], visible = [];
      for (const unit of activeZombies) {
        const effect = unit.fearOrCharm;
        if (effect?.until > world.tick && effect.type === CHARM) {
          charm.push(unit);
          continue;
        }
        if (effect?.until > world.tick && effect.type === FEAR) fear.push(unit);
        if ((!unit.disguised || unit.teleport) && !unit.stunnedUntil) visible.push(unit);
      }
      const senses = {visible, feared: fear, charmed: charm, phantoms: world.phantoms};
      for (const human of world.humans.values()) {
        if (enterPortal(human, true)) continue;
        if ((human.slowUntil === world.tick || human.hastedUntil === world.tick) &&
            world.humanAI.clearSpeedEffect(human, true)) changedHumans.add(human);
        if (human.bittenBy) continue;
        if (human.screechedBy) {
          if (--human.thinkIn === 0) {
            if (human.screechedBy.finished) {
              world.humanAI.stop(human);
              changedHumans.add(human);
            } else human.thinkIn = 21;
          }
        } else if (human.stunnedUntil) {
          if (world.tick >= human.stunnedUntil) {
            delete human.stunnedUntil;
            human.state = 0;
            changedHumans.add(human);
          }
        } else if (onWalkableTile(human) && world.humanAI.step(human, senses, isInPuddle)) changedHumans.add(human);
      }
    }
    for (const unit of activeZombies) {
      if (unit.slowUntil === world.tick || unit.hastedUntil === world.tick) {
        setCurrentWalkSpeed(unit, walkSpeed(world, unit) / 2);
        delete unit.slowUntil;
        delete unit.hastedUntil;
        if (unit.route.length || unit.engagement?.kind === 'chase') changedUnits.add(unit);
      }
      if (unit.meltdownAt !== undefined || unit.detonation) continue;
      if (unit.curse) {
        if (world.tick - unit.curse.at >= CURSE_TICKS) {
          delete unit.curse;
          changedUnits.add(unit);
        }
        continue;
      }
      if (world.phase !== 0 && enterPortal(unit, false)) continue;
      if (unit.phantomCast) {
        const {phantomCast} = unit;
        if (advancePowerAnimation(phantomCast, 12, unit.slowUntil > world.tick) === 4) {
          world.phantoms.push({x: Math.trunc(unit.x), y: Math.trunc(unit.y), team: unit.team,
            appearance: unit.flags & 1, realistic: phantomCast.pose === CREATING_REALISTIC_PHANTOM,
            formedAt: world.tick, expiresAt: world.tick + powerDuration(unit.team, PHANTOM_DURATION)});
          unit.phantomPlacedAt = world.tick;
          delete unit.phantomCast;
          changedUnits.add(unit);
        }
        continue;
      }
      const screech = unit.screech;
      if (screech?.finished) {
        stopScreech(unit, changedUnits);
        if (screech.posing) continue;
      } else if (screech?.posing) {
        if (screech.started === undefined) {
          if (advanceScreechWindup(screech, unit, world.tick, powerDuration(unit.team, SCREECH_DURATION))) {
            unit.disguised = false;
            if (unit.fearOrCharm?.type === CHARM) delete unit.fearOrCharm;
            world.screeches.push(screech);
          }
        } else if (screech.mobile && unit.route.length) {
          if (moveToward(unit, ...unit.route[0], walkSpeed(world, unit) / 65536)) {
            unit.route.shift();
            changedUnits.add(unit);
          }
          moveScreech(screech, unit);
        }
        continue;
      }
      if (unit.fearOrCharm?.animating) continue;
      if (unit.teleport) {
        const flight = unit.teleport.flight;
        if (flight) {
          if (world.tick === flight.tick + 1) teleportDepartures.push(unit);
          // State 33 ignores the position fields. Update the signed client
          // before its animation attempts to use a locally chosen destination.
          if (world.tick === flight.tick + TELEPORT_VISUAL_TICKS) broadcast(61, standingState(world, unit, 4));
          if (world.tick > flight.tick + TELEPORT_VISUAL_TICKS) delete unit.teleport;
        }
        continue;
      }
      if (unit.stunnedUntil) {
        if (world.tick >= unit.stunnedUntil) {
          delete unit.stunnedUntil;
          changedUnits.add(unit);
        }
        continue;
      }
      if (unit.disguiseAnimation) {
        if (advancePowerAnimation(unit.disguiseAnimation, 10, unit.slowUntil > world.tick) === 5) {
          unit.disguised = true;
          delete unit.disguiseAnimation;
          changedUnits.add(unit);
        }
        continue;
      }
      if (processEngagement(unit, changedUnits)) continue;
      if (!onWalkableTile(unit)) continue;
      const goal = unit.route[0];
      if (goal && moveToward(unit, goal[0], goal[1], walkSpeed(world, unit) / 65536)) {
        unit.route.shift();
        changedUnits.add(unit);
      }
      if (!goal && world.phase) startWander(unit, changedUnits);
      if (world.phase) checkCombat(unit, activeZombies, changedUnits, combatStarts);
    }
    if (world.phase) {
      const powerStates = new Map();
      for (const unit of detonating) {
        stopScreech(unit);
        world.units.delete(unit.id);
        startBlast(Math.trunc(unit.x), Math.trunc(unit.y), world.tick, unit, null, unit.detonation.lethal);
      }
      advanceZombieBlasts(world, (actor, zombie, lethal) => {
        if (zombie && hasResigned(actor.team)) return;
        if (lethal) killActor(actor, zombie, powerStates);
        else stun(actor, zombie, zombie ? BLAST_ZOMBIE_STUN : BLAST_HUMAN_STUN, powerStates);
      });
      advanceZombieScreeches(world, (human, screech) => paralyzeFromScreech(human, screech, powerStates));
      powers.applyReady((cast, zombie) => applyPower(cast, zombie, changedUnits, changedHumans, powerStates));
      // Same-tick events are applied in reverse arrival order. The client
      // must apply a clash or chase first and finish in the power's pose.
      for (const [actor, state] of powerStates) {
        const effect = actor.fearOrCharm;
        const fearOrCharmPose = effect?.pose === state;
        const screechPose = state === SCREECHING || state === MOBILE_SCREECHING;
        const phantomPose = state === CREATING_PHANTOM || state === CREATING_REALISTIC_PHANTOM;
        const startsNextTick = state === MELTING || state === CURSED || state === DETONATING || fearOrCharmPose ||
          screechPose || phantomPose || actor.phantomPlacedAt === world.tick;
        const tick = world.tick + Number(startsNextTick);
        broadcast(61, state === MOBILE_SCREECHING ? movement(world, actor, tick) : standingState(world, actor, state, tick));
        if (actor.screech?.posing && !screechPose) {
          if (actor.screech.started === undefined) stopScreech(actor);
          else actor.screech.posing = false;
        }
        if (effect && !fearOrCharmPose) {
          effect.animating = false;
          if (!effect.until) delete actor.fearOrCharm;
        }
        if (!phantomPose) delete actor.phantomCast;
        if (state !== TELEPORT_READY && actor.teleport) {
          if (visibleTeleportFlight(actor, world.tick)) broadcast(61, standingState(world, actor, 4));
          delete actor.teleport;
        }
      }
    }
    for (const unit of teleportDepartures) if (unit.teleport?.flight) broadcast(61, standingState(world, unit, TELEPORTING));
    for (const [opcode, packet] of combatStarts) broadcast(opcode, packet);
    // A movement update from earlier in the tick would overwrite the new fight or bite pose.
    for (const unit of changedUnits) {
      if (unit.stunnedUntil || unit.disguiseAnimation || unit.curse || unit.detonation || unit.teleport ||
          (unit.screech?.posing && !unit.screech.mobile) ||
          unit.fearOrCharm?.animating || unit.phantomCast || unit.meltdownAt !== undefined ||
          !world.units.has(unit.id)) continue;
      if (unit.engagement?.kind === 'chase') broadcast(61, chaseMovement(unit, unit.engagement.human));
      else if (!unit.engagement) broadcast(61, movement(world, unit));
    }
    for (const human of changedHumans) {
      if (world.humans.has(human.id) && !human.bittenBy && !human.stunnedUntil) broadcast(61, humanMovement(world, human));
    }
    // The client applies same-tick events in reverse arrival order. Sync on a
    // quiet tick so its local portal and infection awards precede the snapshot.
    if (syncScores && !world.scoreSyncPending) {
      const packet = new PacketBuilder().u16(world.tick).u8(members.length);
      for (const score of world.scores) packet.u16(score);
      broadcast(77, packet.finish());
    }
    if (world.tick % 50 === 0) broadcast(70, new PacketBuilder().u16(world.tick).finish());
    if (world.tick === PREPARATION_TICKS) phase(1);
    else if (world.phase) updatePhase();
  }

  function sendOpening(player, seat) {
    let tick = world.tick;
    const replayEffects = seat === 255 && !result;
    if (replayEffects) {
      // Start early enough to replay transformation animations and their cues.
      for (const unit of world.units.values()) {
        if (unit.resistedAt + RESIST_FLASH_TICKS > world.tick) tick = Math.min(tick, unit.resistedAt - 1);
        if (unit.meltdownAt !== undefined) tick = Math.min(tick, unit.meltdownAt);
        if (unit.puddleCounter) tick = Math.min(tick, unit.puddleCounter.cueTick - 1);
        if (unit.curse) tick = Math.min(tick, unit.curse.cueTick - 1);
        if (unit.disguised && unit.curse) tick = Math.min(tick, unit.curse.at - DISGUISE_TICKS - 1);
        if (unit.disguised) tick = Math.min(tick, world.tick - DISGUISE_TICKS - 1);
        else if (unit.disguiseAnimation) tick = Math.min(tick, unit.disguiseAnimation.at - 1);
        if (unit.detonation) tick = Math.min(tick, unit.detonation.at - (unit.disguised ? DISGUISE_TICKS + 1 : 0));
        if (unit.detonation?.lethal) tick = Math.min(tick, unit.detonation.cueTick - 1);
        const flight = visibleTeleportFlight(unit, world.tick);
        if (flight) tick = Math.min(tick, flight.tick - (unit.disguised ? DISGUISE_TICKS + 2 : 1));
        if (unit.fearOrCharm) tick = Math.min(tick, unit.fearOrCharm.at - (unit.disguised ? DISGUISE_TICKS + 1 : 0));
        if (unit.screech && !unit.screech.finished)
          tick = Math.min(tick, unit.screech.at - (unit.disguised ? DISGUISE_TICKS + 1 : 0));
        if (unit.phantomCast) tick = Math.min(tick, unit.phantomCast.at);
      }
      for (const blast of world.blasts) {
        if (blast.source) {
          tick = Math.min(tick, blast.source.detonation.at - (blast.source.disguised ? DISGUISE_TICKS + 1 : 0));
          if (blast.source.detonation.lethal) tick = Math.min(tick, blast.source.detonation.cueTick - 1);
        } else tick = Math.min(tick, blast.visual.cueTick - 1);
      }
      for (const casualty of world.casualties) tick = Math.min(tick, casualty.at - 1);
      for (const zone of world.terrain.zones) {
        // The native snapshot constructor needs more than 50 remaining ticks
        // to restore an already-active zone on its first animation tick.
        if (zone.active) tick = Math.min(tick, zone.expiresAt - TERRAIN_TRANSITION_TICKS - 1);
        else tick = Math.min(tick, zone.cueTick - 1);
      }
    }
    send(player, seat === 255 ? 58 : 57, worldOpening(world, map, members, seat, rated, tick, replayEffects));
    if (resigned) send(player, 64, Buffer.of(resigned));
    if (result) send(player, 62, result);
    else {
      for (const unit of world.units.values()) {
        const action = unit.engagement;
        if (unit.resistedAt + RESIST_FLASH_TICKS > world.tick) send(player, 82, resistFlash(unit));
        if (unit.disguised || unit.disguiseAnimation) {
          const start = unit.disguised ? tick + 1 : unit.disguiseAnimation.at;
          send(player, 61, standingState(world, unit, unit.disguisePose, start));
        }
        if (unit.fearOrCharm) {
          const {pose, at, animating} = unit.fearOrCharm;
          send(player, 61, standingState(world, unit, pose, at + 1));
          if (animating) continue;
        }
        if (unit.screech && !unit.screech.finished) {
          const {at, mobile, posing} = unit.screech;
          send(player, 61, standingState(world, unit, mobile ? MOBILE_SCREECHING : SCREECHING, at + 1));
          if (posing) {
            if (mobile && unit.route.length && world.tick > at + 1) send(player, 61, movement(world, unit));
            continue;
          }
        }
        if (unit.phantomCast) {
          send(player, 61, standingState(world, unit, unit.phantomCast.pose, unit.phantomCast.at + 1));
          continue;
        }
        if (unit.meltdownAt !== undefined) {
          send(player, 61, standingState(world, unit, MELTING, unit.meltdownAt + 1));
          if (unit.puddleCounter) send(player, 80, unit.puddleCounter.cue);
        } else if (unit.curse) {
          send(player, 80, unit.curse.cue);
          send(player, 61, standingState(world, unit, CURSED, unit.curse.at + 1));
        } else if (unit.detonation) sendDetonation(player, unit);
        else if (unit.teleport) {
          const flight = visibleTeleportFlight(unit, world.tick);
          if (flight) {
            send(player, 61, standingState(world, unit, TELEPORT_READY, flight.tick));
            if (world.tick > flight.tick) send(player, 61, standingState(world, unit, TELEPORTING, flight.tick + 1));
          } else if (!unit.teleport.flight) {
            const firstTick = tick + (unit.disguised ? DISGUISE_TICKS + 2 : 0);
            send(player, 61, standingState(world, unit, TELEPORT_READY, Math.max(firstTick, unit.teleport.at)));
          }
        } else if (unit.stunnedUntil) send(player, 61, standingState(world, unit, STUNNED_ZOMBIE));
        else if (action?.kind === 'fight') {
          if (action.first.engagement === action && action.second.engagement === action) {
            if (action.first === unit) send(player, 79, fightPacket(world, action));
          } else send(player, 61, standingState(world, unit, CLASHING));
        } else if (action?.kind === 'bite') send(player, 74, bitePacket(world, unit, action));
        else if (action?.kind === 'chase') {
          send(player, 72, chasePacket(world, unit, action.human));
          send(player, 61, chaseMovement(unit, action.human));
        } else if (unit.route.length) send(player, 61, movement(world, unit));
      }
      for (const human of world.humans.values()) if (human.state !== 0) send(player, 61, humanMovement(world, human));
      for (const {actor, pose, at} of world.casualties) send(player, 61, standingState(world, actor, pose, at));
      for (const blast of world.blasts) {
        const unit = blast.source;
        if (!unit) send(player, 80, blast.visual.cue);
        else {
          if (unit.disguised) send(player, 61, standingState(world, unit, unit.disguisePose, tick + 1));
          sendDetonation(player, unit);
        }
      }
      for (const zone of world.terrain.zones) {
        if (zone.active) continue;
        send(player, 80, zone.cue);
        if (zone.counter) send(player, 80, zone.counter.cue);
      }
      for (const cast of powers.pendingAnnouncements()) send(player, 80, cast);
      if (tick !== world.tick) send(player, 70, new PacketBuilder().u16(world.tick).finish());
    }
  }

  function sendDetonation(player, unit) {
    if (unit.detonation.lethal) send(player, 80, unit.detonation.cue);
    send(player, 61, standingState(world, unit, DETONATING, unit.detonation.at + 1));
  }

  function start() {
    map.openTiles.set(level.openTiles);
    world = createWorld(map, members.map(getLoadout), navigation, level.openTiles, random);
    powers = createZombieDawnPowers(world, {map, portals, broadcast, hasResigned});
    world.powerReadyTicks = powers.readyTicks;
    result = null;
    resigned = 0;
    votes = 0;
    input = members.map(() => ({tokens: 64, at: performance.now()}));
    for (const [seat, member] of members.entries()) sendOpening(member, seat);
    for (const spectator of spectators) sendOpening(spectator, 255);
    timer = schedule(step);
    timer?.unref?.();
  }

  function unwatch(player) {
    if (spectators.delete(player)) send(player, 59, []);
  }

  return {
    start,
    computerStep(player) {
      const seat = members.indexOf(player);
      if (result && votes && !(votes & (1 << seat))) return this.command(player, 61);
      if (result) return;
      for (const unit of world.units.values()) {
        if (unit.team !== seat || unit.engagement || unit.route.length) continue;
        const targets = world.humans.size ? [...world.humans.values()] :
          [...world.units.values()].filter(other => other.team !== seat);
        const distance = target => (target.x - unit.x) ** 2 + (target.y - unit.y) ** 2;
        const target = targets.sort((a, b) => distance(a) - distance(b))[0];
        if (target) this.command(player, 58, new PacketBuilder().u16(0).u16(unit.id)
          .u16(Math.trunc(target.x)).u16(Math.trunc(target.y)).finish());
      }
    },
    command(player, opcode, payload) {
      if (!players.has(player)) return false;
      const seat = members.indexOf(player);
      if (opcode === 61 && result && !resigned && players.size === members.length) {
        votes ^= 1 << seat;
        broadcast(65, Buffer.of(votes));
        if (votes === (1 << members.length) - 1) {
          rated = false;
          startUnratedRematch();
          start();
        }
      }
      if (opcode === 59 && !result && payload.length === 7) powers.request(seat, Buffer.from(payload));
      if (opcode !== 58 || result || payload.length !== 8) return false;
      const command = Buffer.from(payload);
      const unit = world.units.get(command.readUInt16BE(2));
      if (unit?.team !== seat || hasResigned(seat) || unit.stunnedUntil || unit.disguiseAnimation || unit.curse || unit.detonation ||
          unit.fearOrCharm?.animating || unit.phantomCast || (unit.screech?.posing && !unit.screech.mobile) ||
          unit.meltdownAt !== undefined) return false;
      const budget = input[seat], now = performance.now();
      budget.tokens = Math.min(64, budget.tokens + (now - budget.at) / 20);
      budget.at = now;
      if (budget.tokens < 1) return false;
      budget.tokens--;
      const x = command.readUInt16BE(4), y = command.readUInt16BE(6);
      const flight = unit.teleport?.flight;
      if (unit.teleport && !flight) {
        if (!map.openTiles[navigation.tileAt(x, y)]) return false;
        unit.teleport.flight = {tick: world.tick, x: unit.x, y: unit.y};
        unit.x = x;
        unit.y = y;
        return false;
      }
      if (flight?.tick === world.tick) return false;
      const route = findRoute(map, unit, x, y);
      if (!route) return false;
      delete unit.teleport;
      unit.route = route;
      unit.idleTicks = 0;
      if (unit.engagement?.kind === 'fight') {
        unit.combatPoll = endOfClash(unit.engagement, unit);
        cancelEngagement(unit);
      }
      // If the departure was just sent, put the new order on the next client tick.
      let movementTick = world.tick + Number(flight?.tick === world.tick - 1);
      if (unit.screech?.posing && unit.screech.mobile) movementTick = Math.max(movementTick, unit.screech.at + 2);
      if (!unit.engagement) broadcast(61, movement(world, unit, movementTick));
      return false;
    },
    leave(player) {
      if (!players.delete(player)) return players.size === 0;
      const seat = members.indexOf(player);
      if (!result) {
        resigned |= 1 << seat;
        broadcast(64, Buffer.of(resigned));
        for (const unit of world.units.values()) {
          if (unit.team !== seat || (!unit.route.length && !unit.engagement && !unit.stunnedUntil && !unit.disguiseAnimation &&
              !unit.teleport && !unit.fearOrCharm && !unit.screech && !unit.phantomCast)) continue;
          cancelEngagement(unit, true);
          delete unit.stunnedUntil;
          delete unit.disguiseAnimation;
          delete unit.teleport;
          delete unit.fearOrCharm;
          delete unit.phantomCast;
          stopScreech(unit);
          unit.route = [];
          broadcast(61, movement(world, unit));
        }
        if (players.size === 1) conclude(members.indexOf(players.values().next().value));
      }
      send(player, 59, []);
      return players.size === 0;
    },
    watch(player) {
      // A late snapshot uses byte-sized object ids as in the original protocol.
      if (world.nextId > 256 || world.tick > 32767) return false;
      spectators.add(player);
      sendOpening(player, 255);
      return true;
    },
    unwatch,
    close() {
      clearInterval(timer);
      for (const player of players) send(player, 59, []);
      for (const spectator of spectators) unwatch(spectator);
      players.clear();
    },
  };
}
