import {statSync} from 'node:fs';
import path from 'node:path';
import {ArchiveReader, openNamedArchive} from './named-archive.mjs';

const ARCHIVE = 11;

class LevelReader extends ArchiveReader {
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
  const readGroup = openNamedArchive(directory, ARCHIVE);
  const files = readGroup('');
  return ['multiplayer', 'hotseat'].flatMap(name => readPack(readGroup(name).get(0), files));
}
