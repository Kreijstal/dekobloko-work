import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {patchSource} from '../apps/launcher/browser-loader/loader.mjs';

const file = 'games/arcanistsmulti/SpellProjectile.java';
const fixture = `class SpellProjectile {
    int calls;
    private final void detonate(int obfuscationGuard, int targetX, int targetY, int round) {
        Object var5 = null;
        int var6 = 0;
        boolean var19 = (ArcanistsMulti.field_G);
        if (obfuscationGuard != 6016) {
          return;
        }
        try {
          var5 = this;
          var6 = var19 ? 7 : 1;
          calls += var6;
          if (round == 0) throw new IllegalArgumentException("bad round");
        } catch (java.lang.RuntimeException decompiledCaughtParameter0) {
          RuntimeException decompiledCaughtException = decompiledCaughtParameter0;
          var5 = decompiledCaughtException;
          throw CommonUiHelpers.wrapException((Throwable) (var5), "mi.G(" + obfuscationGuard + ',' + targetX + ',' + targetY + ',' + round + ')');
        }
    }
}`;

test('projectile extraction requires unchanged arguments, guard, locals and catch', () => {
  assert.equal(patchSource(fixture, 'games/other/SpellProjectile.java'), fixture);
  for (const edited of [
    fixture.replace('6016', '123'),
    fixture.replace('var6 = 0', 'var6 = ++calls'),
    fixture.replace('+ targetX', '+ var6'),
    ...['++round', 'round++', 'targetX >>>= 1', 'obfuscationGuard = 5', 'targetY &= 2']
      .map(code => fixture.replace('var5 = this', code)),
  ]) assert.equal(patchSource(edited, file), edited);
});

test('projectile wrapper preserves early return, field read, effects and wrapped exceptions', t => {
  const patched = patchSource(fixture, file);
  assert.match(patched, /this\.browserBody_detonate\(/);
  assert.equal(patchSource(patched, file), patched);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arcanists-projectile-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  fs.writeFileSync(path.join(dir, 'SpellProjectile.java'), patched.slice(0, -1) + `
    public static void main(String[] args) {
        SpellProjectile p = new SpellProjectile();
        p.detonate(-1, 1, 2, 0);
        if (p.calls != 0) throw new AssertionError();
        p.detonate(6016, 1, 2, 1);
        if (p.calls != 1) throw new AssertionError();
        ArcanistsMulti.field_G = true;
        try {
          p.detonate(6016, 3, 5, 0);
          throw new AssertionError();
        } catch (RuntimeException e) {
          if (p.calls != 8 || !e.getMessage().equals("mi.G(6016,3,5,0)") ||
              !(e.getCause() instanceof IllegalArgumentException)) throw new AssertionError(e);
        }
    }
}
class ArcanistsMulti { static boolean field_G; }
class CommonUiHelpers {
    static RuntimeException wrapException(Throwable e, String msg) { return new RuntimeException(msg, e); }
}`);
  execFileSync('javac', ['SpellProjectile.java'], {cwd: dir});
  execFileSync('java', ['-cp', '.', 'SpellProjectile'], {cwd: dir});
});

test('only the three intended Arcanists routines move and their bodies stay intact', t => {
  const url = new URL('../../funorb-decompiled/' + file, import.meta.url);
  if (!fs.existsSync(url)) return t.skip('requires sibling funorb-decompiled sources');
  const source = fs.readFileSync(url, 'utf8');
  const patched = patchSource(source, file);
  assert.deepEqual([...patched.matchAll(/private final void browserBody_(\w+)/g)].map(m => m[1]),
    ['detonate', 'updateMotion', 'draw']);
  function method(text, name) {
    const start = text.indexOf('void ' + name + '(');
    assert.ok(start >= 0);
    return text.slice(start, text.indexOf('\n    }', start));
  }
  for (const name of ['detonate', 'updateMotion', 'draw']) {
    const before = method(source, name);
    const body = before.slice(before.indexOf('try {') + 5, before.lastIndexOf('\n        } catch'));
    assert.ok(method(patched, 'browserBody_' + name).endsWith(body), name);
    assert.ok(method(patched, name).endsWith(before.slice(before.lastIndexOf('} catch'))), name);
  }
  assert.ok(method(source, 'applyAreaEffect') === method(patched, 'applyAreaEffect'));
});
