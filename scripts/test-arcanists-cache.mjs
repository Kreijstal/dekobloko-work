import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {patchSource} from '../apps/launcher/browser-loader/loader.mjs';

const root = fileURLToPath(new URL('../../funorb-decompiled/games/arcanistsmulti/', import.meta.url));
const stubs = fileURLToPath(new URL('../stubs/src/', import.meta.url));
const read = name => fs.readFileSync(path.join(root, name + '.java'), 'utf8');

// Exercise the actual cache classes. Read each group through a second file
// handle before the first handle is closed, including growth and overwrites.
const check = `import java.io.*;
import java.util.*;
import java.nio.file.*;

class Check {
    static int writes;

    static BufferedRandomAccessFile file(Path path, int buffer) throws Exception {
        return new BufferedRandomAccessFile(new BoundedRandomAccessFile(path.toFile(), "rw", 8L << 20), 5200, buffer);
    }

    public static void main(String[] args) throws Exception {
        Path dat = Paths.get("data"), idx = Paths.get("index");
        BufferedRandomAccessFile data = file(dat, Integer.parseInt(args[0])), index = file(idx, 0);
        SectorCacheStore cache = new SectorCacheStore(9, data, index, 2097152);
        Map<Integer,byte[]> saved = new LinkedHashMap<>();
        Random random = new Random(13);
        int[][] cases = {{2,1}, {5,511}, {7,512}, {11,513}, {18,33280}, {20,1<<20},
            {21,520}, {65536,1504}, {21,62000}, {5,28000}, {20,49508}, {2,3000},
            {65536,57893}, {7,9000}, {5,111}, {20,223875}};
        for (int[] item : cases) {
            int id = item[0];
            byte[] bytes = new byte[item[1]];
            random.nextBytes(bytes);
            if (!cache.writeEntry(bytes, true, bytes.length, id)) throw new Error("failed write " + id);
            saved.put(id, bytes);
            BufferedRandomAccessFile diskData = file(dat, 0), diskIdx = file(idx, 0);
            SectorCacheStore reopened = new SectorCacheStore(9, diskData, diskIdx, 2097152);
            for (Map.Entry<Integer,byte[]> entry : saved.entrySet()) {
                int key = entry.getKey();
                assert Arrays.equals(entry.getValue(), cache.readEntry(key, -93));
                assert Arrays.equals(entry.getValue(), reopened.readEntry(key, -93));
            }
            diskData.close((byte)-31);
            diskIdx.close((byte)-31);
        }
        data.close((byte)-31);
        index.close((byte)-31);
        System.out.println(writes);
    }
}`;

test('batched sector writes preserve cache files and immediate visibility', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'arcanists-cache-'));
  const base = path.join(temp, 'base');
  function exercise(batch) {
    const dir = path.join(temp, batch ? 'batch' : 'base');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'Check.java'), check);
    const files = ['Check.java'];
    let capacity;
    for (const name of ['BoundedRandomAccessFile', 'BufferedRandomAccessFile', 'SectorCacheStore', 'MenuButtonPanel']) {
      const file = name + '.java', key = 'games/arcanistsmulti/' + file;
      const source = read(name);
      let code = batch ? patchSource(source, key) : source;
      if (batch) assert.equal(patchSource(code, key), code);
      if (name === 'BoundedRandomAccessFile') {
        code = code.replace('this.field_d.write(param3, param1, param2);', 'Check.writes++; $&');
      }
      if (name === 'MenuButtonPanel') {
        capacity = batch ? 520 * 64 : 0;
        assert.ok(code.includes('field_q, 5200, ' + (batch ? '520 * 64' : '0') + ')'));
      }
      fs.writeFileSync(path.join(dir, file), code);
      files.push(file);
    }
    const classpath = [dir, base].join(path.delimiter);
    execFileSync('javac', ['-J-XX:ActiveProcessorCount=2', '--add-exports', 'java.desktop/java.awt.peer=ALL-UNNAMED',
      '-proc:none', '-nowarn', '-encoding', 'UTF-8', '-cp', classpath, '-sourcepath', [root, stubs].join(path.delimiter),
      '-d', dir, ...files], {cwd: dir, stdio: 'pipe'});
    return Number(execFileSync('java', ['-ea', '-cp', classpath, 'Check', String(capacity)], {cwd: dir, encoding: 'utf8'}));
  }
  try {
    const before = exercise(false), after = exercise(true);
    assert.ok(after > 0 && after < before / 10, 'host writes ' + before + ' -> ' + after);
    for (const file of ['data', 'index']) {
      assert.ok(fs.readFileSync(path.join(base, file)).equals(fs.readFileSync(path.join(temp, 'batch', file))), file);
    }
  } finally {
    fs.rmSync(temp, {recursive: true, force: true});
  }
});
