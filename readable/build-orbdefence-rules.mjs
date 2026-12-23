import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildReviewedManifest} from './reviewed-game.mjs';
import {digest, workflowRoot} from './game-export.mjs';
import {withPinnedCompiler} from './pinned-compiler.mjs';
import {captureProcess} from './tools/lib/capture-process.mjs';

// Identities belong to the pinned Orb Defence export; other games' names are
// corroborating role evidence only, never copied obfuscated identifiers.
const classes = {
  tf: ['GameAppletShell', 'Abstract Applet implementing Runnable and focus/window listeners; owns the run loop and abstract init/update/shutdown hooks.'],
  ca: ['IntrusiveNode', 'Base node with two reciprocal links and a long key; most runtime containers and widgets extend it.'],
  o: ['DualLinkNode', 'IntrusiveNode subclass with an independent secondary link pair and key, with its own unlink.'],
  al: ['DelegatingCanvas', 'Canvas that stores a Component and forwards paint and update callbacks.'],
  ea: ['FullscreenFocusCanvas', 'Canvas with a FocusListener that owns a Frame and a volatile focus-loss flag.'],
  qh: ['KeyboardListener', 'KeyListener and FocusListener with synchronized key press, release and focus-lost handlers.'],
  gk: ['MouseInputListener', 'Synchronized mouse, motion and focus listener for the game canvas.'],
  ij: ['ImageProducerRasterBuffer', 'RasterBuffer subclass implementing ImageProducer that hands its pixels to an ImageConsumer.'],
  fh: ['RasterBuffer', 'Owns width, height, an int pixel array and a java.awt.Image; base of the ImageProducer buffer.'],
  qe: ['DualLinkDeque', 'Iterable circular deque of DualLinkNode with sentinel, add and iterator.'],
  ol: ['DualLinkDequeIterator', 'Iterator that walks a DualLinkDeque through its secondary links.'],
  ek: ['IterableNodeHashTable', 'Iterable table of IntrusiveNode buckets with long-key put and lookup.'],
  pl: ['NodeHashTableIterator', 'Iterator over the bucket chains of an IterableNodeHashTable.'],
  ph: ['NetworkGameClient', 'Abstract subclass of GameAppletShell holding shared client and connection state.'],
};
const members = {};
// Source-reviewed original identities and evidence, including owned static cleanup.
const names = JSON.parse(fs.readFileSync(new URL('./orbdefence-names.json', import.meta.url), 'utf8'));
for (const [owner, to, evidence] of names.classes) {
  if (classes[owner]) throw new Error('Class already reviewed: ' + owner);
  classes[owner] = [to, evidence];
}
for (const [owner, original, descriptor, to, evidence] of names.methods) {
  const symbol = `M:${owner}.${original}${descriptor}`;
  if (members[symbol]) throw new Error('Method already reviewed: ' + symbol);
  members[symbol] = {to, evidence};
}
for (const [owner, original, descriptor, to, evidence] of names.fields) {
  const symbol = `F:${owner}.${original}:${descriptor}`;
  if (members[symbol]) throw new Error('Field already reviewed: ' + symbol);
  members[symbol] = {to, evidence};
}

const arrayCompiler = {
  commit: '8977c237c0f4e470b2ea29ebfd96985f1fc4dbf2',
  sourceArchiveSha256: 'b869493f81391d2d7aa1ec5f2ff464671f11e48e55148bcb0e0fcb205b1f16e2',
};

function recoverWaveLabels(input) {
  const gamepack = path.join(process.env.FUNORB_GAMEPACK_DIR || path.join(workflowRoot, '../.work/gamepacks'), 'orbdefence.jar');
  const original = captureProcess('unzip', ['-p', gamepack, 'nk.class']).stdout;
  const classSha256 = digest(original);
  if (classSha256 !== '3d0754ab6de08f1ef7c656c786f6f7dc08f69b31f141ace37ab0db78922fa2f4')
    throw new Error('Original Orb Defence game view has changed');

  const stores = withPinnedCompiler(arrayCompiler.commit, arrayCompiler.sourceArchiveSha256, require => {
    const {parseClassBytes} = require('./src/utils/jasminAssembly');
    const {decompileAstRoot} = require('./src/decompiler/cfr');
    const {astRoot} = parseClassBytes(original);
    const [cls] = astRoot.classes;
    const {method} = cls.items.find(item => item.method?.name === 'a' && item.method.descriptor === '(IZ)V');
    const {code} = method.attributes.find(attribute => attribute.type === 'code');
    // Keep the entire initializer, including the branch that forces the spill.
    // Return the resulting array instead of storing it in the rendering method.
    const codeItems = code.codeItems.filter(item => item.pc >= 2577 && item.pc < 2682);
    codeItems.push({labelDef: 'L2682:', pc: 2682, instruction: 'areturn'});
    const initializer = {...method, name: 'waveLabels', flags: ['static'], descriptor: '()[Ljava/lang/String;',
      attributes: [{type: 'code', code: {...code, codeItems, localsSize: '0', attributes: [], exceptionTable: []}}]};
    const generated = decompileAstRoot({classes: [{...cls, items: [{type: 'method', method: initializer}]}]});
    const lines = [...generated.matchAll(/^        array\$0\[\d+\] = \w+\.field_\w+;$/gm)].map(match => match[0]);
    const expected = codeItems.filter(item => item.pc < 2625 && item.instruction?.op === 'getstatic')
      .map(({instruction: {arg: [, owner, [field]]}}, index) => `        array$0[${index}] = ${owner}.field_${field};`);
    if (expected.length !== 7 || lines.join('\n') !== expected.join('\n'))
      throw new Error('The decompiler did not recover the seven stores before the branch');
    return lines.join('\n');
  });

  const file = 'nk.java', source = path.join(input, file);
  const text = fs.readFileSync(source, 'utf8');
  const allocation = '        array$0 = new String[13];';
  const following = '        stackIn_140_0 = array$0;';
  const anchor = `${allocation}\n${following}`;
  const executablePrefix = `${allocation}\n${stores}`.replace(/^[ \t]+/gm, '');
  const alreadyPresent = text.replace(/^[ \t]+/gm, '').includes(executablePrefix);
  if (!alreadyPresent) {
    if (text.indexOf(anchor) < 0 || text.indexOf(anchor) !== text.lastIndexOf(anchor))
      throw new Error('Pinned Orb Defence wave label initializer differs');
    fs.writeFileSync(source, text.replace(anchor, `${allocation}\n${stores}\n${following}`));
  }
  return {kind: 'decompiled-array-stores', file, classSha256, method: 'a(IZ)V', bytecodeRange: [2577, 2682],
    compiler: arrayCompiler, alreadyPresent, storesSha256: digest(stores)};
}

export const orbDefenceConfig = {
  game: 'orbdefence', version: 2, sourceCommit: 'd66a9dd57433938e3c8cdd2892f0bc3fe4da4765', classes, members,
  prepareInput: recoverWaveLabels,
  workflowFiles: ['build-orbdefence-rules.mjs', 'orbdefence-names.json', 'reproduce-orbdefence.mjs', 'reviewed-game.mjs', 'game-export.mjs', 'compilation-stubs.mjs', 'pinned-compiler.mjs'],
  verifyCore: async () => ({status: 'not-applicable', reason: 'naming-only pass; no gameplay reconstruction'}),
  readingGuide(rules, mapping) {
    return ['# Reading Orb Defence', '',
      'This directory is the single published Java tree. The scripts and reviewed rules live in dekobloko-work/readable; the reverse dictionary is ../../decompilation/orbdefence-naming.json.', '',
      `This pass names ${Object.keys(classes).length} reviewed classes and ${Object.keys(members).length} members in ${mapping.files.length} source files. Unresolved roles keep their original names.`, '',
      'The export recovers the first seven wave labels from the original initializer bytecode. The reproduction checks use `orbdefence.jar` from `.work/gamepacks` or `FUNORB_GAMEPACK_DIR`.', '',
      'Reproduce with `node readable/build-orbdefence-rules.mjs --check`, `node readable/reproduce-orbdefence.mjs --update`, and `node readable/reproduce-orbdefence.mjs --check` from dekobloko-work.', ''].join('\n');
  },
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const rules = buildReviewedManifest(orbDefenceConfig), file = path.join(workflowRoot, 'orbdefence-rules.json');
    const bytes = JSON.stringify(rules, null, 2) + '\n';
    if (process.argv.includes('--check')) {
      if (fs.readFileSync(file, 'utf8') !== bytes) throw new Error('Orb Defence rules differ from regeneration');
    } else fs.writeFileSync(file, bytes);
    console.log(JSON.stringify({rules: rules.renames.length, reviewedClasses: Object.keys(classes).length, check: process.argv.includes('--check')}));
  } catch (error) {console.error(error.stderr?.toString() || error.stack); process.exitCode = 1;}
}
