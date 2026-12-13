import crypto from './crypto.js';
import {BALL_RADIUS, BRICK_WIDTH, BRICK_HEIGHT, PADDLE_HEIGHT,
  ballSpeed, circleContact, reboundFromPaddle, reflectBall, setBallVelocity, sine} from './brickabrac-physics.mjs';

const {IsaacCipher} = crypto;
const PADDLE_CENTER = 153 * 256;
const PADDLE_Y = 400 * 256;
const PADDLE_WIDTH = 88 * 256;
const INTRO = 1;
const PLAY = 2;
const SERVE_DELAY = 4;
const COMPLETE = 7;
const BRICK_AFTER_HIT = [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 22, 23, 0, 0, 25, 26, 0, 28];
const DROP_PERIODS = [-1, -1, -1, 5, 5, 10, 5, 2, 2, 2, 5, 2, 10, 2, 5, 2, 5, 2, 10];
const SOLID_TYPES = [1, 19, 20, 21, 22, 25, 26, 28];

function nextBounded(random, bound) {
  const maximum = 0x7fffffff - (0x100000000 % bound);
  let value;
  do value = random.next() | 0;
  while (value > maximum);
  return value < 0 ? (value + 1) % bound + bound - 1 : value % bound;
}

function matchOrder(seed, seats, levelCount) {
  const random = new IsaacCipher([seed]);
  const seeds = Array.from({length: seats}, () => random.next() | 0);
  const order = Array.from({length: levelCount}, (_, index) => index);
  for (let pass = 0; pass < 5; pass++) {
    for (let index = 0; index < order.length; index++) {
      const target = nextBounded(random, order.length);
      [order[index], order[target]] = [order[target], order[index]];
    }
  }
  return {seeds, order, background: nextBounded(random, 11)};
}

// The applet consumes one ISAAC word per seat, shuffles the whole pack
// five times, then draws a background. Keep that draw order intact.
export function brickOpening(seed, seats, levelCount) {
  const {order, background} = matchOrder(seed, seats, levelCount);
  return {level: order[0], background};
}

function bodyChecksum({x, y, vx, vy, state, type}) {
  const tag = ((11 * state + 666) << 23) | (3 * (type + 5) << 7);
  const position = ((y * 17 + 10855845) << 3) ^ (x * 31 + 15790320);
  const velocity = (58339 + 11 * vx) | (29 * vy << 13);
  return tag ^ (position + velocity);
}

function rectangleChecksum(body, width, height) {
  const dimensions = ((33029 + height * 37) << 13) + ((41 * width + 29813) << 2);
  return dimensions ^ bodyChecksum(body);
}

function brickChecksum(brick) {
  return rectangleChecksum(brick, BRICK_WIDTH, BRICK_HEIGHT)
    ^ (brick.elapsed * 19 + brick.duration * 23 + brick.segmentTick * 17 + 4641)
    ^ ((405 + 27 * brick.flags) << 21)
    ^ ((47802 + brick.path * 3) << 4)
    ^ ((4643 + brick.pending * 23) << 8)
    ^ ((brick.portal * 7 + 35) << 2);
}

function levelChecksum(groups, paths) {
  let checksum = 0;
  let pathShift = 7;
  for (const {points, duration} of paths) {
    let pathChecksum = (-1437511254 + ((73 + points.length * 71) << 3)) ^ ((duration * 21 + 29298) << 9);
    for (const point of points) pathChecksum ^= 1734820418 ^ bodyChecksum(point) ^ ((101 * point.duration + 42148) << 2);
    pathShift = (pathShift * 3 + 11) & 31;
    checksum ^= (pathChecksum << pathShift) | (pathShift >>> (32 - pathShift));
  }
  for (const [index, bricks] of groups.entries()) {
    const shift = 5 + 7 * index;
    let groupChecksum = 0;
    for (const brick of bricks) if (!(brick.flags & 1)) groupChecksum ^= brickChecksum(brick);
    checksum ^= (groupChecksum << shift) | (groupChecksum >>> (32 - shift));
  }
  return checksum;
}

function interpolate(brick, points) {
  const to = points[brick.destination];
  const from = points[(brick.destination + points.length - 1) % points.length];
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  brick.x = from.x + Math.trunc(Math.imul(dx, brick.segmentTick) / to.duration);
  brick.y = from.y + Math.trunc(Math.imul(dy, brick.segmentTick) / to.duration);
  brick.vx = Math.trunc(dx / to.duration);
  brick.vy = Math.trunc(dy / to.duration);
}

function initializeBricks(level) {
  let portalCount = 0;
  const groups = level.groups.map(group => group.map(value => {
    const brick = {...value, portal: value.type === 28 ? portalCount++ : 0, duration: 0, segmentTick: 0};
    if (brick.flags & 4) {
      const {points, duration} = level.paths[brick.path];
      brick.duration = duration;
      brick.elapsed %= duration;
      brick.segmentTick = brick.elapsed;
      // Motion is indexed by the destination, starting with the segment from
      // the first waypoint to the second (or back to itself for one point).
      let dest = 1 % points.length;
      while (brick.segmentTick >= points[dest].duration) {
        brick.segmentTick -= points[dest].duration;
        dest = (dest + 1) % points.length;
      }
      brick.destination = dest;
      interpolate(brick, points);
    }
    return brick;
  }));
  const borders = [];
  const columns = level.width / 34;
  for (let column = -1; column <= columns; column++) {
    const side = column === -1 || column === columns;
    for (let row = -1; row < (side ? 31 : 0); row++) {
      borders.push({
        x: column * BRICK_WIDTH, y: row * BRICK_HEIGHT, vx: 0, vy: 0,
        type: 1, state: 0, pending: -1, flags: 1, path: 0, elapsed: 0, duration: 0, segmentTick: 0, portal: 0,
      });
    }
  }
  groups[2].unshift(...borders);
  return groups;
}

function makeBall(x, y, angle = 0) {
  return {x, y, vx: 0, vy: 0, type: 0, state: 0, radius: BALL_RADIUS, angle,
    contacts: 0, brickBounces: 0, phase: 0, penetration: 0};
}

function circleChecksum(circle) {
  return bodyChecksum(circle) ^ ((circle.radius + 1365) << 6);
}

function countsForProgress(type) {
  return type >= 2 && type <= 27 && type !== 25;
}

function advanceBubble(bubble) {
  bubble.y += bubble.vy;
  if (bubble.y < -6144) bubble.y += 129024;
  if (bubble.phase === 0) {
    if (bubble.state === 32) bubble.phase = 1;
    bubble.distortion += 500;
  } else if (bubble.phase === 1) {
    const angle = bubble.offset + bubble.state * bubble.step;
    bubble.distortion = (Math.imul(bubble.amplitude, sine(angle)) >> 16) + 16000;
    if (bubble.state === 532) {
      bubble.phase = 2;
      bubble.fade = Math.trunc(bubble.distortion / 32);
    }
  } else if (bubble.fade < bubble.distortion) {
    bubble.distortion -= bubble.fade;
  } else if (Math.trunc(bubble.fade / 2) < bubble.distortion) {
    bubble.distortion = Math.trunc(bubble.distortion * 4 / 5);
  }
  return bubble.state++ !== 564;
}

function createBoard(seed, seat, levels, order, period) {
  const random = new IsaacCipher([seed]);
  const rightEdge = 2 * PADDLE_CENTER;
  const paddle = {x: PADDLE_CENTER - PADDLE_WIDTH / 2, y: PADDLE_Y, vx: 0, vy: 0, type: 0, state: 0,
    width: PADDLE_WIDTH, size: 8, rebound: 1, reversed: 0, catch: 0, aftertouch: 0};
  let level;
  let bricks;
  let portals;
  let levelIndex = 0;
  let activeBalls = [];
  let queuedBalls = [];
  let drops = [];
  let bubbles = [];
  let buildTicks = 0;
  const pendingPowers = [];
  const collected = [];
  const dropCounters = Array(29).fill(0);
  let tick = 0;
  let state = 0;
  let stateTicks = 0;
  let randomCalls = 0;
  let cleared = 0;
  let lifeClears = 0;
  let countedBricks;
  let lives = 4;

  function bounded(bound) {
    randomCalls++;
    return nextBounded(random, bound);
  }

  function drawRandom() {
    randomCalls++;
    return random.next();
  }

  function placeBall(ball) {
    ball.x = paddle.x + (paddle.width >> 1) - ball.radius + Math.trunc(paddle.width * ball.angle / 3072);
    ball.y = paddle.y - 2 * ball.radius;
  }

  function serve() {
    paddle.x = PADDLE_CENTER - PADDLE_WIDTH / 2;
    paddle.width = PADDLE_WIDTH;
    paddle.size = 8;
    paddle.rebound = 1;
    paddle.aftertouch = 0;
    const ball = makeBall(0, 0, bounded(2048) - 1024);
    setBallVelocity(ball, ball.angle, 1536);
    placeBall(ball);
    activeBalls = [];
    queuedBalls = [ball];
    drops = [];
  }

  function loadLevel() {
    const source = levels[order[levelIndex % (period || order.length)]];
    level = {...source, paths: source.paths.map(path => ({
      ...path, points: path.points.map(point => ({...point})),
    }))};
    bricks = initializeBricks(level);
    portals = bricks.flat().filter(brick => brick.type === 28);
    countedBricks = bricks.flat().filter(({type, pending}) =>
      type !== 1 && type !== 25 && type !== 28 && (type !== 0 || pending !== 2)).length;
    if (levelIndex > 0) {
      for (const group of bricks) for (const brick of group) {
        brick.state = 0;
        brick.pending = brick.type;
      }
    }
    serve();
    state = INTRO;
    stateTicks = 0;
  }

  function selectContact(ball) {
    let hit = null;
    for (let layer = bricks.length - 1; layer >= 0; layer--) {
      const group = bricks[layer];
      for (let index = group.length - 1; index >= 0; index--) {
        const brick = group[index];
        if (brick.pending === 0 || (ball.phase && !SOLID_TYPES.includes(brick.type))) continue;
        if ((brick.flags & 4) && brick.segmentTick === 0) {
          const points = level.paths[brick.path].points;
          if (points[(brick.destination + points.length - 1) % points.length].duration === 1) continue;
        }
        const candidate = circleContact(ball, brick, BRICK_WIDTH, BRICK_HEIGHT);
        if (candidate && candidate.time <= (hit?.time ?? 0)) hit = candidate;
      }
      if (hit) break;
    }
    const candidate = circleContact(ball, paddle, paddle.width, PADDLE_HEIGHT);
    return candidate && candidate.time <= (hit?.time ?? 0) ? candidate : hit;
  }

  function toggleBricks() {
    for (const group of bricks) for (const brick of group) {
      if (brick.type === 26 && brick.pending !== 0) {
        if (brick.pending === 27) {
          brick.type = 27;
          brick.pending = 26;
          brick.state = 15 - brick.state;
        } else {
          brick.pending = 27;
          brick.state = 0;
        }
      } else if (brick.type === 27 && brick.pending === 26) {
        brick.type = 26;
        brick.pending = 27;
        brick.state = 15 - brick.state;
      } else if (brick.type === 27 && brick.pending < 0) {
        brick.pending = 26;
        brick.state = 0;
      }
    }
  }

  function hitBrick(ball, contact) {
    const brick = contact.body;
    if (brick.type === 28) {
      const index = bounded(portals.length - 1);
      const target = portals[index + (index >= brick.portal ? 1 : 0)];
      const angle = 1024 - Math.ceil(bounded(65536) / 128);
      ball.x = target.x + BRICK_WIDTH / 2 - ball.radius;
      ball.y = target.y - 2 * ball.radius;
      setBallVelocity(ball, ball.vx < 0 ? -angle : angle, ballSpeed(ball));
      return;
    }
    if (SOLID_TYPES.includes(brick.type) || (!ball.penetration && !ball.phase)) {
      reflectBall(ball, contact);
      ball.contacts++;
      if ((++ball.brickBounces & 3) === 0) {
        ball.vx += 2 - bounded(4);
        ball.vy += 2 - bounded(4);
      }
    }
    const type = brick.type;
    if (!ball.phase && (type !== 19 || contact.face === 1) && (type !== 20 || contact.face === 2)) {
      if (type === 25) toggleBricks();
      if (type === 26 && brick.pending === 27) {
        brick.type = 27;
        brick.pending = 0;
        brick.state = 0;
      } else if (type !== 27 || brick.pending !== 26) {
        brick.pending = BRICK_AFTER_HIT[type];
        brick.state = 0;
        if ((brick.flags & 2) !== 0) {
          if (DROP_PERIODS[type] > 0) dropCounters[type] = (dropCounters[type] + 1) % DROP_PERIODS[type];
          if (dropCounters[type] === 0) {
            drops.push({x: brick.x + BRICK_WIDTH / 2 - 2048, y: brick.y + 2 * BRICK_HEIGHT,
              vx: 0, vy: 1024, radius: 2048, type, state: 0});
          }
        }
      }
    }
    if ((type === 19 || type === 20) && brick.pending < 0) {
      brick.pending = type;
      brick.state = 0;
    }
  }

  function advanceBall(ball) {
    let attempts = 0;
    while (attempts < 5) {
      ball.x += Math.trunc(ball.vx / 8);
      ball.y += Math.trunc(ball.vy / 8);
      if (ball.y > 122880) return 'lost';
      const hit = selectContact(ball);
      if (hit?.body === paddle) {
        reboundFromPaddle(ball, hit, bounded);
        if (paddle.catch) {
          ball.contacts = 0;
          return 'queued';
        }
      } else if (hit) hitBrick(ball, hit);
      const remaining = selectContact(ball);
      if (!remaining || (ball.phase && remaining.body !== paddle && !(remaining.body.flags & 1))) break;
      attempts++;
    }
    if (attempts === 5 || ball.x < 0 || ball.y < 0 || ball.x > rightEdge) {
      setBallVelocity(ball, bounded(2048) - 1024, 1536);
      ball.contacts = 0;
      ball.brickBounces = 0;
      return 'queued';
    }
    return 'active';
  }

  function charge(ball) {
    ball.contacts = 0;
    const x = ball.x + ball.radius;
    const y = ball.y + ball.radius;
    const radius = 15360;
    for (const group of bricks) for (const brick of group) {
      const dx = Math.max(brick.x - x, 0, x - brick.x - BRICK_WIDTH);
      const dy = Math.max(brick.y - y, 0, y - brick.y - BRICK_HEIGHT);
      if (!brick.type || dx >= radius || dy >= radius || dx * dx + dy * dy > radius * radius) continue;
      if (brick.type === 22) brick.type = 23;
      if (brick.type === 21) brick.type = 22;
      brick.pending = BRICK_AFTER_HIT[brick.type];
      brick.state = 0;
    }
  }

  function advanceBricks(building) {
    if (building) {
      for (const {points} of level.paths) for (const point of points) point.y += 256;
    }
    for (const group of bricks) {
      for (let i = 0; i < group.length; i++) {
        const brick = group[i];
        if (building && !(brick.flags & 5)) brick.y += 256;
        if (brick.pending >= 0 && ++brick.state === 16) {
          brick.state = 0;
          if (brick.pending === 0) {
            if (countsForProgress(brick.type)) {
              countedBricks--;
              cleared++;
              lifeClears++;
            }
            group.splice(i--, 1);
            continue;
          }
          if (brick.type === 0) countedBricks++;
          brick.type = brick.pending;
          brick.pending = -1;
        }
        if (brick.flags & 4) {
          const {points, duration} = level.paths[brick.path];
          interpolate(brick, points);
          brick.elapsed++;
          if (++brick.segmentTick === points[brick.destination].duration) {
            brick.segmentTick = 0;
            brick.elapsed %= duration;
            brick.destination = (brick.destination + 1) % points.length;
          }
        }
      }
    }
  }

  function buildRow() {
    for (let column = 1; column <= 7; column++) {
      bricks[2].push({x: column * BRICK_WIDTH, y: BRICK_HEIGHT, vx: 0, vy: 0, type: 0, state: 0,
        pending: 2, flags: 0, path: 0, elapsed: 0, duration: 0, segmentTick: 0, portal: 0});
    }
    for (const group of bricks) for (const brick of group) {
      if (!(brick.flags & 1) && brick.y > 81920) {
        brick.pending = 0;
        brick.state = 0;
      }
    }
  }

  function resizePaddle(change) {
    if (paddle.size + 2 * change < 0 || paddle.size + 2 * change > 14) return;
    paddle.size += 2 * change;
    paddle.width += 3072 * change;
    paddle.x -= 1536 * change;
  }

  function startBubbles() {
    if (bubbles.length) return;
    const stream = new IsaacCipher([drawRandom()]);
    const cellWidth = Math.trunc((306 - 68) / 8);
    for (let column = 0; column < 8; column++) for (let row = 0; row < 8; row++) {
      bubbles.push({
        x: (cellWidth * column + 34 + nextBounded(stream, cellWidth)) << 8,
        y: (480 + 60 * row + nextBounded(stream, 60)) << 8,
        vx: 0, vy: -768, radius: 5120 + nextBounded(stream, 2), type: 0, state: 0,
        offset: nextBounded(stream, 4096), step: 300 + nextBounded(stream, 100),
        amplitude: 8000 + nextBounded(stream, 1000), phase: 0, fade: 0, distortion: 0,
      });
    }
  }

  function applyPower(type) {
    switch (type) {
      case 3: paddle.reversed += 250; break;
      case 4:
        for (const ball of [...activeBalls, ...queuedBalls]) {
          ball.penetration += 150;
          ball.phase = 0;
        }
        break;
      case 5: lives++; break;
      case 6: startBubbles(); break;
      case 7: resizePaddle(-1); break;
      case 8: paddle.rebound = Math.min(8, paddle.rebound + 1); break;
      case 9: {
        if (activeBalls.length) {
          const arrival = activeBalls.map(ball => ball.vy ? Math.trunc((31457280 - (ball.y << 8)) / ball.vy) : 0);
          const last = Math.max(...arrival);
          for (const ball of activeBalls) {
            ball.contacts = 0;
            ball.penetration = 0;
          }
          activeBalls = activeBalls.filter((_, i) => arrival[i] === last);
          queuedBalls = [];
        } else if (queuedBalls.length) {
          queuedBalls = queuedBalls.slice(0, 1);
          queuedBalls[0].contacts = 0;
          queuedBalls[0].penetration = 0;
        }
        while (paddle.size > 8) resizePaddle(-1);
        paddle.aftertouch = 0;
        paddle.catch = 0;
        break;
      }
      case 10: {
        if (activeBalls.length !== 1) break;
        const [ball] = activeBalls;
        const {x, y, vx, vy} = ball;
        const speed = ballSpeed(ball);
        for (let i = 1; i < 8; i++) activeBalls.push(makeBall(x, y));
        activeBalls.forEach((sphere, i) => {
          sphere.vx = vx + (15 * sine(i * 1024 + 2048) >> 8);
          sphere.vy = vy + (15 * sine(i * 1024) >> 8);
          const current = ballSpeed(sphere);
          if (current) {
            sphere.vx = Math.trunc(speed * sphere.vx / current);
            sphere.vy = Math.trunc(speed * sphere.vy / current);
          }
        });
        break;
      }
      case 11:
      case 13:
        for (const ball of activeBalls) {
          const speed = ballSpeed(ball);
          const target = Math.min(3840, Math.max(512, speed + (type === 11 ? 128 : -128)));
          if (speed) {
            ball.vx = Math.trunc(ball.vx * target / speed);
            ball.vy = Math.trunc(ball.vy * target / speed);
          }
        }
        break;
      case 12: paddle.aftertouch += 300; break;
      case 14: paddle.catch += 150; break;
      case 15:
        for (const ball of [...activeBalls, ...queuedBalls]) {
          ball.phase += 150;
          ball.penetration = 0;
        }
        break;
      case 16: buildTicks += 16; break;
      case 17: resizePaddle(1); break;
      case 18: for (const ball of activeBalls) ball.contacts += 40; break;
    }
  }

  function advance(mask) {
    while (pendingPowers[0]?.at <= tick) applyPower(pendingPowers.shift().type);
    tick++;
    if (state === 0) {
      loadLevel();
      return;
    }
    if (state === INTRO || state === SERVE_DELAY) {
      if (state === INTRO && levelIndex > 0) {
        for (const group of bricks) for (const brick of group) {
          if (brick.pending >= 0 && ++brick.state === 16) {
            brick.state = 0;
            brick.pending = -1;
          }
        }
      }
      const delay = state === INTRO && levelIndex > 0 ? 40 : 75;
      if (++stateTicks === delay) {
        state = state === INTRO ? SERVE_DELAY : PLAY;
        stateTicks = 0;
      }
      return;
    }
    if (state !== PLAY) return;
    if (paddle.reversed > 0) mask ^= 3;
    paddle.vx = (Boolean(mask & 2) - Boolean(mask & 1)) * 2048;
    if (mask & 4) {
      const charged = activeBalls.filter(ball => ball.contacts >= 40);
      if (charged.length) for (const ball of charged) charge(ball);
      else if (queuedBalls.length) activeBalls.push(queuedBalls.shift());
    }
    const building = buildTicks > 0 && !bricks.some(group =>
      group.some(brick => countsForProgress(brick.type) && brick.y >= 81920));
    advanceBricks(building);
    for (const ball of [...activeBalls, ...queuedBalls]) {
      if (ball.phase > 0) ball.phase--;
      if (ball.penetration > 0) ball.penetration--;
    }
    if (paddle.reversed > 0) paddle.reversed--;
    if (paddle.catch > 0) paddle.catch--;
    if (paddle.aftertouch > 0) paddle.aftertouch--;
    if (building && --buildTicks % 16 === 0) buildRow();
    bubbles = bubbles.filter(advanceBubble);

    for (let substep = 0; substep < 8; substep++) {
      for (let i = 0; i < drops.length; i++) {
        const drop = drops[i];
        drop.y += drop.vy / 8;
        if (drop.y > 122880) {
          bounded(100);
          drops.splice(i--, 1);
        } else if (circleContact(drop, paddle, paddle.width, PADDLE_HEIGHT)) {
          collected.push(drop.type);
          drops.splice(i--, 1);
        }
      }
      paddle.x = Math.min(rightEdge - paddle.width, Math.max(0, paddle.x + paddle.vx / 8));
      if (paddle.aftertouch > 0) {
        const center = paddle.x + paddle.width / 2;
        for (const ball of activeBalls) {
          const rightOfPaddle = ball.x + ball.radius > center;
          if (rightOfPaddle === (ball.vx > 0)) ball.vx = -ball.vx;
        }
      }
      for (const group of bricks) {
        for (const brick of group) {
          if ((brick.flags & 4) && level.paths[brick.path].points[brick.destination].duration > 1) {
            brick.x += Math.trunc(brick.vx / 8);
            brick.y += Math.trunc(brick.vy / 8);
          }
        }
      }
      for (let i = 0; i < activeBalls.length; i++) {
        const ball = activeBalls[i];
        const outcome = advanceBall(ball);
        if (outcome === 'active') continue;
        activeBalls.splice(i--, 1);
        if (outcome === 'queued') queuedBalls.push(ball);
        else if (!activeBalls.length && !queuedBalls.length) {
          lifeClears = 0;
          serve();
          state = SERVE_DELAY;
          stateTicks = 0;
        }
      }
      for (const ball of queuedBalls) placeBall(ball);
    }
    paddle.vx = 0;
    for (const group of bricks) {
      for (const brick of group) if (brick.flags & 4) interpolate(brick, level.paths[brick.path].points);
    }
    if (!countedBricks && !buildTicks) {
      levelIndex++;
      stateTicks = 0;
      state = levelIndex === period ? COMPLETE : 0;
    }
  }

  function maskedChecksum() {
    let checksum = 455818059 ^ ((state * 83 + 255) << 21) ^ ((238 + stateTicks * 73) << 12);
    checksum ^= 65535 ^ ((15601376 + 67 * levelIndex) << 3) ^ ((lives * 61 + 961453) << 10);
    checksum ^= (countedBricks * 11 + lifeClears * 17 + 14334957) ^ ((13287405 + cleared * 103) << 6);
    checksum ^= ((5457 + 31 * seed) << 5) ^ ((43 * randomCalls + 818) << 9);
    checksum ^= ((7 * 306 + 61453) << 8) ^ ((19 * 153 + 17) << 17) ^ ((12648430 + seat * 30 * 17) << 3);
    checksum ^= (21879 + tick * 23) << 12;
    checksum ^= levelChecksum(bricks, level.paths);
    for (const ball of [...activeBalls, ...queuedBalls]) {
      checksum ^= -19088744 ^ circleChecksum(ball) ^ ((ball.penetration * 83 + 119) << 12)
        ^ ((57 + ball.phase * 13) << 18) ^ ((6483 + ball.contacts * 53) << 3) ^ ((ball.angle * 5 + 289) << 5);
    }
    for (const drop of drops) checksum ^= (131 << 5) ^ circleChecksum(drop);
    let paddleChecksum = rectangleChecksum(paddle, paddle.width, PADDLE_HEIGHT) ^ 1381323349 ^ ((rightEdge * 41) << 5);
    paddleChecksum += 64175 + PADDLE_CENTER * 11;
    paddleChecksum ^= ((51 + paddle.size * 31) << 22) ^ ((85 + paddle.reversed * 59) << 11);
    paddleChecksum += paddle.catch * 29 << 26;
    checksum ^= paddleChecksum ^ ((10 + paddle.rebound * 13) << 28) ^ ((paddle.aftertouch * 83 + 45050) << 2);
    for (const bubble of bubbles) {
      checksum ^= circleChecksum(bubble) ^ -72674834 ^ ((97 * bubble.phase + 9269) << 3)
        ^ ((39185 + 47 * bubble.distortion) << 13) ^ ((bubble.offset * 17 + 31) << 2)
        ^ ((30 + 19 * bubble.step) << 22) ^ ((27 * bubble.amplitude + 21554) << 10);
    }
    for (let type = 3; type < 29; type++) {
      const counter = DROP_PERIODS[type] > 0 ? dropCounters[type] : 0;
      const swapped = ((counter & 15) << 4) | (counter >> 4);
      checksum ^= (swapped * 3 + 26386) << (type & 15);
    }
    checksum ^= (17 + 3 * buildTicks) << 3;
    return (checksum ^ drawRandom()) >>> 0;
  }

  function computerInput() {
    const lowest = activeBalls.reduce((best, ball) => !best || ball.y > best.y ? ball : best, null);
    if (!lowest) return 4;
    const offset = lowest.x + lowest.radius - paddle.x - paddle.width / 2;
    const direction = Math.abs(offset) < 2048 ? 0 : offset < 0 ? 1 : 2;
    return 4 | (paddle.reversed > 0 ? direction ^ 3 : direction);
  }

  return {advance, maskedChecksum, computerInput, position: () => cleared, complete: () => state === COMPLETE,
    tick: () => tick, takeCollected: () => collected.splice(0),
    schedulePower: (type, at) => pendingPowers.push({type, at})};
}

export function createBrickABracBoards(levels, seed, seats, period = 0) {
  const {seeds, order} = matchOrder(seed, seats, levels.length);
  return seeds.map((seatSeed, seat) => createBoard(seatSeed, seat, levels, order, period));
}
