import {readFileSync} from 'node:fs';
import path from 'node:path';
import js5 from './js5.js';

export class ArchiveReader {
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
    if (length < 0 || this.offset + length > this.bytes.length) throw new Error('Truncated JS5 archive data');
    this.offset += length;
  }

  ids(count) {
    let previous = 0;
    return Array.from({length: count}, () => previous += this.u16());
  }

  end() {
    if (this.offset !== this.bytes.length) throw new Error('Unexpected trailing JS5 data');
  }
}

function nameHash(name) {
  let hash = 0;
  for (const char of name) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
  return hash;
}

function readArchiveIndex(bytes) {
  const file = new ArchiveReader(bytes);
  if (file.u8() !== 6) throw new Error('Unsupported JS5 archive version');
  file.skip(4); // Archive revision.
  if (file.u8() !== 1) throw new Error('Expected named JS5 archive');
  const count = file.u16();
  const groups = file.ids(count);
  const names = groups.map(() => file.i32());
  file.skip(count * 8); // Group CRCs and versions.
  const counts = groups.map(() => file.u16());
  const ids = counts.map(size => file.ids(size));
  const hashes = ids.map(group => group.map(() => file.i32()));
  file.end();
  return new Map(groups.map((id, i) => [names[i], {id, files: ids[i], hashes: hashes[i]}]));
}

function splitGroup(bytes, ids) {
  if (ids.length === 1) return new Map([[ids[0], bytes]]);
  const parts = ids.map(() => []);
  const stripes = bytes.at(-1);
  let table = bytes.length - 1 - stripes * ids.length * 4;
  if (!stripes || table < 0) throw new Error('Invalid JS5 archive stripes');
  const payloadEnd = table;
  let offset = 0;
  for (let stripe = 0; stripe < stripes; stripe++) {
    let length = 0;
    for (const file of parts) {
      length += bytes.readInt32BE(table);
      table += 4;
      if (length < 0 || offset + length > payloadEnd) throw new Error('Invalid JS5 archive length');
      file.push(bytes.subarray(offset, offset + length));
      offset += length;
    }
  }
  if (offset !== payloadEnd) throw new Error('Invalid JS5 archive payload');
  return new Map(ids.map((id, i) => [id, Buffer.concat(parts[i])]));
}

// Named JS5 format 6 groups, keyed by file ID or by the client name hash.
export function openNamedArchive(directory, archive) {
  const read = key => js5._decompress(readFileSync(path.join(directory, key + '.bin')));
  const index = readArchiveIndex(read('255-' + archive));
  return (name, byName = false) => {
    const group = index.get(nameHash(name));
    if (!group?.files.length) throw new Error('Missing JS5 group ' + archive + '/' + name);
    const files = splitGroup(read(archive + '-' + group.id), group.files);
    if (!byName) return files;
    return name => {
      const file = files.get(group.files[group.hashes.indexOf(nameHash(name))]);
      if (!file) throw new Error('Missing JS5 file ' + name);
      return file;
    };
  };
}
