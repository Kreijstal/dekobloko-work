import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {installBrowserBzip2} from '../apps/launcher/browser-loader/browser-bzip2.mjs';

const fixtures = new URL('../apps/server-js/test/fixtures/bzip2.json', import.meta.url);
const {vectors} = JSON.parse(fs.readFileSync(fixtures, 'utf8'));
const jvm = {jre: {}};
installBrowserBzip2(jvm);
const unpack = jvm.jre.BrowserBzip2.methods['unpack([BI[BII)Z'];

test('JS5 headerless blocks decode at nonzero offsets without touching suffixes', () => {
  for (const v of vectors.filter(v => v.name !== 'multimember')) {
    const compressed = Buffer.from(v.compressed_hex, 'hex').subarray(4);
    const input = new Int8Array(compressed.length + 18).fill(42).subarray(7);
    input.set(compressed, 9);
    const dst = new Int8Array(v.plain_len + 2).fill(-1);
    assert.equal(unpack(null, null, [dst.subarray(1, -1), v.plain_len, input, compressed.length, 9]), true, v.name);
    assert.equal(createHash('sha256').update(dst.subarray(1, -1)).digest('hex'), v.plain_sha256);
    assert.equal(dst[0], -1);
    assert.equal(dst.at(-1), -1);
  }
});

test('bad CRC, truncation and output overflow leave the Java destination untouched', () => {
  const v = vectors.find(v => v.name === 'repetitive');
  const src = new Int8Array(Buffer.from(v.compressed_hex, 'hex').subarray(4));
  const dst = new Int8Array(v.plain_len).fill(74);
  const small = dst.subarray(1);
  for (const args of [[dst, dst.length, src, src.length - 1, 0], [small, small.length, src, src.length, 0],
    [dst, dst.length, src, src.length, 1]]) assert.equal(unpack(null, null, args), false);
  src[6] ^= 1;
  assert.equal(unpack(null, null, [dst, dst.length, src, src.length, 0]), false);
  assert.ok(dst.every(x => x === 74));
});
