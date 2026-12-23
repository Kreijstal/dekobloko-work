import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildCompilationStubs} from './compilation-stubs.mjs';
import {buildReviewedManifest} from './reviewed-game.mjs';
import {digest, funorbRepository, workflowRoot} from './game-export.mjs';
import {withPinnedCompiler} from './pinned-compiler.mjs';
import {captureProcess} from './tools/lib/capture-process.mjs';

// Identities below belong to the pinned Star Cannon export. Similar names in
// GeoBlox/Escape Vector/Brick-A-Brac are corroborating role evidence only.
const classes = {
  rf: ['IntrusiveNode', 'Long key plus two reciprocal links and unlink; base of hash-table and deque entries.'],
  uh: ['DualLinkNode', 'IntrusiveNode subclass with an independent secondary link pair and key.'],
  bh: ['SecondaryNodeDeque', 'Iterable over DualLinkNode secondary links with a sentinel and remove-first.'],
  ob: ['SecondaryNodeDequeIterator', 'Iterator constructed from a SecondaryNodeDeque.'],
  ek: ['IterableNodeHashTable', 'Power-of-two bucket array of IntrusiveNode keyed by long, implementing Iterable.'],
  wh: ['NodeHashTableIterator', 'Iterator constructed from an IterableNodeHashTable.'],
  rb: ['PacketBuffer', 'Byte payload with cursor and big-endian primitive, string and RSA operations.'],
  ii: ['ClientException', 'RuntimeException retaining a cause and context text.'],
  sb: ['BufferedSocket', 'Runnable owning a Socket with input/output streams.'],
  th: ['GameApplet', 'Abstract Applet implementing Runnable, focus and window listeners; owns the main loop.'],
  hl: ['Sprite', 'ui subclass owning an int pixel array with software blits.'],
  ui: ['SpriteState', 'uh subclass holding the dimension and offset integers of a sprite.'],
  wk: ['MouseInput', 'Mouse and mouse-motion listener recording events.'],
  bg: ['KeyboardInput', 'KeyListener and FocusListener recording key events.'],
  rk: ['IntrusiveDeque', 'Sentinel-based deque of IntrusiveNode with head/next iteration, insertion and removal.'],
  uj: ['UiWidget', 'IntrusiveNode subclass with text, listener and bounds fields; base of the button and container widgets.'],
  c: ['PcmStream', 'Abstract IntrusiveNode defining sample fill, skip and a sibling substream link.'],
  gk: ['AbstractAudioSample', 'IntrusiveNode base of PcmSample holding one integer.'],
  ud: ['PcmSample', 'Signed byte PCM data with rate, loop start/end and ping-pong flag.'],
  vi: ['PcmStreamMixer', 'PcmStream owning two IntrusiveDeques of substreams that it iterates when filling.'],
  fj: ['PcmSampleStream', 'PcmStream built by fj.a(PcmSample, ...) that steps through a PcmSample with looping.'],
  me: ['MouseWheelInput', 'Accumulates MouseWheelListener rotation and resets it when read.'],
};
const members = {};
const field = (owner, original, descriptor, to, evidence) =>
  members[`F:${owner}.field_${original}:${descriptor}`] = {to, evidence};
function method(owner, original, descriptor, to, parameters, evidence) {
  const signature = owner + '.' + original + descriptor;
  if (original !== '<init>') members['M:' + signature] = {to, evidence};
  for (const [ordinal, name] of parameters.entries()) members[`P:${signature}#${ordinal}`] = {to: name, evidence};
}
const node = 'IntrusiveNode link fields and unlink body; hash table and deques splice nodes through them.';
for (const [original, descriptor, to] of [['a', 'Lrf;', 'next'], ['d', 'Lrf;', 'previous'], ['b', 'J', 'key']])
  field('rf', original, descriptor, to, node);
method('rf', 'b', '(I)V', 'unlink', ['obfuscationGuard'], node);
method('rf', 'a', '(B)Z', 'isLinked', ['obfuscationGuard'], node);
const dual = 'SecondaryNodeDeque walks field_m from its sentinel and unlinks the first node.';
for (const [original, descriptor, to] of [['m', 'Luh;', 'secondaryNext'], ['f', 'Luh;', 'secondaryPrevious']])
  field('uh', original, descriptor, to, dual);
const packet = 'PacketBuffer field_f payload and field_g cursor; reviewed big-endian shifts and cursor increments.';
for (const [original, descriptor, to] of [['f', '[B', 'payload'], ['g', 'I', 'position']])
  field('rb', original, descriptor, to, packet);

// Source-reviewed original identities and evidence, including owned static cleanup.
const names = JSON.parse(fs.readFileSync(new URL('./starcannon-names.json', import.meta.url), 'utf8'));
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

const catchCompiler = {
  commit: '8977c237c0f4e470b2ea29ebfd96985f1fc4dbf2',
  sourceArchiveSha256: 'b869493f81391d2d7aa1ec5f2ff464671f11e48e55148bcb0e0fcb205b1f16e2',
};

function recoverImageUpdate(input) {
  const gamepack = path.join(process.env.FUNORB_GAMEPACK_DIR || path.join(workflowRoot, '../.work/gamepacks'), 'starcannon.jar');
  const original = captureProcess('unzip', ['-p', gamepack, 'mg.class']).stdout;
  const classSha256 = digest(original);
  if (classSha256 !== '002f5df1fcff965ed2e137229671aa0006682592185d23cc482301ce142cdb1d')
    throw new Error('Original Star Cannon raster buffer has changed');
  return withPinnedCompiler(catchCompiler.commit, catchCompiler.sourceArchiveSha256, require => {
    const {parseClassBytes} = require('./src/utils/jasminAssembly');
    const {collectCatchRemovalProofs} = require('./src/passes/catchRemovalProof');
    const {decompileAstRoot} = require('./src/decompiler/cfr');
    const {astRoot} = parseClassBytes(original);
    const [cls] = astRoot.classes;
    const descriptor = '(Ljava/awt/Image;IIIII)Z';
    const target = ({name, descriptor: type}) => name === 'imageUpdate' && type === descriptor;
    const items = cls.items.filter(item => item.type === 'method' && target(item.method));
    const proof = collectCatchRemovalProofs(astRoot).find(target);
    if (items.length !== 1 || !proof || proof.removableRows.length !== 2 ||
        proof.unreachableHandlerPcs.length !== 2)
      throw new Error('Both original imageUpdate exception rows must be proved dead');

    const file = 'mg.java', source = path.join(input, file);
    const text = fs.readFileSync(source, 'utf8');
    const declaration = /^(    public final boolean imageUpdate\([^\n]*\) \{)\n[\s\S]*?^    \}/m;
    const before = declaration.exec(text);
    const recovered = decompileAstRoot({classes: [{...cls, items}]});
    const after = declaration.exec(recovered);
    if (!before || !after || after[0] !== `${before[1]}\n        return true;\n    }`)
      throw new Error('Star Cannon imageUpdate body differs from the reviewed inputs');
    if (before[0] !== after[0]) {
      if (digest(before[0]) !== '80da3742acc29d3367014b2c16d31447fd72f97bc92c4f847b17b3a937645da3')
        throw new Error('Star Cannon imageUpdate body differs from the reviewed inputs');
      fs.writeFileSync(source, text.slice(0, before.index) + after[0] + text.slice(before.index + before[0].length));
    }
    return {kind: 'original-exception-table-reachability', file, classSha256, compiler: catchCompiler, proof, inputMethodSha256: digest(before[0]),
      outputMethodSha256: digest(after[0])};
  });
}

function prepareStarCannon(input, temporary) {
  const toolCommit = '917c73856cb87ef4bda206e89548468833abf42a';
  const toolRoot = path.resolve(process.env.JAVA_TOOLS_DIR || path.join(workflowRoot, '../../java-tools'));
  const script = 'scripts/remove-checked-catch-anchors.js';
  const tool = path.join(temporary, 'dead-source-cleanup');
  for (const file of [script, 'src/java-frontend/lexer.js']) {
    const target = path.join(tool, file);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, captureProcess('git', ['-C', toolRoot, 'show', `${toolCommit}:${file}`]).stdout);
  }
  const stubs = buildCompilationStubs(funorbRepository, temporary);
  const cleaned = path.join(temporary, 'cleaned-sources');
  const {stdout} = captureProcess(process.execPath,
    [path.join(tool, script), input, cleaned, '--release', '8', '--classpath', stubs.jar, '--literal-branches']);
  const proof = JSON.parse(stdout);
  for (const file of new Set(proof.removed.map(site => site.file))) {
    fs.copyFileSync(path.join(cleaned, file), path.join(input, file));
  }
  const catchRemoval = recoverImageUpdate(input);
  return {kind: 'javac-identical-class-files', tool: {repository: 'Kreijstal/java-tools', commit: toolCommit, script}, ...proof,
    catchRemoval};
}

export const config = {
  game: 'starcannon', version: 4, sourceCommit: 'f3bda18e900b6484de42cf97c97cfd8f9c766c87', classes, members,
  prepareInput: prepareStarCannon,
  verifyCore: async () => ({status: 'not-run', note: 'No gameplay core fixtures.'}),
  workflowFiles: ['build-starcannon-rules.mjs', 'starcannon-names.json', 'reproduce-starcannon.mjs', 'reviewed-game.mjs',
    'pinned-compiler.mjs', 'game-export.mjs', 'compilation-stubs.mjs'],
  readingGuide(rules, mapping) {
    const anchors = rules.inputPreparation.removed.filter(site => site.type !== undefined).length;
    const branches = rules.inputPreparation.removed.length - anchors;
    return ['# Reading Star Cannon', '',
      `This pass names ${Object.keys(classes).length} reviewed classes in ${mapping.files.length} source files. Unresolved roles keep their original names.`, '',
      'Start at `StarCannon`; the shared engine (nodes, hash table, packet buffer, sockets, sprites) uses the same role names as other FunOrb games.', '',
      `The export removes ${anchors} dead checked-catch placeholders and ${branches} dead literal branches after javac produces byte-identical class files for the complete game.`, '',
      'The original bytecode proves both exception-table entries in `ImageProducerRasterBuffer.imageUpdate` unreachable. The export decompiles that method again from the original class and emits `return true;`. Run `node readable/reproduce-starcannon.mjs --check` from dekobloko-work to replay the export with the original `starcannon.jar` in `.work/gamepacks` or `FUNORB_GAMEPACK_DIR`.', ''].join('\n');
  },
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const rules = buildReviewedManifest(config), file = path.join(workflowRoot, 'starcannon-rules.json');
    const bytes = JSON.stringify(rules, null, 2) + '\n';
    if (process.argv.includes('--check')) {
      if (fs.readFileSync(file, 'utf8') !== bytes) throw new Error('Star Cannon rules differ from regeneration');
    } else fs.writeFileSync(file, bytes);
    console.log(JSON.stringify({rules: rules.renames.length, reviewedClasses: Object.keys(classes).length, check: process.argv.includes('--check')}));
  } catch (error) {console.error(error.stderr?.toString() || error.stack); process.exitCode = 1;}
}
