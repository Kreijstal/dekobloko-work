import {readFileSync} from 'node:fs';
import path from 'node:path';
import js5 from './js5.js';

const MAP_FILES = [
  'sandbox.zdl', 'tutorial.zdl',
  'n2/ma_1.zdl', 'n2/wh_1.zdl', 'n2/pp_1.zdl', 'n2/pr_1.zdl',
  'n4/ma_1.zdl', 'n4/wh_1.zdl', 'n4/pp_1.zdl', 'n4/pr_1.zdl',
  'badgirls_2.zdl', 'carpark_4.zdl', 'cineplex_2.zdl', 'claustrophobia_2.zdl', 'core_2.zdl',
  'hotel_4.zdl', 'megamall_4.zdl', 'prisonbreak_4.zdl', 'anyonesconference.zdl', 'impound.zdl',
  'mini_mart.zdl', 'birdmaster1.zdl', 'sken58_2.zdl', 'precinct42.zdl', 'sustained_alpha.zdl', 'media_2.zdl',
];

export const ZOMBIE_TILE_SIZE = 24;
const BLOCKED = 0x82000000;

function hashName(name) {
  let hash = 0;
  for (const char of name) hash = (Math.imul(31, hash) + char.charCodeAt(0)) | 0;
  return hash;
}

function unpackMaps(assetDirectory) {
  const load = name => Buffer.from(js5._decompress(readFileSync(path.join(assetDirectory, name))));
  const index = load('255-8.bin');
  // Archive 8 is a named protocol-6 archive with one unnamed group.
  if (index[0] !== 6 || index[5] !== 1 || index.readUInt16BE(6) !== 1 ||
      index.readUInt16BE(8) !== 0 || index.readUInt32BE(10) !== 0) throw new Error('Invalid Zombie Dawn map index');
  const count = index.readUInt16BE(22);
  if (count < MAP_FILES.length || index.length !== 24 + count * 6) throw new Error('Invalid Zombie Dawn file table');
  const names = new Map(Array.from({length: count}, (_, i) => [index.readInt32BE(24 + count * 2 + i * 4), i]));
  const files = Array.from({length: count}, () => []);
  const group = load('8-0.bin');
  const stripes = group.at(-1), payloadEnd = group.length - 1 - stripes * count * 4;
  if (!stripes || payloadEnd < 0) throw new Error('Invalid Zombie Dawn archive stripes');
  let offset = 0, table = payloadEnd;
  for (let stripe = 0; stripe < stripes; stripe++) {
    let length = 0;
    for (const parts of files) {
      length += group.readInt32BE(table);
      table += 4;
      if (length < 0 || offset + length > payloadEnd) throw new Error('Invalid Zombie Dawn archive file length');
      parts.push(group.subarray(offset, offset + length));
      offset += length;
    }
  }
  if (offset !== payloadEnd) throw new Error('Unexpected Zombie Dawn archive data');
  return MAP_FILES.map(name => {
    const parts = files[names.get(hashName(name))];
    if (!parts) throw new Error('Missing Zombie Dawn map ' + name);
    return Buffer.concat(parts);
  });
}

function decodeMap(bytes, id) {
  let offset = 0;
  const i32 = () => { const result = bytes.readInt32BE(offset); offset += 4; return result; };
  if (i32() !== 6) throw new Error('Unsupported Zombie Dawn map version');
  const theme = i32(), seats = i32();
  offset += 11 * 4; // View scale, four camera positions and fallback camera coordinates.
  const columns = i32(), rows = i32();
  const tileCount = columns * rows;
  if (theme < 0 || theme > 4 || ![1, 2, 4].includes(seats) || columns < 1 || rows < 1 ||
      tileCount > (bytes.length - offset - 4) / 4) throw new Error('Invalid Zombie Dawn map dimensions');
  const openTiles = new Uint8Array(tileCount), immutableTiles = new Uint8Array(tileCount);
  for (let tile = 0; tile < tileCount; tile++) {
    const flags = i32();
    openTiles[tile] = Number(!(flags & BLOCKED));
    immutableTiles[tile] = flags >>> 31;
  }
  const count = i32();
  if (count < 0 || offset + count * 16 !== bytes.length) throw new Error('Invalid Zombie Dawn actor table');
  const actors = Array.from({length: count}, () => {
    const type = i32(), flags = i32(), x = i32(), y = i32();
    return {type, flags, x, y, team: flags >>> 30};
  });
  return {id, theme, seats, columns, rows, openTiles, immutableTiles, actors};
}

export function loadZombieDawnMaps(assetDirectory) {
  return unpackMaps(assetDirectory).map(decodeMap).filter(map => map.seats > 1);
}
