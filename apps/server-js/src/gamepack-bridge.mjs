import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const {jvmOptions} = require('../../launcher/browser-runtime.json');

// Compile only the binding and load the original simulation in the JS JVM.
// Each binding names package-private fields from one specific gamepack.
export async function openGamepackBridge({gamepack, toolsDirectory, packHash, binding, name, signatures, jit}) {
  const bytes = readFileSync(gamepack);
  if (createHash('sha256').update(bytes).digest('hex') !== packHash) throw new Error('Unsupported ' + name + ' gamepack');
  const fromTools = createRequire(path.join(toolsDirectory, 'package.json'));
  const {JVM} = fromTools('./src/core/jvm');
  const {compileJavaSource} = fromTools('./src/java-frontend');
  const jar = await fromTools('jszip').loadAsync(bytes);
  const jvm = new JVM({...jvmOptions, prepareBeforeMain: false, classpath: [gamepack],
    jit: {...jvmOptions.jit, ...jit, compileWorker: false}});
  jvm.jarCache.set(path.resolve(gamepack), jar);
  const dir = mkdtempSync(path.join(tmpdir(), name + '-'));
  try {
    // The compiler reads loose class signatures. Runtime classes load from the verified jar.
    for (const signature of signatures) {
      const file = signature + '.class';
      writeFileSync(path.join(dir, file), await jar.file(file).async('nodebuffer'));
    }
    compileJavaSource(binding, {sourceFileName: name + '.java', sourceLevel: 8, classpath: [dir], outputDir: dir});
    await jvm.run(name, {classpath: [dir, gamepack]});
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
  jvm.classpath = [gamepack];
  return jvm;
}
