import packets from './packets.js';
import {ZOMBIE_TILE_SIZE as TILE} from './zombie-dawn-maps.mjs';

const {PacketBuilder} = packets;
export const HASTE = 0;
export const MELTDOWN = 1;
export const PHANTOM = 2;
export const DISGUISE = 3;
export const DETONATE = 4;
export const SCREECH = 5;
export const CURSE = 7;
export const HAMMER = 8;
export const MIASMA = 9;
export const BREACH = 10;
export const HAZE = 11;
export const QUAKE = 12;
export const FIREBALL = 13;
export const FEAR = 14;
export const SHACKLES = 15;
export const CHARM = 16;
export const COUNTER = 17;
export const TELEPORT = 18;
export const ANNOYING = 32;
export const IMPOSING = 33;
export const LETHAL = 34;
export const MOBILE = 35;
export const DEADLY = 36;
export const HOSTILE = 37;
export const REALISTIC = 38;
export const SCEPTIC_TRAIT = 45;
export const STARTER_POWERS = Object.freeze([HASTE, DISGUISE, HAMMER, 255, 255]);
export const NO_POWER_MODIFIERS = Object.freeze([255, 255, 255, 255, 255]);
const COOLDOWNS = {[HASTE]: 750, [MELTDOWN]: 1500, [PHANTOM]: 750, [DISGUISE]: 1500, [DETONATE]: 1500, [SCREECH]: 3000,
  [CURSE]: 2250, [HAMMER]: 1500,
  [MIASMA]: 2250, [BREACH]: 2250, [HAZE]: 2250, [QUAKE]: 3000, [FIREBALL]: 2250,
  [FEAR]: 2250, [SHACKLES]: 1500, [CHARM]: 2250,
  [COUNTER]: 1500, [TELEPORT]: 3750};
export const MATCH_POWERS = Object.keys(COOLDOWNS).map(Number);
const CAST_DELAY = 50;
const SHORTER_COOLDOWNS_TRAIT = 59;
const FASTER_COOLDOWNS_TRAIT = 56;
const INFLUENCE_RADIUS_SQUARED = 350 ** 2;
const NO_TARGET = 65535;

export function matchPowerModifier(type, modifier) {
  if (modifier === ANNOYING && (type === HASTE || type === PHANTOM || type === SHACKLES)) return ANNOYING;
  if (modifier === IMPOSING && (type === FEAR || type === CHARM || type === SCREECH)) return IMPOSING;
  if (modifier === LETHAL && (type === DETONATE || type === HAMMER)) return LETHAL;
  if (modifier === MOBILE && type === SCREECH) return MOBILE;
  if (modifier === DEADLY && type === FIREBALL) return DEADLY;
  if (modifier === REALISTIC && (type === PHANTOM || type === DISGUISE)) return REALISTIC;
  return modifier === HOSTILE && (type === MELTDOWN || type === DETONATE || type === CURSE) ? HOSTILE : 255;
}

export function powerAnnouncement({tick, seat, type, modifier, id, y = NO_TARGET}) {
  return new PacketBuilder().u16(tick).u8(seat).u8(type).u8(modifier).u16(id).u16(id).u16(y).finish();
}

function targetsOpposingZombie(type, modifier) {
  if (type === COUNTER || type === HAMMER) return true;
  if (modifier === HOSTILE) return type === MELTDOWN || type === DETONATE || type === CURSE;
  if (modifier === IMPOSING) return type === FEAR || type === CHARM || type === SCREECH;
  return modifier === ANNOYING && (type === HASTE || type === PHANTOM);
}

function acceptsTarget(type, modifier, seat, target, zombie) {
  if (type === CURSE) {
    // Interrupting a bite leaves the original client with a hidden human.
    return zombie ? modifier === HOSTILE && zombie.team !== seat && zombie.engagement?.kind !== 'bite' : !target.bittenBy;
  }
  if (type === HAMMER) return zombie?.team !== seat;
  if (type === COUNTER) return true;
  if (type === HASTE && modifier === ANNOYING) return true;
  return Boolean(zombie && (zombie.team === seat || targetsOpposingZombie(type, modifier)));
}

export function canTransformZombie(zombie) {
  return !zombie.curse && !zombie.stunnedUntil && !zombie.disguiseAnimation && !zombie.detonation &&
    !zombie.fearOrCharm?.animating && !zombie.screech?.posing && !zombie.phantomCast &&
    zombie.engagement?.kind !== 'chase' && zombie.engagement?.kind !== 'bite';
}

export function advancePowerAnimation(animation, frameWait, slowed) {
  if (++animation.frameTicks > frameWait * (slowed ? 2 : 1)) {
    animation.frameTicks = 0;
    animation.frame++;
  }
  return animation.frame;
}

export function createZombieDawnPowers(world, {map, portals, broadcast, hasResigned}) {
  const readyTicks = world.powers.map(() => Array(5).fill(0));
  const pending = [];

  function inInfluence(seat, target) {
    const distance = actor => (Math.trunc(actor.x) - Math.trunc(target.x)) ** 2 +
      (Math.trunc(actor.y) - Math.trunc(target.y)) ** 2;
    if (portals.some(portal => portal.team !== seat && distance(portal) < INFLUENCE_RADIUS_SQUARED)) return false;
    if (portals.some(portal => portal.team === seat && distance(portal) < INFLUENCE_RADIUS_SQUARED)) return true;
    for (const zombie of world.units.values()) {
      if (zombie.team === seat && distance(zombie) < INFLUENCE_RADIUS_SQUARED) return true;
    }
    return false;
  }

  function request(seat, command) {
    const slot = command[2], type = world.powers[seat][slot];
    const modifier = world.modifiers[seat][slot];
    if (type !== COUNTER && world.traits[seat].includes(SCEPTIC_TRAIT)) return;
    const base = COOLDOWNS[type];
    const cooldown = modifier === DEADLY ? base * 4 :
      (modifier === LETHAL || modifier === MOBILE || modifier === HOSTILE || modifier === REALISTIC) ? Math.floor(base * 3 / 2) :
      (modifier === ANNOYING || modifier === IMPOSING) ? Math.floor(base * 4 / 3) : base;
    if (!cooldown || readyTicks[seat][slot] > world.tick) return;
    const groundTarget = type === MIASMA || type === BREACH || type === FIREBALL || type === SHACKLES;
    if (!world.phase && (groundTarget || type === HAZE || type === QUAKE || type === COUNTER)) return;
    const id = command.readUInt16BE(3), y = command.readUInt16BE(5);
    let target, decoy;
    if (type === HAZE || type === QUAKE) {
      if (id !== NO_TARGET || y !== NO_TARGET) return;
    } else if (y !== NO_TARGET) {
      if ((!groundTarget && type !== COUNTER) || id >= map.columns * TILE || y >= map.rows * TILE ||
          !inInfluence(seat, {x: id, y})) return;
    } else {
      if (groundTarget) return;
      if (id === 0 && targetsOpposingZombie(type, modifier)) {
        // Every live client decoy shares object ID zero.
        decoy = world.phantoms.find(phantom => phantom.team !== seat && inInfluence(seat, phantom));
        if (!decoy) return;
      } else {
        const zombie = world.units.get(id);
        target = zombie ?? world.humans.get(id);
        if (!target || (zombie && (hasResigned(zombie.team) || zombie.meltdownAt !== undefined))) return;
        if (zombie?.curse && type !== CURSE && type !== COUNTER) return;
        if (!acceptsTarget(type, modifier, seat, target, zombie)) return;
        if ((type === CURSE || type === HAMMER || zombie?.team !== seat) && !inInfluence(seat, target)) return;
        if (type === DISGUISE && (zombie.engagement || zombie.disguised || zombie.disguiseAnimation || zombie.stunnedUntil ||
            zombie.detonation || zombie.phantomCast)) return;
        if ((type === MELTDOWN || type === DETONATE || type === PHANTOM || type === FEAR || type === CHARM ||
            type === TELEPORT || type === SCREECH) && !canTransformZombie(zombie)) return;
        if (type === SCREECH && zombie.screech && !zombie.screech.finished) return;
        if (type === TELEPORT && zombie.teleport?.flight) return;
      }
    }
    const traits = world.traits[seat];
    const nimble = traits.includes(SHORTER_COOLDOWNS_TRAIT) ? Math.floor(cooldown / 4) : 0;
    const faster = traits.includes(FASTER_COOLDOWNS_TRAIT) ? Math.floor(cooldown / 3) : 0;
    readyTicks[seat][slot] = world.tick + cooldown - nimble - faster;
    const cast = {tick: world.tick, ends: world.tick + CAST_DELAY, seat, type, modifier, id, y, target, decoy};
    pending.push(cast);
    // The signed Detonate handler dereferences its target as a real zombie.
    if (!decoy || type !== DETONATE) broadcast(80, powerAnnouncement(cast));
  }

  function applyReady(apply) {
    while (pending[0]?.ends <= world.tick) {
      const cast = pending.shift();
      const {seat, type, modifier, id, target} = cast;
      if (hasResigned(seat) || cast.decoy) continue;
      const zombie = target && world.units.get(id);
      if (target && ((zombie && hasResigned(zombie.team)) || (zombie ?? world.humans.get(id)) !== target ||
          !acceptsTarget(type, modifier, seat, target, zombie))) continue;
      apply(cast, Boolean(zombie));
    }
  }

  function pendingAnnouncements() {
    return pending.filter(({seat, id, target, decoy, type}) => !hasResigned(seat) &&
      (!decoy || type !== DETONATE && world.phantoms.includes(decoy)) &&
      (!target || (world.units.get(id) ?? world.humans.get(id)) === target)).map(powerAnnouncement);
  }

  return {readyTicks, request, applyReady, pendingAnnouncements};
}
