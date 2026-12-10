import packets from './packets.js';
import {encodePoolTable} from './pool-rack.mjs';

const {PacketBuilder} = packets;
const REFLECTED_CRC64_POLYNOMIAL = BigInt.asUintN(64, -3932672073523589310n);
const CRC64_TABLE = Array.from({length: 256}, (_, byte) => {
  let value = BigInt(byte);
  for (let bit = 0; bit < 8; bit++) {
    value = (value >> 1n) ^ ((value & 1n) ? REFLECTED_CRC64_POLYNOMIAL : 0n);
  }
  return value;
});

export function poolShotChecksum(table, guide) {
  // The guide uses twelve prediction frames. Both frame counts are hashed.
  const frames = guide ? 12 : 0;
  const checksumInput = new PacketBuilder().u32(frames).raw(encodePoolTable(table)).u32(frames).finish();
  let checksum = 0xffffffffffffffffn;
  for (const byte of checksumInput) checksum = (checksum >> 8n) ^ CRC64_TABLE[Number(checksum & 255n) ^ byte];
  return checksum ^ 0xffffffffffffffffn;
}

export const POOL_OPTION_COUNTS = Object.freeze([6, 3, 6, 2]);

export function buildPoolOpening({names, options, seat, turn, seed, rated = false,
  table, shot = 0, ballInHand = 1, group = -1, lives, eightBallState = 255,
  snookered = false, skipIntro = seat === -1}) {
  if (options.length !== POOL_OPTION_COUNTS.length ||
      Array.from(options).some((value, index) => !Number.isInteger(value) || value < 0 ||
        value >= POOL_OPTION_COUNTS[index]) ||
      names.length < 2 || names.length > 8 || !Number.isInteger(turn) || turn < 0 || turn >= names.length ||
      (seat !== -1 && (!Number.isInteger(seat) || seat < 0 || seat >= names.length)) ||
      !Number.isInteger(seed) || seed < (table ? -1 : 0) || seed > 32767) throw new RangeError('Invalid Pool opening');

  const [clock, game, themeOption, guide] = options;
  const theme = themeOption === 5 ? Math.max(0, seed) % 5 : themeOption;
  // The stock client reads each setting MSB-first and resumes at a byte boundary.
  // The rated flag makes the client offer an unrated rematch.
  const header = ((seat === -1 ? 15 : seat) << 20) | (clock << 17) | (game << 15) |
    (theme << 12) | (theme << 9) | (guide << 8) | (Number(rated) << 7) | (skipIntro ? 64 : 0);
  const packet = new PacketBuilder().u24(header).u8(names.length);
  for (const name of names) packet.jagex_string(name);

  // The snapshot includes one pending shot. -1 cue coordinates ask the
  // client to derive the opening placement from its break seed.
  const cue = table?.balls[0];
  packet.u32(1).u32(shot).u16(seed).u8(turn).u8((snookered ? 64 : 0) | (ballInHand << 4) | (group & 15))
    .u32(cue?.x ?? -1).u32(cue?.y ?? -1);
  if (game === 0) packet.u8(eightBallState);
  if (game === 2) {
    const remaining = lives ?? names.map(() => 3);
    for (let index = 0; index < names.length; index += 2) {
      packet.u8((remaining[index] << 4) | (remaining[index + 1] ?? 0));
    }
  }
  return table ? packet.u8(1).raw(encodePoolTable(table)).finish() : packet.u8(0).u16(seed).finish();
}
