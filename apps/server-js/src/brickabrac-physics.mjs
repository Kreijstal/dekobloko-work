const ATAN = Array.from({length: 2049}, (_, i) => Math.round(Math.atan(i / 2048) * 4096 / Math.PI));
const SINE = Array.from({length: 2049}, (_, i) => Math.round(Math.sin(i * Math.PI / 4096) * 65536));

export const BALL_RADIUS = 6 * 256;
export const BRICK_WIDTH = 34 * 256;
export const BRICK_HEIGHT = 16 * 256;
export const PADDLE_HEIGHT = 15 * 256;

const TOP = 1;
const BOTTOM = 2;
const RIGHT = 4;
const LEFT = 8;

const divide = (x, y) => Math.trunc(x / y);
const multiplyQ8 = (x, y) => Math.floor(x * y / 256);

function sqrtQ8(value) {
  if (value <= 0) return 0;
  if (value === 1) return 256;
  let shift = 0;
  while (value >= 131072) {
    value >>>= 2;
    shift++;
  }
  while (value < 32768) {
    value <<= 2;
    shift--;
  }
  const root = Math.round(Math.sqrt(value) * 256);
  return shift >= 0 ? root << shift : root >> -shift;
}

export function sine(angle) {
  angle &= 8191;
  const half = angle & 4095;
  const index = half <= 2048 ? half : 4096 - half;
  return angle >= 4096 ? -SINE[index] : SINE[index];
}

export function setBallVelocity(ball, angle, speed) {
  ball.vx = ((sine(angle) >> 8) * speed) >> 8;
  ball.vy = ((sine(angle + 2048) >> 8) * -speed) >> 8;
}

export function ballSpeed(ball) {
  return sqrtQ8(ball.vx * ball.vx + ball.vy * ball.vy) >> 8;
}

// The client backtracks along the relative velocity from an overlapping
// sample. The time is in 1/256 tick units and is non-positive on entry.
export function circleContact(circle, rectangle, width, height) {
  const {radius} = circle;
  const x = circle.x + radius;
  const y = circle.y + radius;
  const left = rectangle.x;
  const right = left + width;
  const top = rectangle.y;
  const bottom = top + height;
  if (x + radius <= left || x - radius >= right || y + radius <= top || y - radius >= bottom) return null;

  const dx = Math.max(left - x, 0, x - right);
  const dy = Math.max(top - y, 0, y - bottom);
  if (dx * dx + dy * dy > radius * radius) return null;

  const vx = circle.vx - rectangle.vx;
  const vy = circle.vy - rectangle.vy;
  const leftTime = vx ? divide((left - radius - x) << 8, vx) : (left - radius - x) << 8;
  const rightTime = vx ? divide((right + radius - x) << 8, vx) : (right + radius - x) << 8;
  const topTime = vy ? divide((top - radius - y) << 8, vy) : (top - radius - y) << 8;
  const bottomTime = vy ? divide((bottom + radius - y) << 8, vy) : (bottom + radius - y) << 8;
  const horizontal = leftTime < rightTime ? LEFT : RIGHT;
  const vertical = topTime < bottomTime ? TOP : BOTTOM;
  const horizontalTime = Math.min(leftTime, rightTime);
  const verticalTime = Math.min(topTime, bottomTime);
  const xAtVerticalTime = x + (Math.imul(verticalTime, vx) >> 8);
  const yAtHorizontalTime = y + (Math.imul(horizontalTime, vy) >> 8);
  const validVertical = vy !== 0 && xAtVerticalTime >= left - radius && xAtVerticalTime <= right + radius;
  const validHorizontal = vx !== 0 && yAtHorizontalTime >= top - radius && yAtHorizontalTime <= bottom + radius;

  if (validVertical && (!validHorizontal || verticalTime < horizontalTime)) {
    const normal = vertical === TOP ? 1 : -1;
    if (normal * vy < 0) return null;
    return {body: rectangle, time: verticalTime, face: vertical, nx: 0, ny: normal,
      x: xAtVerticalTime - radius, y: (vertical === TOP ? top - 2 * radius : bottom)};
  }
  const normal = horizontal === LEFT ? 1 : -1;
  if (normal * vx < 0) return null;
  return {body: rectangle, time: horizontalTime, face: horizontal, nx: normal, ny: 0,
    x: (horizontal === LEFT ? left - 2 * radius : right), y: yAtHorizontalTime - radius};
}

export function reflectBall(ball, contact) {
  const {body, nx, ny} = contact;
  ball.x = contact.x;
  ball.y = contact.y;
  if (nx) {
    ball.vx = -ball.vx;
    if (nx * (body.vx - ball.vx) < 0) ball.vx = body.vx;
  } else {
    ball.vy = -ball.vy;
    if (ny * (body.vy - ball.vy) < 0) ball.vy = body.vy;
  }
}

function reboundSpeed(ball) {
  const squared = -(multiplyQ8(ball.vx, -ball.vx) + multiplyQ8(ball.vy, -ball.vy));
  return sqrtQ8(squared << 8) >> 8;
}

export function reboundFromPaddle(ball, contact, random) {
  const paddle = contact.body;
  ball.contacts++;
  ball.brickBounces = 0;
  if (contact.face !== TOP) {
    if (contact.face === BOTTOM) {
      ball.x = contact.x;
      ball.y = contact.y;
      ball.vy = -ball.vy;
    } else {
      reflectBall(ball, contact);
    }
    return;
  }

  ball.x = contact.x;
  ball.y = contact.y;
  const speed = Math.min(3840, reboundSpeed(ball) + paddle.rebound * 16);
  const curve = 43520;
  const offset = ball.x + ball.radius - paddle.x - (paddle.width >> 1);
  const normalY = divide(-sqrtQ8((multiplyQ8(offset, -offset) - multiplyQ8(curve, -curve)) << 8), curve);
  const normalX = divide(offset << 8, curve);
  const projection = (ball.vy * normalY + normalX * ball.vx) >> 7;
  const vx = ball.vx - (normalX * projection >> 8) + 8 - random(16);
  const vy = ball.vy - (normalY * projection >> 8) + 8 - random(16);
  const slope = vx ? Math.abs(divide(vy << 8, vx)) << 8 : 0;
  const angle = slope > 65536 ? 2048 - ATAN[divide(134217728, slope)] : ATAN[slope >> 5];
  if (vx === 0 || angle > 341) {
    ball.vx = vx;
    ball.vy = vy;
  } else {
    ball.vy = -ball.vy;
  }
  const reflectedSpeed = reboundSpeed(ball);
  if (reflectedSpeed) {
    ball.vx = divide(speed * ball.vx, reflectedSpeed);
    ball.vy = divide(speed * ball.vy, reflectedSpeed);
  }
}
