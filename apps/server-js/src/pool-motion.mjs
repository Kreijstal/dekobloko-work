import {FIXED_ONE, fixedProduct as mul, fixedQuotient as div, fixedWideProduct as wide,
  normalizePoolOrientation, poolCosine, poolSine, sqrtScaled256} from './pool-fixed.mjs';

const MASS = 10485;
const INERTIA = Math.trunc(128 * MASS / 5);
const SLIDING_FRICTION = mul(6429081, 11468);
const ROLLING_FRICTION = mul(6429081, 204);
const SIDE_SPIN_DECAY = 62259;
const SWERVE = 6348;
const STOP_SPEED = mul(3276, 3276);

export function advancePoolBall(ball, time) {
  ball.x = (ball.x + mul(time - ball.time, ball.vx)) | 0;
  ball.y = (ball.y + mul(time - ball.time, ball.vy)) | 0;
  ball.time = time;
}

function spinOrientation(ball) {
  const rate = sqrtScaled256((mul(ball.wx, ball.wx) + mul(ball.wy, ball.wy) + mul(ball.wz, ball.wz)) | 0);
  if (!rate) return;
  const angle = Math.trunc(Math.imul(1024, rate) / 205887) >> 1;
  const sine = poolSine(angle);
  const rw = poolCosine(angle);
  const rx = mul(sine, -div(ball.wx, rate));
  const ry = mul(sine, -div(ball.wy, rate));
  const rz = mul(sine, div(ball.wz, rate));
  const [w, x, y, z] = ball.orientation;
  const rotated = [
    mul(w, rw) - mul(x, rx) - mul(y, ry) - mul(z, rz),
    mul(x, rw) + mul(w, rx) + mul(z, ry) - mul(y, rz),
    mul(y, rw) - mul(z, rx) + mul(w, ry) + mul(x, rz),
    mul(z, rw) + mul(y, rx) - mul(x, ry) + mul(w, rz),
  ];
  ball.orientation = normalizePoolOrientation(normalizePoolOrientation(rotated));
}

function stop(ball) {
  ball.motion = 0;
  ball.vx = ball.vy = ball.vz = ball.wx = ball.wy = ball.wz = 0;
}

function stopIfSlow(ball) {
  if (mul(ball.vx, ball.vx) + mul(ball.vy, ball.vy) < STOP_SPEED &&
      mul(ball.wx, ball.wx) + mul(ball.wy, ball.wy) + mul(ball.wz, ball.wz) < STOP_SPEED) stop(ball);
}

function roll(ball) {
  const contactX = -8 * ball.wy;
  const contactY = 8 * ball.wx;
  if (!contactX && !contactY) return stopIfSlow(ball);
  const norm = sqrtScaled256((mul(contactX, contactX) + mul(contactY, contactY)) | 0);
  if (!norm) return stopIfSlow(ball);
  const x = div(contactX, norm);
  const y = div(contactY, norm);
  ball.wx -= div(Math.trunc(mul(mul(8 * y, MASS), ROLLING_FRICTION) / 50), INERTIA);
  ball.wy += div(Math.trunc(mul(mul(8 * x, MASS), ROLLING_FRICTION) / 50), INERTIA);
  ball.wz = mul(SIDE_SPIN_DECAY, ball.wz);
  ball.vx = 8 * ball.wy;
  ball.vy = -8 * ball.wx;
  if (mul(-ball.vx, x) + mul(-ball.vy, y) < 0) return stop(ball);
  stopIfSlow(ball);
}

function startRolling(ball) {
  ball.wy = Math.trunc(ball.vx / 8) | 0;
  ball.wx = Math.trunc(-ball.vy / 8) | 0;
  ball.wz = 0;
  ball.motion = 2;
}

function slide(ball) {
  const contactX = ball.vx - 8 * ball.wy;
  const contactY = ball.vy + 8 * ball.wx;
  if (!contactX && !contactY) return;
  const norm = sqrtScaled256(wide(contactX, contactX) + wide(contactY, contactY));
  if (!norm) return startRolling(ball);
  const x = div(contactX, norm);
  const y = div(contactY, norm);
  let dx = Math.trunc(-mul(SLIDING_FRICTION, x) / 50);
  let dy = Math.trunc(-mul(SLIDING_FRICTION, y) / 50);
  const frictionSquared = wide(dx, dx) + wide(dy, dy);
  const speedSquared = wide(ball.vx, ball.vx) + wide(ball.vy, ball.vy);
  if (speedSquared < frictionSquared) {
    const friction = sqrtScaled256(frictionSquared);
    const speed = sqrtScaled256(speedSquared);
    dx = Math.trunc(dx * speed / friction);
    dy = Math.trunc(dy * speed / friction);
  }
  ball.vx += dx;
  ball.vy += dy;
  ball.vx += mul(mul(ball.wz, -ball.vy), SWERVE);
  ball.vy += mul(mul(ball.wz, ball.vx), SWERVE);
  ball.wx -= div(Math.trunc(mul(mul(8 * y, MASS), SLIDING_FRICTION) / 50), INERTIA);
  ball.wy += div(Math.trunc(mul(mul(8 * x, MASS), SLIDING_FRICTION) / 50), INERTIA);
  ball.wz = mul(SIDE_SPIN_DECAY, mul(SIDE_SPIN_DECAY, ball.wz));
  const newX = ball.vx - 8 * ball.wy;
  const newY = ball.vy + 8 * ball.wx;
  const changeX = x - newX;
  const changeY = y - newY;
  const before = mul(x, changeX) + mul(y, changeY);
  const after = mul(newX, changeX) + mul(newY, changeY);
  if ((before < 0 && after > 0) || (before > 0 && after < 0)) startRolling(ball);
}

export function advancePoolCloth(ball) {
  advancePoolBall(ball, FIXED_ONE);
  if (ball.wx || ball.wy || ball.wz) spinOrientation(ball);
  if (ball.motion === 2) return roll(ball);
  if (ball.motion === 1) slide(ball);
  stopIfSlow(ball);
}
