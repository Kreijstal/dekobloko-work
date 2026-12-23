import {crc32, gzipSync} from 'node:zlib';
import packets from './packets.js';

const {PacketBuilder} = packets;

// SetPointDefenceLaserProjectileDamage.receiveGameSession reads a GZIP
// stream split into chunks with total length, offset and payload length.
export function gameChunks({mode, seed, names}, seat, snapshot) {
  const opening = new PacketBuilder().u8(mode).u32(seed).u8(0).u8(names.length);
  for (const name of names) opening.u8(1).u8(0).cstring(name);
  opening.u8(seat).u8(snapshot ? 1 : 0);
  if (snapshot) opening.raw(snapshot).u32(crc32(snapshot));
  const compressed = gzipSync(opening.finish());
  const chunks = [];
  for (let offset = 0; offset < compressed.length; offset += 2000) {
    const bytes = compressed.subarray(offset, offset + 2000);
    chunks.push(new PacketBuilder().u32(compressed.length).u32(offset).u16(bytes.length).raw(bytes).finish());
  }
  return chunks;
}

export function serverTick({tick, checksum}, catchUp = false) {
  return new PacketBuilder().u32(tick).u32(checksum).u8(catchUp ? 128 : 0).finish();
}

export function pingTimes(offset, ping, players) {
  const packet = new PacketBuilder().u32(offset).u32(ping).u8(players.length);
  players.forEach((value, i) => packet.u32(i).u32(value));
  return packet.finish();
}

class Bits {
  pos = 0;
  constructor(bytes = Buffer.alloc(255)) {
    this.bytes = bytes;
  }
  read(width) {
    if (this.pos + width > this.bytes.length * 8) throw new RangeError('Short Carousel event');
    let value = 0;
    for (let i = 0; i < width; i++, this.pos++) {
      value = (value << 1) | ((this.bytes[this.pos >> 3] >> (7 - (this.pos & 7))) & 1);
    }
    return value;
  }
  put(value, width) {
    for (let i = width - 1; i >= 0; i--, this.pos++) {
      this.bytes[this.pos >> 3] |= ((value >>> i) & 1) << (7 - (this.pos & 7));
    }
  }
  finish() {
    return this.bytes.subarray(0, Math.ceil(this.pos / 8));
  }
}

// ShipComponent.hardpoints.length by component type in the pinned gamepack.
const sockets = [
  5, 4, 4, 16, 18, 19, 12, 17, 12, 27, 10, 26, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0,
  0, 3, 2, 4, 7, 5, 7, 0, 0, 0, 6, 6, 7, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

// A blueprint stores a packed preorder walk. Child indices increase within
// each parent and -1 closes a list unless its last socket was filled.
function validBlueprint(bits) {
  const count = bits.read(8);
  if (!count) return false;
  const width = bits.read(6), base = bits.read(32);
  if (width > 6 || base < -1 || base >= sockets.length || 46 + count * width > 192 * 8) return false;
  const words = Array.from({length: count}, () => base + bits.read(width));
  let index = 0;
  function component() {
    const type = words[index++];
    if (!(type >= 0 && type < sockets.length)) return false;
    let last = -1;
    while (last + 1 < sockets[type] && index < count) {
      const slot = words[index++];
      if (slot === -1) break;
      if (slot <= last || slot >= sockets[type] || !component()) return false;
      last = slot;
    }
    return true;
  }
  return component() && index === count;
}

function readOrder(bits) {
  const order = bits.read(32);
  if (order < 0 || order >= 13 || bits.read(1)) return false; // No console settings changes.
  if (bits.read(1)) {
    const spawn = bits.read(32);
    if (spawn < 0 || spawn >= 9) return false;
  }
  if (bits.read(1)) {
    const option = bits.read(32);
    if (option < 0 || option >= 31) return false;
    bits.read(1); // Withdraw vote.
  }
  return !bits.read(1) || validBlueprint(bits);
}

// The client omits the four-bit seat on outbound actions. The server inserts
// the seat from room membership and is the sole source of leave events.
export function readAction(payload, seat) {
  try {
    const bits = new Bits(payload);
    const tick = bits.read(24);
    if (bits.read(1)) {
      if (bits.read(3) !== 1 || bits.read(32) !== seat || bits.read(1)) return null;
      if (bits.read(16) || bits.read(32) || bits.read(32) || bits.read(1) || payload.length !== 18) return null;
      return {tick, ready: true};
    }
    bits.read(16); // Triggers.
    bits.read(32); // Cursor X.
    bits.read(32); // Cursor Y.
    if (bits.read(1) && !readOrder(bits)) return null;
    if (Math.ceil(bits.pos / 8) !== payload.length || bits.pos + 8 > 255 * 8) return null;
    const end = bits.pos;
    const encode = cancel => {
      const out = new Bits();
      out.put(tick, 24);
      if (cancel) out.put(0b10001, 5);
      else out.put(0, 1);
      out.put(seat, 4);
      bits.pos = 25;
      while (bits.pos < end) out.put(bits.read(1), 1);
      return out.finish();
    };
    return {tick, packet: encode(false), cancel: () => encode(true)};
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function leaveAction(tick, seat) {
  const bits = new Bits();
  bits.put(tick, 24);
  bits.put(0b101, 3); // System event, no join, leave.
  bits.put(seat, 32);
  bits.put(0, 2); // No ready or cancellation.
  bits.put(seat, 4);
  bits.put(0, 81); // Empty PlayerAction.
  return bits.finish();
}
