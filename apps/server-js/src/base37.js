// Account names used by the club and dungeon profile formats.
const alphabet = '_abcdefghijklmnopqrstuvwxyz0123456789';

function encode_base37(name) {
  let encoded = 0n;
  for (const char of name.toLowerCase().slice(0, 12)) {
    encoded = encoded * 37n + BigInt(Math.max(0, alphabet.indexOf(char)));
  }
  while (encoded && encoded % 37n === 0n) encoded /= 37n;
  return encoded;
}

module.exports = {encode_base37};
