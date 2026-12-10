import {readFileSync, statSync} from 'node:fs';
import path from 'node:path';
import js5 from './js5.js';

const ARCHIVE = 11;

class LevelReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.offset = 0;
  }

  u8() { return this.bytes.readUInt8(this.offset++); }
  i8() { return this.bytes.readInt8(this.offset++); }
  u16() { const n = this.bytes.readUInt16BE(this.offset); this.offset += 2; return n; }
  i16() { const n = this.bytes.readInt16BE(this.offset); this.offset += 2; return n; }
  i32() { const n = this.bytes.readInt32BE(this.offset); this.offset += 4; return n; }

  skip(length) {
    if (length < 0 || this.offset + length > this.bytes.length) throw new Error('Truncated Brick-a-Brac level data');
    this.offset += length;
  }

  skipText() {
    if (this.u8() !== 0) throw new Error('Bad Brick-a-Brac text prefix');
    let length = 0;
    for (let i = 0; i < 5; i++) {
      const byte = this.u8();
      length = length * 128 + (byte & 127);
      if (byte < 128) {
        this.skip(length);
        return;
      }
    }
    throw new Error('Invalid Brick-a-Brac text length');
  }

  ids(count) {
    let previous = 0;
    return Array.from({length: count}, () => previous += this.u16());
  }

  end() {
    if (this.offset !== this.bytes.length) throw new Error('Unexpected trailing Brick-a-Brac data');
  }
}

function nameHash(name) {
  let hash = 0;
  for (const char of name) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
  return hash;
}

function readArchiveIndex(bytes) {
  const file = new LevelReader(bytes);
  if (file.u8() !== 6) throw new Error('Unsupported Brick-a-Brac archive version');
  file.skip(4); // Archive revision.
  if (file.u8() !== 1) throw new Error('Expected named Brick-a-Brac archive');
  const count = file.u16();
  const groups = file.ids(count);
  const names = groups.map(() => file.i32());
  file.skip(count * 8); // Group CRCs and versions.
  const counts = groups.map(() => file.u16());
  const ids = counts.map(size => file.ids(size));
  file.skip(counts.reduce((sum, size) => sum + size, 0) * 4); // File-name hashes.
  file.end();
  return new Map(groups.map((id, i) => [names[i], {id, files: ids[i]}]));
}

function splitGroup(bytes, ids) {
  if (ids.length === 1) return new Map([[ids[0], bytes]]);
  const parts = ids.map(() => []);
  const stripes = bytes.at(-1);
  let table = bytes.length - 1 - stripes * ids.length * 4;
  if (!stripes || table < 0) throw new Error('Invalid Brick-a-Brac archive stripes');
  const payloadEnd = table;
  let offset = 0;
  for (let stripe = 0; stripe < stripes; stripe++) {
    let length = 0;
    for (const file of parts) {
      length += bytes.readInt32BE(table);
      table += 4;
      if (length < 0 || offset + length > payloadEnd) throw new Error('Invalid Brick-a-Brac archive length');
      file.push(bytes.subarray(offset, offset + length));
      offset += length;
    }
  }
  if (offset !== payloadEnd) throw new Error('Invalid Brick-a-Brac archive payload');
  return new Map(ids.map((id, i) => [id, Buffer.concat(parts[i])]));
}

function readPack(bytes, files) {
  const metadata = new LevelReader(bytes);
  const count = metadata.u16();
  const levels = Array(count).fill(null);
  for (let i = 0; i < count; i++) {
    const levelIndex = metadata.u16();
    const file = files.get(metadata.i32());
    metadata.skip(5);
    metadata.skipText();
    if (levelIndex >= count || levels[levelIndex] || !file) throw new Error('Invalid Brick-a-Brac level reference');
    levels[levelIndex] = decodeLevel(file);
  }
  metadata.end();
  return levels;
}

function readBody(reader) {
  const header = reader.u8();
  let x;
  let y;
  if (header & 128) {
    const grid = reader.u8();
    x = (grid & 31) * 34 * 256;
    y = (((header & 7) << 3) | (grid >>> 5)) * 16 * 256;
  } else {
    x = ((header & 12) << 14) | reader.u16();
    y = ((header & 3) << 16) | reader.u16();
  }
  const vx = header & 64 ? reader.i16() : 0;
  const vy = header & 64 ? reader.i16() : 0;
  const state = header & 32 ? reader.u8() : 0;
  const type = header & 16 ? reader.u8() : 0;
  return {x, y, vx, vy, state, type};
}

function readBrick(reader) {
  const body = readBody(reader);
  const pending = reader.i8();
  const transition = pending > 0 ? reader.u8() : 0;
  const flags = reader.u8();
  const path = flags & 4 ? reader.u8() : 0;
  const elapsed = flags & 4 ? reader.u16() : 0;
  return {...body, pending, transition, flags, path, elapsed};
}

function decodeLevel(bytes) {
  const reader = new LevelReader(bytes);
  const version = reader.i32();
  if (version < 3 || version > 5) throw new Error('Unsupported Brick-a-Brac level version');
  const flags = reader.i32();
  const groups = Array.from({length: 3}, () => {
    const count = reader.i32();
    if (count < 0 || count > bytes.length / 4) throw new Error('Invalid Brick-a-Brac brick count');
    return Array.from({length: count}, () => readBrick(reader));
  });
  const count = reader.i32();
  if (count < 0 || count > bytes.length / 7) throw new Error('Invalid Brick-a-Brac path count');
  const paths = Array.from({length: count}, () => {
    const points = Array.from({length: reader.u8()}, () => ({...readBody(reader), duration: reader.u16()}));
    if (!points.length || points.some(point => !point.duration)) throw new Error('Invalid Brick-a-Brac waypoints');
    return {points, duration: points.reduce((sum, point) => sum + point.duration, 0)};
  });
  if (groups.some(group => group.some(brick => (brick.flags & 4) && !paths[brick.path]))) {
    throw new Error('Missing Brick-a-Brac motion path');
  }
  if (version === 5) reader.skipText();
  reader.end();
  return {groups, paths, width: flags & 1 ? 306 : 510};
}

export function loadBrickABracLevels(directory) {
  const indexFile = path.join(directory, `255-${ARCHIVE}.bin`);
  if (!statSync(indexFile, {throwIfNoEntry: false})) return null;
  const index = readArchiveIndex(js5._decompress(readFileSync(indexFile)));
  function readGroup(name) {
    const group = index.get(nameHash(name));
    if (!group || !group.files.length) throw new Error('Missing Brick-a-Brac group: ' + name);
    const bytes = js5._decompress(readFileSync(path.join(directory, `${ARCHIVE}-${group.id}.bin`)));
    return splitGroup(bytes, group.files);
  }
  const files = readGroup('');
  return ['multiplayer', 'hotseat'].flatMap(name => readPack(readGroup(name).get(0), files));
}
