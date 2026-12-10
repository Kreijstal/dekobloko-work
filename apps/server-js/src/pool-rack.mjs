import crypto from './crypto.js';
import packets from './packets.js';
import {FIXED_ONE, normalizePoolOrientation, poolCosine, sortPoolKeys} from './pool-fixed.mjs';

const {IsaacCipher} = crypto;
const {PacketBuilder} = packets;
const BALL_RADIUS = 8 * FIXED_ONE;
const RACK_ORDER = [0, 1, 3, 9, 10, 8, 7, 5, 15, 2, 12, 14, 4, 13, 11, 6];
const RACK_ROW_X = Math.trunc(33 * 16 * poolCosine(170) / 32);
const RACK_BALL_Y = 1081344;

function nineBallOrder(seed) {
  const random = new IsaacCipher([seed + 1024]);
  const entries = Array.from({length: 7}, (_, index) => ({ball: index + 2, key: random.next() & 2047}));
  sortPoolKeys(entries);
  const [a, b, c, d, e, f, g] = entries.map(({ball}) => ball);
  return [0, 1, a, b, c, 9, d, -1, e, f, -1, -1, -1, g];
}

export function createPoolRack(game, seed) {
  if (![0, 1, 2].includes(game) || !Number.isInteger(seed) || seed < 0 || seed > 32767) {
    throw new RangeError('Invalid Pool game or break seed');
  }
  const balls = new Array(game === 1 ? 10 : 16);
  const order = game === 1 ? nineBallOrder(seed) : RACK_ORDER;
  const random = new IsaacCipher([seed]);
  let row = 0;
  for (let position = 1, column = 0; position < order.length; position++) {
    const index = order[position];
    if (index >= 0) {
      // These multiplications wrap as signed Java ints before both divisions.
      const jitterX = Math.trunc(Math.trunc(Math.imul(BALL_RADIUS, random.next() & 65535) / FIXED_ONE) / 96);
      const jitterY = Math.trunc(Math.trunc(Math.imul(BALL_RADIUS, random.next() & 65535) / FIXED_ONE) / 96);
      const [x, y, z, w] = normalizePoolOrientation(Array.from({length: 4}, () => random.next() & 65535));
      balls[index] = {
        x: 9437184 - row * RACK_ROW_X + jitterX,
        y: 9437184 - row * (RACK_BALL_Y / 2) + column * RACK_BALL_Y + jitterY,
        z: -BALL_RADIUS, orientation: [w, x, y, z], inPlay: true,
      };
    }
    if (column === row) {
      row++;
      column = 0;
    } else {
      column++;
    }
  }
  balls[0] = {
    x: 28311552 + (random.next() & (BALL_RADIUS - 1)),
    y: 9437184 - BALL_RADIUS / 2 + (random.next() & (BALL_RADIUS - 1)),
    z: -BALL_RADIUS, orientation: [FIXED_ONE, 0, 0, 0], inPlay: true,
  };
  return {balls, pockets: Array.from({length: 6}, () => [])};
}

// Full snapshots and the end-of-shot checksum use the same table encoding.
export function encodePoolTable({balls, pockets}) {
  const packet = new PacketBuilder().u8(balls.length);
  for (const ball of balls) {
    packet.u8(Number(ball.inPlay));
    if (!ball.inPlay) continue;
    for (const coordinate of ball.orientation) packet.u24(coordinate);
    packet.u32(ball.x).u32(ball.y);
  }
  for (const pocket of pockets) packet.u8(pocket.length).raw(pocket);
  return packet.finish();
}
