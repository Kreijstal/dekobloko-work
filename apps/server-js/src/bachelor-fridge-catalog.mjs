import {ArchiveReader, openNamedArchive} from './named-archive.mjs';

// The network uses the client's food key order, while the cache tables
// are sorted by category. Map packet IDs to rows in both tables.
const foodRows = [35, 33, 49, 45, 12, 24, 9, 10, 7, 43, 31, 11, 48, 41, 44, 22, 4, 20, 13, 15, 14, 40, 29, 42, 26,
  46, 1, 37, 32, 17, 47, 38, 23, 27, 30, 3, 36, 34, 18, 2, 25, 39, 5, 21, 19, 16, 28, 0, 8, 6];

function table(bytes) {
  const input = new ArchiveReader(bytes);
  const rows = input.u16(), columns = input.u16();
  if (rows !== 51 || columns > 32) throw Error('Unsupported fridge table');
  const data = Array.from({length: rows}, () => Array.from({length: columns}, () => {
    if (input.u8() !== 0) throw Error('Invalid fridge table string');
    let size = 0, b;
    do {
      b = input.u8();
      size = size * 128 + (b & 127);
    } while (b >= 128);
    input.skip(size);
    return bytes.toString('utf8', input.offset - size, input.offset).trim().toLowerCase();
  }));
  input.end();
  return foodRows.map(row => data[row + 1]);
}

export function fridgeCatalog(directory) {
  const read = openNamedArchive(directory, 16)('', true);
  const types = table(read('creaturetable.csv')), foods = table(read('unlockertable.csv'));
  return types.map((row, id) => {
    const price = Number(row[9]);
    if (!Number.isSafeInteger(price) || price <= 0 || foods[id][1] !== row[2]) throw Error('Invalid fridge catalog');
    return {price, key: row[2], category: row[1], unlocks: foods[id].slice(2)};
  });
}
