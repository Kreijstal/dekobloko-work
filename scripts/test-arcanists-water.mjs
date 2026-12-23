import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {patchRaster} from '../apps/launcher/browser-loader/game-source-patches.mjs';

const file = 'games/arcanistsmulti/BattleScreen.java';
const root = new URL('../../funorb-decompiled/', import.meta.url);
const read = name => fs.readFileSync(new URL(name, root), 'utf8');

// Extract both actual wave passes, including the phase update and final clip
// reset. Use a smaller canvas so all animation phases fit in a quick test.
function waves(source, prefix) {
  const start = source.indexOf('private final void drawScene(');
  const scene = source.slice(source.indexOf('BattleAction.field_r = BattleAction.field_r + 1;', start),
    source.indexOf('if (ThreeButtonPanel.hasMembership(true)', start));
  const front = source.indexOf('private final void drawWater(');
  const water = source.slice(source.indexOf('int var6 = var5_int / 2 + this.field_V.arenaHeight - param0;', front),
    source.indexOf('} catch', front));
  return `
    void ${prefix}Scene(int param0, byte param1, int param2, int param3) {
      int var7Lifetime1 = 128;
      ${scene}
    }
    void ${prefix}Water(int param0, int param1, int param2, int param3) {
      int var5_int = 128;
      ${water}
    }`;
}

test('clipped water preserves the visible pixels, wave phase and clip at the viewport boundary', t => {
  if (!fs.existsSync(new URL(file, root))) return t.skip('requires sibling funorb-decompiled sources');
  const source = read(file);
  const patched = patchRaster(source, file);
  assert.equal(patched.match(/int browserWaveWidth =/g)?.length, 2);
  assert.equal(patchRaster(patched, file), patched);
  const raster = read('games/arcanistsmulti/SoftwareRasterizer.java');
  const methods = ['setClip', 'resetClip', 'clearScanlineMasks', 'fillVerticalGradient',
    'fillRectangle', 'drawVerticalLineAlpha', 'drawVerticalLine'];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcanists-water-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  fs.writeFileSync(path.join(dir, 'Water.java'), `
import java.util.Arrays;
class SoftwareRasterizer {
    static int field_e = 96, field_j = 128, field_i, field_h, field_k, field_c;
    static int[] field_l = new int[96 * 128], field_a, field_g;
    ${methods.map(n => raster.match(new RegExp('final static void ' + n + '\\([^]*?\\n    }'))[0]).join('\n')}
}
class EmailLoginCredentials { static int field_f = 96, field_j = 128; }
class BattleAction { static int field_r; }
class Battle { int arenaHeight; }
class Water {
    Battle field_V = new Battle();
    ${waves(source, 'old')}
    ${waves(patched, 'fast')}

    public static void main(String[] args) {
        Water test = new Water();
        int[] before = new int[96 * 128];
        for (int d : new int[]{-60,0,50,91,127,129,154,175,185,188,189,190,191,192,193,240,600}) {
          for (int phase = 0; phase < 128; phase++) for (int clip : new int[]{43,128}) {
            test.field_V.arenaHeight = d - 64;
            Arrays.fill(SoftwareRasterizer.field_l, 0x114422);
            SoftwareRasterizer.setClip(3, 6, 79, clip);
            BattleAction.field_r = phase;
            test.oldScene(317, (byte)-121, 2158624, 0);
            test.oldWater(0, 2158624, 12224, 317);
            System.arraycopy(SoftwareRasterizer.field_l, 0, before, 0, before.length);
            int next = BattleAction.field_r;
            Arrays.fill(SoftwareRasterizer.field_l, 0x114422);
            SoftwareRasterizer.setClip(3, 6, 79, clip);
            BattleAction.field_r = phase;
            test.fastScene(317, (byte)-121, 2158624, 0);
            test.fastWater(0, 2158624, 12224, 317);
            if (!Arrays.equals(before, SoftwareRasterizer.field_l) || BattleAction.field_r != next ||
                SoftwareRasterizer.field_k != 128 || SoftwareRasterizer.field_c != 0 ||
                SoftwareRasterizer.field_i != 0 || SoftwareRasterizer.field_h != 96)
              throw new AssertionError(d + " " + phase + " " + clip);
          }
        }
    }
}`);
  execFileSync('javac', ['Water.java'], {cwd: dir});
  execFileSync('java', ['-cp', '.', 'Water'], {cwd: dir});
});
