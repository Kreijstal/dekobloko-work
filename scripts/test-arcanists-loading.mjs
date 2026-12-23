import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {installVorbisTransform} from '../apps/launcher/browser-loader/vorbis-transform.mjs';
import {patchAudioLoading, patchAudioOutput, patchVorbisWindows} from '../apps/launcher/browser-loader/audio-loading.mjs';
import {patchSource} from '../apps/launcher/browser-loader/loader.mjs';

const root = new URL('../../funorb-decompiled/games/arcanistsmulti/', import.meta.url);
const read = file => fs.readFileSync(new URL(file + '.java', root), 'utf8');
const game = read('ArcanistsMulti');
const codec = read('VorbisSample');

function runJava(source, input) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcanists-loading-'));
  try {
    fs.writeFileSync(path.join(dir, 'Check.java'), source);
    execFileSync('javac', ['Check.java'], {cwd: dir});
    return execFileSync('java', ['-ea', 'Check'], {cwd: dir, input});
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

test('every sample, alias and release stays in its original stage and order', () => {
  const patched = patchSource(game, 'games/arcanistsmulti/ArcanistsMulti.java');
  assert.equal((patched.match(/this.browserDecode\(/g) || []).length, 168);
  assert.equal((patched.match(/this.registerSample\(/g) || []).length, 271);
  assert.doesNotMatch(patched, /\.decodeAllToPcm\(/);
  const groups = [...patched.matchAll(/private boolean browserLoadSounds(\d+)\(\) \{([\s\S]*?)\n    }/g)];
  assert.equal(groups.length, 31);
  for (const [, number, method] of groups) {
    const assignment = 'SectorCacheStore.field_f = ' + number + ';';
    assert.ok(patched.includes('if (!this.browserLoadSounds' + number + '()) return;\n' +
      ' '.repeat(patched.split(assignment)[0].split('\n').at(-1).length) + assignment));
    const original = game.split(assignment)[1].trim().split(/\n +(?=return;|if \(|})/)[0].split(/\n +/);
    let sample;
    const statements = [];
    for (const line of method.trim().split(/\n +/)) {
      if (line.startsWith('if (!this.browserDecode(')) {
        sample = 'VorbisSample.loadNamed(MusicVolumeHelpers.field_b, ' + line.split('browserDecode(')[1].split(', deadline')[0] + ').decodeAllToPcm()';
      } else if (line.startsWith('this.registerSample(')) {
        statements.push(line.replace('this.browserPcm', sample));
      } else if (/^[A-Z].* = /.test(line)) {
        statements.push(line);
      }
    }
    assert.deepEqual(statements, original, 'stage ' + number);
  }
  assert.equal((patched.match(/if \(!GrowableIntList\.field_h\.prepareTrack\(4096, .+\)\) return;\s+BitHelpers.field_c = \d+;/g) || []).length, 10);
  assert.equal(patchAudioLoading(patched), patched);
});

test('a clock expiring after every packet still publishes each sound exactly once', () => {
  const source = `class Check {
    static long clock;
    static long tick() { return clock += 10000000L; }
    static class MusicVolumeHelpers { static Object field_b = new Object(); }
    static class SectorCacheStore { static int field_f; }
    static class PcmSample { String id; PcmSample(String id) { this.id = id; } }
    static class VorbisSample {
        static int loads;
        String id;
        int remaining = 3;
        static VorbisSample loadNamed(Object archive, String group, String file) {
            assert archive != null;
            loads++;
            VorbisSample v = new VorbisSample();
            v.id = file;
            return v;
        }
        PcmSample decodeToPcm(int[] budget) {
            assert budget[0] == 1;
            budget[0] = 0;
            return --remaining == 0 ? new PcmSample(id) : null;
        }
    }
    String sequence = "";
    void registerSample(PcmSample s) { sequence += s.id; }
    private final void loadResources(int p) {
        SectorCacheStore.field_f = 56;
        this.registerSample(VorbisSample.loadNamed(MusicVolumeHelpers.field_b, "a", "one").decodeAllToPcm());
        this.registerSample(new PcmSample("two"));
        this.registerSample(VorbisSample.loadNamed(MusicVolumeHelpers.field_b, "a", "three").decodeAllToPcm());
        MusicVolumeHelpers.field_b = null;
    }
    public static void main(String[] args) {
        Check c = new Check();
        for (int i = 0; i < 6; i++) {
            c.loadResources(0);
            assert SectorCacheStore.field_f == 0 && MusicVolumeHelpers.field_b != null;
        }
        c.loadResources(0);
        assert SectorCacheStore.field_f == 56 && MusicVolumeHelpers.field_b == null;
        assert c.sequence.equals("onetwothree") && VorbisSample.loads == 2;
    }
}`;
  runJava(patchAudioLoading(source).replaceAll('System.nanoTime()', 'tick()'));
});

test('cached short and long Vorbis windows match each original float bit for bit', () => {
  const patched = patchVorbisWindows(codec);
  assert.equal(patchVorbisWindows(patched), patched);
  const body = s => s.slice(s.indexOf('          for (int var26Lifetime10 = var8;'), s.indexOf('\n        }\n        Object var17 = null;'));
  const windows = patched.slice(patched.indexOf('    private static float[][] browserWindows'), patched.indexOf('    final PcmSample decodeToPcm('));
  const cached = patched.slice(patched.indexOf('          float[] left = browserWindow('), patched.indexOf('\n        }\n        Object var17 = null;'));
  runJava(`class Check {
    static int field_n = 256;
    static float[] field_D = new float[4096];
    ${windows}
    public static void main(String[] args) {
        for (int var10 : new int[]{128, 1024, 128}) for (int var13 : new int[]{1024, 128, 1024}) {
            int var8 = 17, var9 = var8 + var10, var11 = 2048, var12 = var11 + var13;
            java.util.Arrays.fill(field_D, 1f);
            ${body(codec)}
            float[] expected = field_D.clone();
            java.util.Arrays.fill(field_D, 1f);
            ${cached}
            assert java.util.Arrays.equals(expected, field_D);
        }
    }
}`);
});

test('browser IMDCT matches the Java packet transform for every Vorbis block size', () => {
  const jvm = {jre: {}};
  installVorbisTransform(jvm);
  const inverse = jvm.jre.BrowserVorbis.methods['inverse([FI[F[F[F[I)Z'];
  const original = codec.slice(codec.indexOf('          int var17_intLifetime3Lifetime1 = var4 >> 1;'),
    codec.indexOf('          for (int var26Lifetime10 = var8;'));
  const inputs = [], expected = [];
  let seed = 1342;
  const floats = n => Float32Array.from({length: n}, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed - 2147483648) / 2147483648;
  });
  const bytes = a => Buffer.from(a.buffer.slice(0)).swap32();
  for (let n = 64; n <= 8192; n *= 2) {
    const x = floats(n), a = floats(n / 2), b = floats(n / 2), c = floats(n / 4);
    const reverse = Int32Array.from({length: n / 8}, (_, i) =>
      parseInt(i.toString(2).padStart(Math.log2(n / 8), '0').split('').reverse().join(''), 2));
    inputs.push(...[x, a, b, c, reverse].map(bytes));
    const args = [x, n, a, b, c, reverse];
    const before = x.slice();
    assert.equal(inverse(null, null, [x, n, x, b, c, reverse]), false);
    assert.equal(inverse(null, null, [x, n, a, b, c, reverse.subarray(1)]), false);
    assert.deepEqual(x, before);
    assert.equal(inverse(null, null, args), true);
    expected.push(bytes(x));
  }
  const result = runJava(`import java.io.*;
class Check {
    static DataInputStream input = new DataInputStream(System.in);
    static float[] read(int length) throws Exception {
        float[] data = new float[length];
        for (int i = 0; i < length; i++) data[i] = input.readFloat();
        return data;
    }
    static class GrowableIntList {
        static int highestBitIndex(byte guard, int n) { return 32 - Integer.numberOfLeadingZeros(n); }
    }
    public static void main(String[] args) throws Exception {
        DataOutputStream out = new DataOutputStream(System.out);
        for (int var4 = 64; var4 <= 8192; var4 *= 2) {
          boolean var3 = var4 > 512;
          float[] field_D = read(var4), field_p = read(var4/2), field_v = read(var4/2), field_N = read(var4/4);
          int[] field_H = new int[var4/8];
          for (int i = 0; i < field_H.length; i++) field_H[i] = input.readInt();
          float[] field_o = field_p, field_r = field_v, field_E = field_N, stackIn_40_0, stackIn_43_0, stackIn_46_0;
          int[] field_y = field_H, stackIn_49_0;
          ${original}
          for (float sample : field_D) out.writeFloat(sample);
        }
        out.flush();
    }
}`, Buffer.concat(inputs));
  assert.deepEqual(result, Buffer.concat(expected));
});

test('only an active service owning this output can take over from the game tick', () => {
  const java = patchAudioOutput(read('AudioOutput'));
  const wrapper = java.slice(java.indexOf('    final void serviceFromGame()'), java.indexOf('    final synchronized void serviceOutput()'));
  assert.equal(patchSource(read('IntrusiveNodeHashTable'), 'games/arcanistsmulti/IntrusiveNodeHashTable.java')
    .match(/\.serviceFromGame\(\);/g).length, 2);
  runJava(`class Check {
    static class AudioService {
        boolean field_a, field_g;
        Check[] field_b = new Check[2];
    }
    static AudioService field_o;
    int count;
    synchronized void serviceOutput() { count++; }
    ${wrapper}
    public static void main(String[] args) {
        Check output = new Check();
        output.serviceFromGame();
        field_o = new AudioService();
        field_o.field_b[1] = output;
        output.serviceFromGame();
        assert output.count == 2;
        field_o.field_a = true;
        output.serviceFromGame();
        assert output.count == 2;
        field_o.field_g = true;
        output.serviceFromGame();
        assert output.count == 3;
        field_o.field_g = false;
        field_o.field_b[1] = null;
        output.serviceFromGame();
        assert output.count == 4;
    }
}`);
});

test('menu preparation can stop after each overlay without repeating a copy or losing the raster', () => {
  const patched = patchSource(game, 'games/arcanistsmulti/ArcanistsMulti.java');
  const begin = patched.indexOf('if (null == DiskCacheRequest.field_E ||');
  const end = patched.indexOf('SceneTextInput.loadSceneSprites(', begin);
  assert.ok(begin >= 0 && end > begin);
  const fragment = patched.slice(begin, end).replaceAll('System.nanoTime()', 'tick()');
  runJava(`class Check {
    static long now;
    static long tick() { return now += 10000000L; }
    static int copies, rendered;
    static boolean restored;
    static class Sprite {
        Sprite copy() { copies++; return new Sprite(); }
        void makeRasterTarget(boolean main) { restored = main; }
    }
    static class PaddedContainer { static Sprite[] field_H = new Sprite[15]; }
    static class DiskCacheRequest { static Sprite[] field_E; }
    static class IntrusiveDeque { static Sprite field_b; }
    static class GameSelectionHelpers { static Sprite field_m = new Sprite(); }
    static class TimedMessage { static void setCaptionAndScale(int i, boolean b, float f) {} }
    static class ViewControllerHelpers { static int field_c; }
    static class Checkbox { static void resetTimers(int n) {} }
    static class NanoFrameClock {
        static void renderThemeBackground(boolean b, int i) {
            assert i == rendered++;
            restored = false;
            IntrusiveDeque.field_b = DiskCacheRequest.field_E[i];
        }
    }
    void updateClient(byte b) {}
    int browserThemeIndex;
    boolean load() {
        int var4_int = 0, stackIn_188_0 = 0;
        boolean var9 = false;
        ${fragment}
              return true;
            }
        }
        throw new AssertionError();
    }
    public static void main(String[] args) {
        java.util.Arrays.fill(PaddedContainer.field_H, new Sprite());
        Check c = new Check();
        for (int i = 0; i < 15; i++) {
            assert c.load() == (i == 14);
            assert restored && IntrusiveDeque.field_b == null;
            assert copies == 15 && rendered == i + 1;
            assert (PaddedContainer.field_H[i] == null) == (i > 0 && i < 13);
        }
        assert c.browserThemeIndex == 0;
    }
}`);
});
