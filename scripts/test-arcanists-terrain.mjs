import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {patchRaster} from '../apps/launcher/browser-loader/game-source-patches.mjs';
import {installSpriteRows} from '../apps/launcher/browser-loader/sprite-rows.mjs';

const jvm = {jre: {}};
installSpriteRows(jvm);
const terrainMethods = jvm.jre.BrowserSpriteRows.methods;
const themeRows = terrainMethods['theme([B[B[BIIIII)I'];
const maskRows = terrainMethods['mask([B[B[I[BIII)I'];
const stamp = terrainMethods['stamp([B[BIIIIII)Z'];
const stampRgb = terrainMethods['stampRgb([B[I[BIIIIIIZ)Z'];
const root = new URL('../../funorb-decompiled/games/arcanistsmulti/', import.meta.url);
const read = file => fs.readFileSync(new URL(file + '.java', root), 'utf8');
const patch = file => patchRaster(read(file), 'games/arcanistsmulti/' + file + '.java');
function method(source, name) {
  const start = source.indexOf(' ' + name + '(');
  assert.ok(start >= 0);
  return source.slice(source.lastIndexOf('\n', start), source.indexOf('\n    }', start) + 6);
}

test('invalid inputs and overlapping grids leave all bytes for Java', () => {
  const a = new Int8Array(512).fill(11), b = new Int8Array(2048), tile = new Int8Array(19328);
  const palette = new Int32Array(256);
  for (const [grid, pixels] of [[a, tile], [b, tile], [a.slice(), tile.subarray(0, 17000)]]) {
    assert.equal(themeRows(null, null, [a, grid, pixels, 32, 16, 2, 0, 0]), 0);
  }
  for (const [colours, buckets] of [[palette.subarray(1), a.slice()], [palette, a], [palette, null]]) {
    assert.equal(maskRows(null, null, [a, b, colours, buckets, 32, 16, 0]), 0);
  }
  assert.equal(stamp(null, null, [a, a, 0, 0, 32, 16, 0, 0]), false);
  assert.equal(stampRgb(null, null, [a, palette, b, 0, 0, 16, 16, 0, 0, true]), false);
  assert.ok(a.every(x => x === 11));
});

test('all terrain themes and half-resolution masks match the client byte for byte', t => {
  if (!fs.existsSync(root)) return t.skip('requires sibling funorb-decompiled sources');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcanists-terrain-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const battle = read('Battle');
  const patched = patch('Battle');
  assert.equal(patched.match(/BrowserSpriteRows.theme\(/g)?.length, 3);
  assert.equal(patched.match(/BrowserSpriteRows.mask\(/g)?.length, 1);
  assert.equal(patched.match(/BrowserSpriteRows.stamp(?:Rgb)?\(/g)?.length, 2);
  assert.ok(patched === patchRaster(patched, 'games/arcanistsmulti/Battle.java'));
  // Use the actual Java routines and colour lookup as the reference. Include
  // nonzero destinations, palette ties, holes, edges, and partial batches.
  fs.writeFileSync(path.join(dir, 'Battle.java'), `
import java.io.*;
import java.util.Random;
class IndexedSprite {
    int field_h = 258, field_c = 134, field_j, field_f;
    byte[] field_m = new byte[field_h * field_c];
    int[] field_l = new int[256];
}
class ArcanistsMulti { static boolean field_G; }
class MatchingFieldValidator { static IndexedSprite field_y = new IndexedSprite(); }
class DropdownList { static IndexedSprite[] field_I = new IndexedSprite[9]; }
class MusicPatchPcmStream { static ColourBucketTable[] field_p = new ColourBucketTable[9]; }
class NameValidator { static int bitAnd(int a, int b) { return a & b; } }
class BitAndSpriteHelpers { static int bitOr(int a, int b) { return a | b; } }
class CommonUiHelpers {
    static RuntimeException wrapException(Throwable e, String msg) { return new RuntimeException(msg, e); }
}
class DisplayNameForm { ${method(read('DisplayNameForm'), 'carveMask')} }
class IntrusiveDeque {
    static void isValidDisplayNameText(CharSequence text, int guard) { throw new AssertionError(); }
    ${method(read('IntrusiveDeque'), 'blitMaskedBytes')}
}
class ColourBucketTable {
    int[][] field_d = new int[512][4];
    ${method(read('ColourBucketTable'), 'lookupColour')}
    ${method(patch('ColourBucketTable'), 'browserColourBuckets')}
}
class Battle {
    int arenaTheme, arenaWidth = 258, arenaHeight = 134, field_hb = 129, field_Hb = 67;
    IndexedSprite terrainSprite = new IndexedSprite();
    int[] field_K;
    ${method(battle, 'drawThemeBackground')}
    ${method(battle, 'copyMaskRegion')}
    public static void main(String[] args) throws IOException {
        Random rng = new Random(89);
        DataOutputStream out = new DataOutputStream(System.out);
        for (int n = 0; n < 9; n++) {
            Battle b = new Battle();
            b.arenaTheme = n;
            IndexedSprite tile = DropdownList.field_I[n] = new IndexedSprite();
            tile.field_m = new byte[19328];
            rng.nextBytes(tile.field_m);
            for (int i = 0; i < tile.field_m.length; i += 5) tile.field_m[i] = 0;
            IndexedSprite src = b.terrainSprite;
            byte[] edges = MatchingFieldValidator.field_y.field_m;
            for (int i = 0; i < edges.length; i++) {
                edges[i] = (byte)(rng.nextInt(3) > 0 ? -5 : 0);
                src.field_m[i] = rng.nextInt(8) == 1 ? (byte)79 : edges[i];
            }
            IndexedSprite dst = new IndexedSprite();
            dst.field_l = src.field_l;
            dst.field_m = new byte[b.field_hb * b.field_Hb];
            rng.nextBytes(dst.field_m);
            for (int i = 0; i < 256; i++) {
                if (i % 7 != 0) src.field_l[i] = rng.nextInt(16777216);
                out.writeInt(src.field_l[i]);
            }
            ColourBucketTable table = MusicPatchPcmStream.field_p[n] = new ColourBucketTable();
            for (int[] bucket : table.field_d) for (int i = 0; i < bucket.length; i++) bucket[i] = rng.nextInt();
            out.write(table.browserColourBuckets());
            out.write(tile.field_m);
            out.write(edges);
            out.write(src.field_m);
            out.write(dst.field_m);
            b.drawThemeBackground((byte)5);
            b.copyMaskRegion(0, dst, src, 0, -126);
            out.write(src.field_m);
            out.write(dst.field_m);
            byte[] mapped = new byte[src.field_m.length];
            for (int i = 0; i < mapped.length; i++) {
                mapped[i] = (byte)table.lookupColour(src.field_l[src.field_m[i] & 255], 510);
            }
            for (int mode = 0; mode < 3; mode++) {
                byte[] stamped = dst.field_m.clone();
                IntrusiveDeque.blitMaskedBytes(mode == 0 ? src.field_m : mapped, 113, 8, 115,
                    5, 145, 63, stamped, 16, mode != 1);
                out.write(stamped);
            }
        }
        out.flush();
    }
}`);
  execFileSync('javac', ['Battle.java'], {cwd: dir});
  const data = execFileSync('java', ['-cp', '.', 'Battle'], {cwd: dir, maxBuffer: 2 * 1024 * 1024});
  let at = 0;
  function take(n) {
    const bytes = new Int8Array(data.buffer, data.byteOffset + at, n);
    at += n;
    return bytes;
  }
  const w = 258, h = 134;
  for (let theme = 0; theme < 9; theme++) {
    const palette = Int32Array.from({length: 256}, (_, i) => data.readInt32BE(at + i * 4));
    at += palette.byteLength;
    const buckets = take(512), tile = take(19328), grid = take(w * h), src = take(w * h), dst = take(w * h / 4);
    for (let pass = theme === 6 ? 2 : 0; pass <= 2; pass++) {
      for (let row = 0; row < h; row += 32) {
        const offset = theme === 0 || theme === 5 ? 4 : 2;
        assert.equal(themeRows(null, null, [src, grid, tile, w, h, offset, pass, row]), Math.min(h - row, 32));
      }
    }
    assert.deepEqual(src, take(src.length), 'terrain ' + theme);
    for (let row = 0; row < h / 2; row += 32) {
      assert.equal(maskRows(null, null, [dst, src, palette, buckets, w / 2, h / 2, row]), Math.min(h / 2 - row, 32));
    }
    assert.deepEqual(dst, take(dst.length), 'mask ' + theme);
    const colours = Int32Array.from(src, i => palette[i & 255]);
    for (let mode = 0; mode < 3; mode++) {
      const stamped = dst.slice(), rect = [8, 5, 113, 63, 145, 16];
      const done = mode === 0 ? stamp(null, null, [stamped, src, ...rect])
        : stampRgb(null, null, [stamped, colours, buckets, ...rect, mode !== 1]);
      assert.equal(done, true);
      assert.deepEqual(stamped, take(dst.length), 'stamp ' + mode + ' on theme ' + theme);
    }
  }
  assert.equal(at, data.length);
});
