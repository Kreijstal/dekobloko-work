// The dungeon code needs bounded integers for layouts and encounter rolls.
export function randomInt(min, max) {
  if (max === undefined) [min, max] = [0, min];
  const range = max - min;
  if (!Number.isSafeInteger(range) || range < 1 || range > 2 ** 32) throw RangeError('Invalid random range');
  const limit = 2 ** 32 - (2 ** 32 % range);
  const word = new Uint32Array(1);
  do { crypto.getRandomValues(word); } while (word[0] >= limit);
  return min + word[0] % range;
}
