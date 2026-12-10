import {FIXED_ONE, fixedProduct, fixedQuotient, fixedWideProduct as wide,
  poolCosine, poolSine, sqrtScaled256} from './pool-fixed.mjs';
import {POOL_POCKETS, resolvePoolContacts} from './pool-collisions.mjs';
import {advancePoolCloth} from './pool-motion.mjs';

const MASS = 10485;
const INERTIA = Math.trunc(128 * MASS / 5);
const CUE_STRENGTH = 479232;
const MAX_POWER = 4096;
const TWO_RADII_SQUARED = 256 * FIXED_ONE;
const POCKET_RADIUS_SQUARED = 324 * FIXED_ONE;
const MAX_SHOT_FRAMES = 5000;

function cueOverlaps(table, x, y) {
  return table.balls.some((ball, index) => index > 0 && ball.inPlay &&
    wide(x - ball.x, x - ball.x) + wide(y - ball.y, y - ball.y) < TWO_RADII_SQUARED);
}

export function canPlacePoolCue(table, {x, y}, mode = 2) {
  if (!Number.isInteger(x) || !Number.isInteger(y) ||
      x < (mode === 1 ? 28311808 : 524544) || x > 37224192 || y < 524544 || y > 18349824) return false;
  if (mode === 3) {
    const center = 144 * FIXED_ONE;
    if (x > center || ((x - center) >> 8) ** 2 + ((y - center) >> 8) ** 2 > 31690296) return false;
  }
  return !cueOverlaps(table, x, y);
}

export function restorePoolCue(table) {
  const homeX = 432 * FIXED_ONE;
  const homeY = 144 * FIXED_ONE;
  let x = homeX;
  let y = homeY;
  let radius = 0;
  let angle = 0;
  while (cueOverlaps(table, x, y)) {
    radius += 2048;
    const arc = radius < 262144 ? 256
      : Math.round(Math.asin((Math.trunc(67108864 / (radius >> 8)) >> 5) / 2048) * (4096 / Math.PI));
    angle = (angle + arc) & 4095;
    const radians = angle * Math.PI / 4096;
    x = homeX + (Math.round(Math.sin(radians) * FIXED_ONE) >> 4) * (radius >> 12);
    y = homeY + (Math.round(Math.cos(radians) * FIXED_ONE) >> 4) * (radius >> 12);
  }
  Object.assign(table.balls[0], {x, y, z: -8 * FIXED_ONE, orientation: [FIXED_ONE, 0, 0, 0], inPlay: true});
  const pocket = table.pockets.find(balls => balls.includes(0));
  if (pocket) pocket.splice(pocket.indexOf(0), 1);
}

export function poolCueImpulse({angle, elevation, power, offsetX, offsetY}) {
  const offsetSquared = offsetX ** 2 + offsetY ** 2;
  if (![angle, elevation, power, offsetX, offsetY].every(Number.isInteger) || angle < 0 || angle > 2047 ||
      elevation < 0 || elevation > 1024 || power < 1 || power > MAX_POWER || offsetSquared > 9216) {
    throw new RangeError('Invalid Pool cue strike');
  }
  const depth = -sqrtScaled256(FIXED_ONE - 4 * offsetSquared) >> 9;
  const sinElevation = poolSine(elevation);
  const cosElevation = poolCosine(elevation);
  const sideX = poolSine(angle);
  const sideY = -poolCosine(angle);
  const directionX = fixedProduct(sinElevation, -sideY);
  const directionY = fixedProduct(sinElevation, sideX);
  // The client computes these cross products with signed 32-bit intermediates.
  const basisX = -Math.imul(cosElevation, sideY) >> 16;
  const basisY = Math.imul(cosElevation, sideX) >> 16;
  const basisZ = (Math.imul(sideY, directionX) - Math.imul(sideX, directionY)) >> 16;
  const strikeX = (depth * directionX + offsetX * sideX + offsetY * basisX) >> 9;
  const strikeY = (depth * directionY + offsetX * sideY + offsetY * basisY) >> 9;
  const strikeZ = (depth * cosElevation + offsetY * basisZ) >> 9;
  const force = direction => Math.trunc(fixedProduct(power * direction, CUE_STRENGTH) / MAX_POWER);
  const spin = fixedQuotient(force(FIXED_ONE), INERTIA);
  return {
    vx: fixedQuotient(force(directionX), MASS), vy: fixedQuotient(force(directionY), MASS), vz: 0,
    wx: fixedProduct(-fixedProduct(directionY, strikeZ), spin),
    wy: fixedProduct(fixedProduct(directionX, strikeZ), spin),
    wz: fixedProduct(fixedProduct(directionY, strikeX) - fixedProduct(directionX, strikeY), spin),
  };
}

export function simulatePoolShot(table, strike, {placement, onFrame} = {}) {
  const impulse = poolCueImpulse(strike);
  const balls = table.balls.map(ball => ({...ball, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
    motion: 0, time: 0, cushions: 0}));
  const pockets = table.pockets.map(pocket => pocket.slice());
  const cue = balls[0];
  if (placement) {
    const {x, y} = placement;
    if (!canPlacePoolCue(table, placement)) throw new RangeError('Invalid Pool cue-ball placement');
    cue.x = x;
    cue.y = y;
    cue.inPlay = true;
    const previousPocket = pockets.find(pocket => pocket.includes(0));
    if (previousPocket) previousPocket.splice(previousPocket.indexOf(0), 1);
  }
  if (!cue.inPlay) throw new RangeError('Pool cue ball requires placement before striking');
  Object.assign(cue, impulse, {motion: 1});
  const potted = [];
  const contacts = [];
  let firstContact = -1;
  for (let frame = 1; frame <= MAX_SHOT_FRAMES; frame++) {
    resolvePoolContacts(balls, (type, ball, target) => {
      if (type !== 'ball') balls[ball].cushions++;
      if (type === 'ball' && ball === 0 && firstContact === -1) firstContact = target;
      contacts.push({type, ball, target});
    });
    const newPots = [];
    for (const [index, ball] of balls.entries()) {
      if (!ball.inPlay) continue;
      advancePoolCloth(ball);
      for (const [pocket, center] of POOL_POCKETS.entries()) {
        const x = center.x - ball.x;
        const y = center.y - ball.y;
        if (wide(x, x) + wide(y, y) >= POCKET_RADIUS_SQUARED) continue;
        ball.inPlay = false;
        ball.motion = 0;
        newPots.push({ball: index, pocket});
        contacts.push({type: 'pot', ball: index, target: pocket});
        break;
      }
    }
    potted.push(...newPots);
    for (const {ball, pocket} of newPots.reverse()) pockets[pocket].push(ball);
    onFrame?.(frame, balls);
    if (balls.every(ball => !ball.inPlay || !ball.motion)) {
      return {table: {balls, pockets}, frames: frame, firstContact, potted, contacts};
    }
  }
  throw new RangeError('Pool shot did not settle');
}
