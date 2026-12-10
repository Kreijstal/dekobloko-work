import fs from 'node:fs';
import path from 'node:path';
import {generateKeyPairSync} from 'node:crypto';

const [file, ...extra] = process.argv.slice(2);
if (!file || extra.length) {
  console.error('Usage: node apps/server-js/src/create-login-key.mjs <new-key.json>');
  process.exitCode = 1;
} else {
  try {
    const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 512, publicExponent: 65537});
    const key = privateKey.export({format: 'jwk'});
    const asDecimal = part => BigInt('0x' + Buffer.from(part, 'base64url').toString('hex')).toString();
    const {n, d, e} = Object.fromEntries(['n', 'd', 'e'].map(name => [name, asDecimal(key[name])]));
    fs.mkdirSync(path.dirname(file), {recursive: true, mode: 0o700});
    fs.writeFileSync(file, JSON.stringify({n, d, e}) + '\n', {mode: 0o600, flag: 'wx', flush: true});
    console.log(`Created ${file}`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
