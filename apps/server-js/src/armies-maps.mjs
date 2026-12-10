import {readFileSync} from 'node:fs';
import path from 'node:path';
import js5 from './js5.js';

// MapRepository uses these file keys in this order, then filters by player
// capacity before using the seed as an index. The maps come from archive 19.
const MAP_KEYS = [
  [['green_small_2_king_of_my_castle', 'small_tom', 'islands', 'green_small_2_mf1'],
    ['green_medium_4_mf4', 'green_medium_4_mf3', 'green_medium_4_mf2', 'green_medium_4_mf1'],
    ['green_large_6_mf1', 'green_large_6_mf2', 'green_large_6_mf3', 'green_large_6_mf4']],
  [['desert_small_2_dead_sea', 'desert_small_2_oasis', 'desert_small_2_mf1', 'desert_small_2_mf2', 'desert_small_2_mf3'],
    ['desert_medium_4_mf4', 'desert_medium_4_mf3', 'desert_medium_4_mf2', 'desert_medium_4_mf1'],
    ['desert_large_6_mf1', 'desert_large_6_mf2', 'desert_large_6_mf3', 'desert_large_6_mf4']],
  [['winter_small_2_mountain_clearing', 'winter_small_2_river_valley', 'frozen_small_2_mf1',
    'frozen_small_2_mf2', 'frozen_small_2_mf3', 'frozen_small_2_mf4'],
    ['frozen_medium_4_mf4', 'frozen_medium_4_mf3', 'frozen_medium_4_mf2', 'frozen_medium_4_mf1'],
    ['frozen_large_6_mf1', 'frozen_large_6_mf2', 'frozen_large_6_mf3', 'frozen_large_6_mf4']],
  [['green_small_2_waterbirthisle', 'green_2_small_swampnsea', 'green_small_2_embryoisles', 'green_small_2_urborg'],
    ['green_2_medium_swamp_star', 'green_medium_4_sludge_grind', 'green_medium_4_fortress_isle', 'green_medium_4_staggered'],
    ['green_large_6_crux', 'green_large_6_thecrossing', 'green_6_large_swampcircle', 'green_6_large_chambers']],
];

function nameHash(name) {
  let hash = 0;
  for (const character of name) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) | 0;
  return hash;
}

function readMapFiles(directory) {
  const index = js5._decompress(readFileSync(path.join(directory, '255-19.bin')));
  const group = js5._decompress(readFileSync(path.join(directory, '19-0.bin')));
  if (index[0] !== 6 || index[5] !== 1 || index.readUInt16BE(6) !== 1 ||
      index.readUInt16BE(8) !== 0 || index.readInt32BE(10) !== 0) throw new Error('Unsupported map archive index');
  const count = index.readUInt16BE(22);
  if (!count || index.length !== 24 + 6 * count) throw new Error('Invalid map file table');
  const names = 24 + 2 * count;
  const chunks = group.at(-1);
  let table = group.length - 1 - 4 * count * chunks;
  if (!chunks || table < 0) throw new Error('Invalid map archive chunks');
  const tilesEnd = table;
  const parts = Array.from({length: count}, () => []);
  let offset = 0;
  for (let chunk = 0; chunk < chunks; chunk++) {
    let length = 0;
    for (const file of parts) {
      length += group.readInt32BE(table);
      table += 4;
      if (length < 0 || offset + length > tilesEnd) throw new Error('Invalid map archive chunk length');
      file.push(group.subarray(offset, offset + length));
      offset += length;
    }
  }
  if (offset !== tilesEnd) throw new Error('Invalid map archive size');
  return new Map(parts.map((part, i) => [index.readInt32BE(names + 4 * i), Buffer.concat(part)]));
}

class TaggedMapReader {
  constructor(bytes) {
    this.bytes = Buffer.from(bytes);
    this.bit = 64;
  }

  read(length) {
    if (this.bit + length > this.bytes.length * 8) throw new Error('Truncated tagged map');
    let value = 0;
    for (let remaining = length; remaining > 0; remaining--) {
      value = (value << 1) | ((this.bytes[this.bit >>> 3] >>> (7 - (this.bit & 7))) & 1);
      this.bit++;
    }
    return value;
  }

  integer() {
    const tier = this.read(2);
    const width = [4, 14, 20, 30][tier];
    const half = 1 << (width - 1);
    const value = (this.read(width) ^ half) - half;
    return value + (value < 0 ? -1 : 1) * [0, 8, 8200, 532488][tier];
  }

  field(end) {
    let name = '';
    const chars = this.read(2) + 1;
    for (let i = 0; i < chars; i++) name += String.fromCharCode(this.read(1) ? 16 + this.read(8) : this.read(4));
    const header = this.bit;
    const length = this.integer();
    const headerLength = this.bit - header;
    const next = this.bit + length;
    if (length < 0 || next > end) throw new Error('Invalid tagged field length');
    // A long field stores the first payload bits after the payload so the
    // length header can be filled in without shifting the rest of the record.
    if (length > headerLength) {
      this.bit = header + length;
      const prefix = this.read(headerLength);
      this.bit = header;
      for (let remaining = headerLength - 1; remaining >= 0; remaining--) {
        const index = this.bit >>> 3;
        const shift = 7 - (this.bit & 7);
        this.bytes[index] = (this.bytes[index] & ~(1 << shift)) | (((prefix >>> remaining) & 1) << shift);
        this.bit++;
      }
      this.bit = header;
    }
    return {name, next, end: this.bit + length, length};
  }

  record(end, visit) {
    if (end > this.bytes.length * 8) throw new Error('Truncated tagged record');
    while (this.bit < end) {
      const field = this.field(end);
      if (field.length) visit(field);
      if (this.bit > field.end) throw new Error('Invalid tagged record length');
      this.bit = field.next;
    }
  }
}

function parseTaggedMap(bytes) {
  const reader = new TaggedMapReader(bytes);
  const map = {tiles: [], units: []};
  reader.record(64 + bytes.readUInt32BE(4), field => {
    if (field.name === 'w') map.width = reader.integer();
    else if (field.name === 'h') map.height = reader.integer();
    else if (field.name === 'nump') map.capacity = reader.integer();
    else if (field.name === 'map') {
      const count = reader.integer();
      if (count < 1 || count > 10000) throw new Error('Invalid map tile count');
      for (let i = 0; i < count; i++) {
        const tileField = reader.field(field.end);
      const tile = {terrain: 0, owner: -1};
        reader.record(tileField.end, part => {
          if (part.name === 'type') tile.terrain = reader.integer();
        else if (part.name === 'own') {
          const owner = reader.integer();
          tile.owner = owner === 255 ? -1 : owner;
        }
          else if (part.name === 'mod') {
            let flags = 0;
            let owner = -1;
            reader.record(part.end, metaField => {
              if (metaField.name === 'mf') flags = reader.integer();
              else if (metaField.name === 'ownr') owner = reader.integer();
            });
            if (flags & 16) tile.explicitOwner = owner;
          } else if (part.name === 'unit') {
            const unit = {x: 0, y: 0, type: 0, owner: 0};
            reader.record(part.end, unitField => {
              const property = {x: 'x', y: 'y', c: 'type', o: 'owner'}[unitField.name];
              if (property) unit[property] = reader.integer();
            });
            map.units.push(unit);
          }
        });
        map.tiles.push(tile);
        reader.bit = tileField.next;
      }
    }
  });
  return map;
}

function parseLegacyMap(bytes, version) {
  let offset = version < 0 ? 0 : 4;
  const width = bytes.readUInt8(offset++);
  const height = bytes.readUInt8(offset++);
  if (version === 1) offset++;
  let capacity = version < 0 ? 0 : bytes.readUInt8(offset++);
  const tiles = Array.from({length: width * height}, () => {
    const terrain = bytes.readUInt8(offset++);
    return {terrain: terrain === 11 ? 0 : terrain, owner: -1};
  });
  const units = [];
  if (version < 0) {
    capacity = bytes.readUInt8(offset++);
    for (let owner = 0; owner < capacity; owner++) {
      units.push({x: bytes.readUInt8(offset++), y: bytes.readUInt8(offset++), type: 0, owner});
    }
  } else {
    const count = bytes.readUInt8(offset++);
    for (let i = 0; i < count; i++) {
      const kind = bytes.readUInt8(offset++);
      const x = bytes.readUInt8(offset++);
      const y = bytes.readUInt8(offset++);
      if (kind === 0) {
        units.push({x, y, type: bytes.readUInt8(offset++), owner: bytes.readUInt8(offset++)});
      } else if (kind === 1 && x < width && y < height) {
        const owner = bytes.readUInt8(offset++);
        if ([7, 8, 9, 14].includes(tiles[x + y * width].terrain) && owner !== 255) {
          tiles[x + y * width].owner = owner;
        }
      } else {
        throw new Error('Unknown legacy map record');
      }
    }
  }
  return {width, height, capacity, tiles, units};
}

function parseMap(bytes) {
  const version = bytes.toString('ascii', 0, 3) === 'AOG' ? bytes.readUInt8(3) : -1;
  if (version > 2) throw new Error('Unsupported map version');
  const map = version === 2 ? parseTaggedMap(bytes) : parseLegacyMap(bytes, version);
  if (!map.width || !map.height || map.tiles.length !== map.width * map.height ||
      map.units.some(({x, y}) => x < 0 || x >= map.width || y < 0 || y >= map.height)) {
    throw new Error('Invalid battlefield dimensions');
  }
  return map;
}

export function loadArmiesMaps(directory) {
  const files = readMapFiles(directory);
  return MAP_KEYS.map(sizes => sizes.map(keys => keys
    .map(key => files.get(nameHash(key + '.lev')))
    .filter(bytes => bytes?.length)
    .map(parseMap)));
}
