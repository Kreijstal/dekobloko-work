import {FIXED_ONE, fixedProduct as mul, fixedQuotient as div, fixedWideProduct as wide,
  sqrtScaled256} from './pool-fixed.mjs';
import {advancePoolBall} from './pool-motion.mjs';

const RADIUS = 8 * FIXED_ONE;
const RADIUS_SQUARED = 64 * FIXED_ONE;
const DIAMETER_SQUARED = 4 * RADIUS_SQUARED;
const BALL_RESTITUTION = 236;
const CUSHION_RESTITUTION = 150;
const CONTACT_SPIN_RETENTION = 128;
export const POOL_OUTLINE = [
  [18, 0], [260, 0], [272, -15], [304, -15], [316, 0], [558, 0],
  [584, -22], [598, -8], [576, 18], [576, 270], [598, 296], [584, 310],
  [558, 288], [316, 288], [304, 303], [272, 303], [260, 288], [18, 288],
  [-8, 310], [-22, 296], [0, 270], [0, 18], [-22, -8], [-8, -22],
].map(([x, y]) => ({x: x * FIXED_ONE, y: y * FIXED_ONE}));
const cushions = POOL_OUTLINE.map((start, index) => {
  const end = POOL_OUTLINE[(index + 1) % POOL_OUTLINE.length];
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const normalX = dy >> 8;
  const normalY = -dx >> 8;
  const norm = sqrtScaled256(mul(normalX, normalX) + mul(normalY, normalY));
  return {start, end, dx, dy, nx: div(normalX, norm), ny: div(normalY, norm),
    length: dx && dy ? sqrtScaled256(mul(dx, dx) + mul(dy, dy)) : 0};
});

export const POOL_POCKETS = [2, 6, 10, 14, 18, 22].map(index => {
  const {start, end} = cushions[index];
  return {x: (start.x + end.x) / 2, y: (start.y + end.y) / 2};
});

function sweepPair(a, b) {
  const vx = b.vx - a.vx;
  const vy = b.vy - a.vy;
  if (!vx && !vy) return -1;
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  if (((mul(dx, vx) + mul(dy, vy)) | 0) > 0) return -1;
  const start = Math.max(a.time, b.time);
  if (a.time < start) {
    dx -= mul(start - a.time, a.vx);
    dy -= mul(start - a.time, a.vy);
  } else if (b.time < start) {
    dx += mul(start - b.time, b.vx);
    dy += mul(start - b.time, b.vy);
  }
  const speedSquared = (mul(vx, vx) + mul(vy, vy)) | 0;
  if (!speedSquared) return -1;
  const dot = 2 * (wide(dx, vx) + wide(dy, vy));
  if ((dot | 0) !== dot) return -1;
  const separation = wide(dx, dx) + wide(dy, dy) - DIAMETER_SQUARED;
  const discriminant = wide(dot, dot) - 4 * wide(speedSquared, separation);
  if (discriminant < 0) return -1;
  const root = sqrtScaled256(discriminant);
  const later = ((root - dot) * 32768 / speedSquared) | 0;
  const earlier = ((-root - dot) * 32768 / speedSquared) | 0;
  if (later > 0 && later <= FIXED_ONE - start && later <= earlier) return start + later;
  if (earlier > 0 && earlier <= FIXED_ONE - start) return start + earlier;
  if ((later <= 0 && earlier > 0) || (earlier <= 0 && later > 0)) return start + 1;
  return -1;
}

function sweepPoint(ball, point) {
  const dx = ball.x - point.x;
  const dy = ball.y - point.y;
  const dot = wide(dx, ball.vx) + wide(dy, ball.vy);
  if (dot >= 0) return -1;
  const distanceSquared = wide(dx, dx) + wide(dy, dy);
  const speedSquared = wide(ball.vx, ball.vx) + wide(ball.vy, ball.vy);
  if (!speedSquared || sqrtScaled256(distanceSquared) - sqrtScaled256(speedSquared) > RADIUS) return -1;
  const discriminant = wide(2 * dot, 2 * dot) - 4 * wide(speedSquared, distanceSquared - RADIUS_SQUARED);
  if (discriminant < 0) return -1;
  const root = sqrtScaled256(discriminant);
  const later = Math.trunc(div((root - 2 * dot) | 0, speedSquared) / 2);
  const earlier = Math.trunc(div((-root - 2 * dot) | 0, speedSquared) / 2);
  const remaining = FIXED_ONE - ball.time;
  if (later > 0 && later <= remaining && later <= earlier) return ball.time + later;
  if (earlier > 0 && earlier <= remaining) return ball.time + earlier;
  if ((later < 0 && earlier > 0) || (earlier < 0 && later > 0)) return ball.time;
  return -1;
}

function sweepAxis(position, velocity, along, alongVelocity, line, start, end, time) {
  if (!velocity) return -1;
  const plus = div(line + RADIUS - position, velocity);
  const minus = div(line - RADIUS - position, velocity);
  for (const hit of plus < minus ? [plus, minus] : [minus]) {
    if (hit <= 0 || hit > FIXED_ONE - time) continue;
    const where = along + mul(hit, alongVelocity);
    if (where >= Math.min(start, end) && where <= Math.max(start, end)) return time + hit;
  }
  return -1;
}

function sweepCushion(ball, {start, end, dx, dy, length}) {
  if (!dx) return sweepAxis(ball.x, ball.vx, ball.y, ball.vy, start.x, start.y, end.y, ball.time);
  if (!dy) return sweepAxis(ball.y, ball.vy, ball.x, ball.vx, start.y, start.x, end.x, ball.time);
  const side = wide(dy, ball.vx) - wide(dx, ball.vy) > 0 ? -1 : 1;
  const x = start.x + side * div(dy * 8, length);
  const y = start.y - side * div(dx * 8, length);
  const denominator = (mul(dx, ball.vy) - mul(dy, ball.vx)) | 0;
  if (!denominator) return -1;
  const hit = div((mul(dy, ball.x - x) - mul(dx, ball.y - y)) | 0, denominator);
  if (hit <= 0 || hit > FIXED_ONE - ball.time) return -1;
  const along = div(ball.x - x + mul(hit, ball.vx), dx);
  return along >= 0 && along <= FIXED_ONE ? ball.time + hit : -1;
}

function applyPair(a, b, time) {
  advancePoolBall(a, time);
  advancePoolBall(b, time);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = sqrtScaled256(Math.floor((dx * dx + dy * dy) / FIXED_ONE));
  const nx = div(dx, length);
  const ny = div(dy, length);
  const va = Math.floor((a.vx * nx + a.vy * ny) / FIXED_ONE);
  const vb = Math.floor((b.vx * nx + b.vy * ny) / FIXED_ONE);
  a.vx += Math.floor(wide(BALL_RESTITUTION * nx, vb) / 256) - wide(nx, va);
  a.vy += Math.floor(wide(BALL_RESTITUTION * ny, vb) / 256) - wide(ny, va);
  b.vx += Math.floor(wide(BALL_RESTITUTION * nx, va) / 256) - wide(nx, vb);
  b.vy += Math.floor(wide(BALL_RESTITUTION * ny, va) / 256) - wide(ny, vb);
  for (const ball of [a, b]) {
    ball.wx = Math.imul(ball.wx, CONTACT_SPIN_RETENTION) >> 8;
    ball.wy = Math.imul(ball.wy, CONTACT_SPIN_RETENTION) >> 8;
    ball.wz = Math.imul(ball.wz, CONTACT_SPIN_RETENTION) >> 8;
    ball.motion = 1;
  }
}

function bouncePoint(ball, point, time) {
  advancePoolBall(ball, time);
  const dx = point.x - ball.x;
  const dy = point.y - ball.y;
  const norm = sqrtScaled256(wide(dx, dx) + wide(dy, dy));
  const nx = div(dx, norm);
  const ny = div(dy, norm);
  const projection = mul(nx, ball.vx) + mul(ny, ball.vy);
  ball.vx -= 2 * mul(projection, nx);
  ball.vy -= 2 * mul(projection, ny);
  ball.wx = Math.imul(ball.wx, CONTACT_SPIN_RETENTION) >> 8;
  ball.wy = Math.imul(ball.wy, CONTACT_SPIN_RETENTION) >> 8;
  ball.wz = Math.imul(ball.wz, CONTACT_SPIN_RETENTION) >> 8;
  ball.motion = 1;
}

function bounceCushion(ball, {dx, dy, nx, ny}, time) {
  advancePoolBall(ball, time - 1);
  if (!dx) {
    ball.vx = -Math.imul(ball.vx, CUSHION_RESTITUTION) >> 8;
    ball.wx = Math.imul(ball.wx, CONTACT_SPIN_RETENTION) >> 8;
    ball.wy = -Math.imul(ball.wy, CONTACT_SPIN_RETENTION) >> 8;
  } else if (!dy) {
    ball.vy = -Math.imul(ball.vy, CUSHION_RESTITUTION) >> 8;
    ball.wx = -Math.imul(ball.wx, CONTACT_SPIN_RETENTION) >> 8;
    ball.wy = Math.imul(ball.wy, CONTACT_SPIN_RETENTION) >> 8;
  } else {
    const projection = (mul(ball.vx, nx) + mul(ball.vy, ny)) | 0;
    ball.vx -= Math.floor(wide(nx, projection) * (256 + CUSHION_RESTITUTION) / 256);
    ball.vy -= Math.floor(wide(ny, projection) * (256 + CUSHION_RESTITUTION) / 256);
    ball.wx = ball.wy = 0;
  }
  ball.wz = Math.imul(ball.wz, CONTACT_SPIN_RETENTION) >> 8;
  ball.motion = 1;
}

export function resolvePoolContacts(balls, record) {
  let lastTime = 0;
  for (const ball of balls) ball.time = 0;
  while (lastTime < FIXED_ONE) {
    let earliest = FIXED_ONE + 1;
    const candidates = [];
    function consider(time, ball, type, target) {
      if (time <= lastTime || time > earliest) return;
      if (time < earliest) {
        earliest = time;
        candidates.length = 0;
      }
      const conflict = candidates.findIndex(contact => contact.ball === ball ||
        (contact.type === 'ball' && contact.target === ball) ||
        (type === 'ball' && (contact.ball === target || (contact.type === 'ball' && contact.target === target))));
      const event = {type, ball, target};
      if (conflict === -1) candidates.push(event);
      else if ((type === 'ball' && candidates[conflict].type !== 'ball') ||
               (type === 'point' && candidates[conflict].type === 'cushion')) candidates[conflict] = event;
    }
    for (const [index, ball] of balls.entries()) {
      if (!ball.inPlay) continue;
      for (let peer = index + 1; peer < balls.length; peer++) {
        const other = balls[peer];
        if (other.inPlay && (ball.motion || other.motion)) {
          const hit = sweepPair(ball, other);
          if (hit >= Math.max(ball.time, other.time)) consider(hit, index, 'ball', peer);
        }
      }
      if (!ball.motion) continue;
      for (const [id, cushion] of cushions.entries()) consider(sweepCushion(ball, cushion), index, 'cushion', id);
      for (const [id, point] of POOL_OUTLINE.entries()) consider(sweepPoint(ball, point), index, 'point', id);
    }
    if (!candidates.length) return;
    lastTime = earliest;
    for (const {type, ball, target} of candidates) {
      if (type === 'ball') applyPair(balls[ball], balls[target], earliest);
      else if (type === 'cushion') bounceCushion(balls[ball], cushions[target], earliest);
      else bouncePoint(balls[ball], POOL_OUTLINE[target], earliest);
      record(type, ball, target);
    }
  }
}
