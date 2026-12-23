import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {patchRaster} from '../apps/launcher/browser-loader/game-source-patches.mjs';
import {installSpriteRows} from '../apps/launcher/browser-loader/sprite-rows.mjs';

const rgb = 'rgb([I[IIIIIII)Z';
const indexed = 'indexed([I[B[IIIIIII)Z';
function fixture() {
  const memory = new WebAssembly.Memory({initial: 10});
  const jvm = {closedRuntime: {heap: {memory}}, jre: {}};
  installSpriteRows(jvm);
  const methods = jvm.jre.BrowserSpriteRows.methods;
  const dst = new Int32Array(memory.buffer, 128, 65536);
  const src = new Int32Array(memory.buffer, 300000, 65536);
  const indices = new Int8Array(memory.buffer, 570000, 65536);
  const palette = new Int32Array(memory.buffer, 640000, 256);
  return {methods, dst, src, indices, palette};
}

test('SIMD sprite rows match scalar pixels, including transparent blocks and clipped tails', () => {
  const {methods, dst, src, indices, palette} = fixture();
  for (let i = 0; i < 256; i++) palette[i] = Math.imul(i + 1, 0x13572468);
  palette[127] = 0;
  let seed = 43;
  for (let i = 0; i < src.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    indices[i] = (i & 64) || i % 7 === 0 ? 0 : seed >>> 24;
    src[i] = indices[i] === 0 ? 0 : seed;
    dst[i] = ~seed;
  }
  for (const kind of [rgb, indexed]) {
    const expected = dst.slice();
    for (let from = 0; from < 16; from++) {
      const to = 21 - from, dstSkip = 9, srcSkip = 13, w = 113 + from, h = 47;
      let a = from, b = to;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++, a++, b++) {
          if (kind === rgb && src[a]) expected[b] = src[a];
          if (kind === indexed && indices[a]) expected[b] = palette[indices[a] & 255];
        }
        a += srcSkip;
        b += dstSkip;
      }
      const args = kind === rgb ? [dst, src] : [dst, indices, palette];
      assert.equal(methods[kind](null, null, [...args, from, to, w, h, dstSkip, srcSkip]), true);
      assert.deepEqual(dst, expected);
    }
  }
});

test('unsupported buffers and invalid rectangles fall back before the first write', () => {
  const {methods, dst, src, indices, palette} = fixture();
  dst.fill(17);
  for (const args of [
    [dst, src, 0, 0, 0, 1, 0, 0],
    [dst, src, 0, -1, 64, 32, 0, 0],
    [dst, src, 0, 0, 64, 32, 0, -1],
    [dst, src, 0, 0, 64, 32, 4096, 0],
    [dst, src, 64000, 0, 64, 32, 0, 0],
    [dst, dst.subarray(4), 0, 0, 64, 32, 0, 0],
    [dst, new Int32Array(5000), 0, 0, 64, 32, 0, 0],
    [dst, null, 0, 0, 64, 32, 0, 0],
  ]) assert.equal(methods[rgb](null, null, args), false);
  for (const table of [null, palette.subarray(1), dst, new Int32Array(256)]) {
    assert.equal(methods[indexed](null, null, [dst, indices, table, 0, 0, 64, 32, 0, 0]), false);
  }
  const jvm = {jre: {}};
  installSpriteRows(jvm);
  assert.equal(jvm.jre.BrowserSpriteRows.methods[rgb](null, null, [dst, src, 0, 0, 64, 32, 0, 0]), false);
  assert.ok(dst.every(x => x === 17));
});

test('2x sky matches a cleared scaled sprite at odd, even and edge camera positions', () => {
  const memory = new WebAssembly.Memory({initial: 48});
  const jvm = {closedRuntime: {heap: {memory}}, jre: {}};
  installSpriteRows(jvm);
  const sky = jvm.jre.BrowserSpriteRows.methods['sky([I[IIIII)Z'];
  const src = new Int32Array(memory.buffer, 128, 640 * 480);
  const dst = new Int32Array(memory.buffer, 1500000, 640 * 480 + 1);
  for (let i = 0; i < src.length; i++) src[i] = i % 23 ? i : 0;
  for (const [x, y, w, h] of [[0, 0, 640, 480], [639, 479, 641, 479], [191, 131, 640, 480],
    [1279, 959, 1, 1], [1274, 957, 6, 3], [640, 480, 640, 480]]) {
    dst.fill(-1);
    const expected = dst.slice();
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      expected[j * w + i] = src[((y + j) >> 1) * 640 + ((x + i) >> 1)];
    }
    assert.equal(sky(null, null, [dst, src, x, y, w, h]), true);
    assert.deepEqual(dst, expected);
  }
  for (const crop of [[-1, 0, 1, 1], [0, 0, 640, 481], [1279, 0, 2, 1], [0, 960, 1, 1]]) {
    assert.equal(sky(null, null, [dst, src, ...crop]), false);
  }
});

test('the browser embeds the current sprite-rows.wat', t => {
  const wat = new URL('../tools/browser-raster/sprite-rows.wat', import.meta.url);
  const compiled = spawnSync('wat2wasm', [fileURLToPath(wat), '-o', '-']);
  if (compiled.error?.code === 'ENOENT') return t.skip('requires wat2wasm');
  assert.equal(compiled.status, 0, compiled.stderr?.toString());
  const module = fs.readFileSync(new URL('../apps/launcher/browser-loader/sprite-rows.mjs', import.meta.url), 'utf8');
  assert.ok(module.includes(compiled.stdout.toString('base64')));
});

test('both Arcanists copy methods retain their original Java fallback exactly once', t => {
  const root = new URL('../../funorb-decompiled/games/arcanistsmulti/', import.meta.url);
  if (!fs.existsSync(root)) return t.skip('requires sibling funorb-decompiled sources');
  for (const [file, kind] of [['Sprite.java', 'rgb'], ['IndexedSprite.java', 'indexed']]) {
    const source = fs.readFileSync(new URL(file, root), 'utf8');
    const path = 'games/arcanistsmulti/' + file;
    const patched = patchRaster(source, path);
    assert.ok(patched.includes('BrowserSpriteRows.' + kind + '('));
    assert.equal(patchRaster(patched, path), patched);
    assert.equal(patchRaster(source, 'games/other/' + file), source);
    assert.equal(patched.split('final class BrowserSpriteRows')[0]
      .replace(/\n        if \(param[56] >= 64 && param[67] >= 32 &&\s+BrowserSpriteRows\.[^;]+;/, '')
      .trimEnd(), source.trimEnd());
  }
});
