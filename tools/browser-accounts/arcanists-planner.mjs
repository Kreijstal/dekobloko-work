import {centre, createField, fireballDamage, fireballPower, gameLength, launch, rainVolley,
  splashDamage, unitSize} from './arcanists-physics.mjs';

const tower = 2, gate = 4, flash = 10, fireball = 12, shield = 16, rain = 20, thunder = 36;
const charges = [];
for (let t = 1; t <= 100; t++) {
  const power = fireballPower(t);
  if (charges.at(-1)?.power !== power) charges.push({power, start: t});
  const band = charges.at(-1);
  band.ticks = (band.start + t) >> 1;
}

// Do not aim through chat, the spell bar, the map or the edge-scroll strip.
export function visibleAim(state, point) {
  const {left, top, height} = state.camera;
  const x = point.x - left, y = point.y - top;
  const {width: mapWidth, height: mapHeight, bottom} = minimap(state);
  return x >= 12 && x < state.width - 12 && y >= 12 && y < height - 76 &&
    (x < state.width - mapWidth - 8 || y < bottom - mapHeight - 8);
}

function minimap(state) {
  const {width, height} = state.arena;
  const scale = state.width >= 648 + (width >> 3) ? 8 : 16;
  const bottom = state.width < 648 + width / scale ? state.camera.height : state.height;
  return {scale, bottom, width: width / scale, height: height / scale};
}

export function minimapPoint(state, point) {
  const {width, height} = state.arena;
  if (!Number.isInteger(point.x) || !Number.isInteger(point.y) || point.x < 0 || point.x >= width ||
      point.y < 0 || point.y >= height) throw new Error('Point outside arena');
  const {scale, bottom} = minimap(state);
  return {
    x: state.width - 4 - width / scale + Math.round(point.x / scale),
    y: bottom - 4 - height / scale + Math.round(point.y / scale),
  };
}

function playableSpell(state, actor, id) {
  const spell = state.spells.find(s => s.id === id);
  if (!spell) return null;
  if (id === gate && actor.effect === 121) return null;
  if (actor.y > state.arena.height) return id === gate ? spell : null;
  if (!spell.charges || spell.recharge > 0) return null;
  if (spell.openingAllowed === false ||
      (state.openingRestricted && spell.openingAllowed == null && ![tower, gate, shield].includes(id))) return null;
  if (Math.floor(state.round / state.players) < (spell.unlock ?? (id === rain ? 3 : 0))) return null;
  return spell;
}

function friend(state, unit) {
  return unit.seat === state.seat || (state.teamMode && (unit.seat & 1) === (state.seat & 1));
}

// Project the vertical range of the parabola while it crosses the target's
// horizontal interval. This rejects impossible angles before tracing terrain.
function couldReach(shot, target, radius) {
  const dx = target.x - shot.x;
  if (!shot.vx && Math.abs(dx) > radius) return false;
  const along = Math.sign(shot.vx) * dx;
  const speed = Math.abs(shot.vx) / 16;
  const a = speed ? Math.max(1, (along - radius) / speed) : 1;
  const b = speed ? Math.min(256, (along + radius) / speed) : 256;
  if (a > b) return false;
  const y = t => shot.y + t * (shot.vy + 2 * (t - 1)) / 16;
  const apex = Math.max(a, Math.min(b, (2 - shot.vy) / 4));
  return y(apex) <= target.y + radius && Math.max(y(a), y(b)) >= target.y - radius;
}

function directions(origin, target, field, quick) {
  // A square perimeter gives integer cursor positions on both high and
  // low arcs. The cursor only specifies a direction, even for distant foes.
  const side = target.x < origin.x ? -1 : 1;
  const result = [];
  const radius = 112;
  function add(dx, dy) {
    // Keep an aim point above the bottom of the playable viewport. Use a
    // world coordinate so a scrolled camera cannot change a server decision.
    while (dy > 0 && origin.y + dy >= field.height - 12) {
      dx = Math.trunc(dx / 2);
      dy = Math.trunc(dy / 2);
    }
    if (dx || dy) result.push({dx, dy});
  }
  for (let i = 0; i <= radius; i += quick ? 2 : 1) {
    add(side * radius, -i);
    if (i) add(side * radius, i);
    if (i < radius) {
      add(side * i, -radius);
      add(side * i, radius);
    }
  }
  return result;
}

function shotFrom(context, actor, enemy, quick = false) {
  const {field, state, allies} = context;
  const origin = centre(actor), target = centre(enemy);
  const level = state.fireLevel || 0;
  const radius = 64 + Math.trunc(level * 64 / 5);
  const reach = radius + (unitSize(enemy) >> 1) + 2;
  const angles = directions(origin, target, field, quick);
  const seen = new Set();
  const maxTicks = state.ticksRemaining - 20;
  let best;

  function evaluate(shot) {
    if (!couldReach(shot, target, reach)) return null;
    const hit = field.impact(shot, actor);
    if (!hit) return null;
    const damage = fireballDamage(enemy, hit, level);
    if (damage <= 0) return null;
    for (const ally of allies) {
      const unit = ally.id === actor.id ? actor : ally;
      const p = centre(unit);
      if (gameLength(p.x - hit.x, p.y - hit.y) <= radius + (unitSize(unit) >> 1) + 6) return null;
    }
    return {hit, damage, distance: gameLength(target.x - hit.x, target.y - hit.y)};
  }

  for (const {ticks, power} of charges) {
    if (ticks > maxTicks || (quick && power > 20 && power !== 45 && power % 3)) continue;
    for (const {dx, dy} of angles) {
      const shot = launch(origin, dx, dy, power);
      const key = ((shot.vx + 384) * 1024 + shot.vy + 384) * 1024 +
        (shot.x - origin.x + 12) * 32 + shot.y - origin.y + 12;
      if (seen.has(key)) continue;
      seen.add(key);
      const result = evaluate(shot);
      if (!result) continue;
      const {hit, damage, distance} = result;
      let worst = damage;
      // Press/release can straddle frames. Test a tick early and up to
      // two ticks late, including the last tick before auto-release.
      for (const t of [ticks - 1, ticks + 1, ticks + 2]) {
        if (t < 1 || t > 100 || fireballPower(t) === power) continue;
        const variant = evaluate(launch(origin, dx, dy, fireballPower(t)));
        worst = Math.min(worst, variant?.damage ?? 0);
      }
      if (!worst) continue;
      const score = damage + worst - distance * 0.18 - ticks * 0.09 - hit.tick * 0.04;
      if (!best || score > best.score) {
        best = {score, aim: {x: origin.x + dx, y: origin.y + dy}, ticks, power,
          impact: hit, damage, minimumDamage: worst};
        if (quick && worst >= 50) return best;
      }
    }
  }
  return best;
}

function rainAt(context, actor, enemy) {
  const {field, state, allies} = context;
  const target = centre(enemy);
  let best;
  for (let offset = -64; offset <= 64; offset += 8) {
    for (const side of [0, 1]) {
      const x = target.x + offset + side, y = target.y;
      if (x < 0 || x >= field.width || y < 0) continue;
      const hits = rainVolley(x, y, state.fireLevel).map(drop => field.impact(drop, actor, true)).filter(Boolean);
      if (hits.some(hit => allies.some(unit => splashDamage(unit, hit, 25, 72)))) continue;
      const damage = hits.reduce((sum, hit) => sum + splashDamage(enemy, hit, 25, 64), 0);
      if (damage > (best?.damage ?? 0)) best = {x, y, damage, hits};
    }
  }
  return best;
}

// Thunder Shock has fixed speed and no gravity. Aim for the centre of the
// first exposed unit. Subsequent bolts can change the terrain, so don't
// claim a damage estimate for the whole volley.
function thunderAt(context, actor, enemy) {
  const {field, allies} = context;
  const origin = centre(actor), target = centre(enemy);
  const angles = directions(origin, target, field, false);
  let best;
  for (const {dx, dy} of angles) {
    const shot = launch(origin, dx, dy, 48);
    let sx = (shot.x + (shot.vx >> 4)) * 16;
    let sy = (shot.y + (shot.vy >> 4)) * 16;
    for (let i = 0; i < 512; i++) {
      const x = sx >> 4, y = sy >> 4;
      if (x < 0 || x >= field.width || y < 0 || y >= field.height) break;
      if (field.solid(x - 2, y) || field.solid(x + 2, y) || field.solid(x, y - 2) || field.solid(x, y + 2)) {
        const distance = gameLength(x - target.x, y - target.y);
        if (distance < (unitSize(enemy) >> 1) + 8 && distance < (best?.distance ?? Infinity) &&
            !allies.some(u => splashDamage(u, {x, y}, 5, 16))) {
          best = {aim: {x: origin.x + dx, y: origin.y + dy}, distance, hit: {x, y}};
        }
        break;
      }
      sx += shot.vx >> 1;
      sy += shot.vy >> 1;
    }
  }
  return best;
}

// Prefer a short, supported walk to using a teleport. Never walk across a
// cliff to reach a position that happens to be safe on the other side.
function walkToShot(context, actor, enemy, current) {
  const {state, field} = context;
  if (!state.canWalk || actor.type !== 0 || actor.y > field.height || actor.effect === 121) return null;
  let best;
  const toward = actor.x < enemy.x ? 1 : -1;
  // 72 is the input limit, not the turn's walking range. Replan after
  // each command, reserving time to charge and fire at the destination.
  const limit = Math.min(field.width, Math.floor((state.ticksRemaining - 132) * 0.75));
  for (const dir of [toward, -toward]) {
    let y = actor.y, waypoint;
    for (let steps = 1; steps <= limit; steps++) {
      const x = actor.x + dir * steps;
      const next = field.footing(x, y, 4);
      if (next == null || next > field.height - 36) break;
      y = next;
      if (steps === 72) waypoint = {x, y};
      if (steps % (steps <= 72 ? 8 : 24)) continue;
      if ([2, 4, 6].some(i => field.footing(x + dir * i, y, 5) == null)) continue;
      const shot = shotFrom(context, {...actor, x, y}, enemy, true);
      if (!shot || shot.minimumDamage < (current?.minimumDamage ?? 0) + 10) continue;
      const score = shot.score - steps * 0.01;
      if (!best || score > best.score) best = {dir, steps: Math.min(72, steps),
        ...(waypoint ?? {x, y}), score, damage: shot.minimumDamage};
      if (shot.minimumDamage >= 50) break;
    }
  }
  return best;
}

function gateDestination(context, actor, enemy) {
  const {field, state} = context;
  const target = enemy ? centre(enemy) : {x: field.width >> 1, y: field.height >> 1};
  const size = unitSize(actor);
  const half = size >> 1;
  const candidates = [];
  // Consider all floors in a column, including ledges inside a cave.
  for (let x = size + 8; x < field.width - size; x += 16) {
    for (let y = size + 8; y <= field.height - 32; y += 2) {
      if (!field.solid(x, y) || field.solid(x, y - 2)) continue;
      const foot = field.footing(x, y - 1, 16);
      if (foot == null || foot >= field.height - 32) continue;
      const drop = size > 32 ? 26 : 8;
      if (!field.boxClear(x - half, foot - size - drop, x + half, foot - drop)) continue;
      if (size > 32 && !field.boxClear(x - 16, foot - size, x + 16, foot - 6)) continue;
      const distance = gameLength(x - target.x, foot - half - target.y);
      if ((enemy && distance < 135) ||
          (actor.y <= field.height && Math.abs(actor.x - x) < 70 && Math.abs(actor.y - foot) < 70)) continue;
      if (state.units.some(u => u.id !== actor.id && u.hp > 0 && Math.abs(x - u.x) < 64 &&
          Math.abs(u.y - foot) < unitSize(u) + size)) continue;
      let ledge = 0;
      for (const offset of [-48, -24, 24, 48]) {
        if (field.footing(x + offset, foot, 26) != null) ledge++;
      }
      const elevation = target.y - (foot - half);
      const score = ledge * 9 - Math.abs(distance - 245) * 0.08 - Math.abs(elevation - 65) * 0.06
        - (foot > field.height - 100 ? 24 : 0);
      candidates.push({x, y: foot - drop, foot, score});
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  let best;
  for (const spot of candidates.slice(0, 24)) {
    const wizard = {...actor, x: spot.x, y: spot.foot};
    const shot = enemy && state.spells.some(s => s.id === fireball && s.charges) ?
      shotFrom(context, wizard, enemy, true) : null;
    const bolt = enemy && !shot && state.spells.some(s => s.id === thunder && s.charges) &&
      thunderAt(context, wizard, enemy);
    const score = spot.score + (bolt ? 50 : shot?.minimumDamage ?? 0);
    if (!best || score > best.score) best = {...spot, score, followupDamage: shot?.minimumDamage ?? 0, bolt: !!bolt};
    if (bolt || shot?.minimumDamage >= 50) break;
  }
  return best;
}

function cast(spell, point, ticks) {
  const action = {op: 'cast', slot: spell.slot, world: true, x: point.x, y: point.y, pan: true};
  if (ticks) action.holdTicks = ticks;
  return action;
}

function wait(reason) {
  return {kind: 'wait', reason, action: null};
}

// Return one decision. The caller must take a fresh snapshot after a move
// or cast. There is deliberately no game loop or chat input here.
export function planArcanistsTurn(state) {
  if (state?.phase !== 'battle' || !state.myTurn || state.seat !== state.current || state.watching ||
      !Number.isInteger(state.players) || state.players < 2 || state.players > 6 ||
      !Number.isInteger(state.seat) || state.seat < 0 || state.seat >= state.players ||
      !Number.isInteger(state.round) || state.round < 0 || state.animating || state.chargeTicks > 0 ||
      !Number.isInteger(state.ticksRemaining) || state.ticksRemaining <= 12 ||
      state.units.some(u => u.moving)) return wait('No stable turn');
  const actor = state.units.find(u => u.seat === state.seat && u.id === state.seat);
  if (!actor || actor.hp <= 0 || (state.selectedUnit != null && actor.id !== state.selectedUnit)) {
    return wait('Select a stationary wizard');
  }
  const living = state.units.filter(u => u.hp > 0 && u.y <= state.arena.height);
  const enemies = living.filter(u => !friend(state, u) && u.id === u.seat && u.seat >= 0);
  if (!enemies.length && actor.y <= state.arena.height) return wait('No opposing wizard in the arena');
  const field = createField(state, actor);
  const allies = state.units.filter(u => u.hp > 0 && friend(state, u));
  const context = {state, field, allies};
  const spell = id => playableSpell(state, actor, id);
  const underwater = actor.y > field.height;
  const near = enemies.toSorted((a, b) => gameLength(a.x - actor.x, a.y - actor.y)
    - gameLength(b.x - actor.x, b.y - actor.y))[0];

  if (spell(thunder)) {
    for (const enemy of enemies) {
      const bolt = thunderAt(context, actor, enemy);
      if (bolt) return {kind: 'thunder', reason: 'Unobstructed Thunder Shock', target: enemy.id,
        impact: bolt.hit, action: cast(spell(thunder), bolt.aim, 3)};
    }
  }
  let volley;
  if (spell(rain)) {
    for (const enemy of enemies) {
      const candidate = rainAt(context, actor, enemy);
      if (candidate && (!volley || candidate.damage > volley.damage)) volley = {...candidate, enemy};
    }
  }
  let best, target;
  if (spell(fireball)) {
    for (const enemy of enemies) {
      const shot = shotFrom(context, actor, enemy);
      if (!shot) continue;
      if (enemy.hp + (enemy.towerHp || 0) <= shot.minimumDamage) shot.score += 100;
      if (!best || shot.score > best.score) {
        best = shot;
        target = enemy;
      }
    }
    if ((!best || best.minimumDamage < 40) && !(volley?.damage >= 50)) {
      const move = walkToShot(context, actor, near, best);
      if (move) return {kind: 'walk', reason: 'Reach a clear firing position', target: near.id,
        landing: {x: move.x, y: move.y}, followupDamage: move.damage,
        action: {op: 'key', key: move.dir < 0 ? 'left' : 'right', steps: move.steps}};
    }
    if (best && (!volley || best.minimumDamage + 8 >= volley.damage ||
        best.minimumDamage >= target.hp + (target.towerHp || 0))) {
      return {kind: 'fireball', reason: 'Clear trajectory outside friendly splash range', target: target.id,
      power: best.power, impact: best.impact, damage: best.damage, minimumDamage: best.minimumDamage,
      action: cast(spell(fireball), best.aim, best.ticks)};
    }
  }

  if (volley) return {kind: 'rain', reason: 'Angled Rain of Fire clears friendly units', target: volley.enemy.id,
    damage: volley.damage, impacts: volley.hits, action: cast(spell(rain), volley)};
  const self = {x: actor.x + 24, y: actor.y - 36};
  if (spell(flash) && actor.type === 0) {
    const origin = centre(actor);
    const toward = centre(near);
    if (toward.x === origin.x && toward.y === origin.y) toward.y--;
    const hit = launch(origin, toward.x - origin.x, toward.y - origin.y, 45, (unitSize(actor) >> 1) + 14);
    const exposed = living.filter(u => u.id !== actor.id && splashDamage(u, hit, 15, 96));
    if (exposed.includes(near) && !exposed.some(u => friend(state, u) || [11, 20, 27].includes(u.type))) {
      return {kind: 'flash', reason: 'Push back a nearby enemy without a fireball', target: near.id,
        action: cast(spell(flash), toward)};
    }
  }
  if (spell(gate) && (actor.type === 0 || actor.type === 20)) {
    const landing = gateDestination(context, actor, near);
    if (landing && (underwater || landing.followupDamage || landing.bolt || !spell(tower))) {
      return {kind: 'gate', reason: underwater ? 'Escape water' : 'Relocate to supported terrain',
        target: near?.id, landing: {x: landing.x, y: landing.foot}, followupDamage: landing.followupDamage,
        action: cast(spell(gate), landing)};
    }
  }
  if (underwater) return wait('No safe gate destination');
  if (spell(tower) && actor.type === 0 && field.boxClear(actor.x - 17, actor.y - 66, actor.x + 17, actor.y - 14)) {
    return {kind: 'tower', reason: 'Build cover while attacks are unavailable', action: cast(spell(tower), self)};
  }
  if (spell(shield) && actor.effect !== 68) {
    return {kind: 'shield', reason: 'Protect the wizard while attacks are unavailable', action: cast(spell(shield), self)};
  }
  return wait('No safe supported action');
}
