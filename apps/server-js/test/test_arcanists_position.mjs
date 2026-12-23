import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {once} from 'node:events';
import {MessageChannel, Worker} from 'node:worker_threads';
import {arcanistsPosition, createArcanistsRoomObserver, replyArcanistsPosition} from '../src/arcanists-position.mjs';

function fixture() {
  const head = {fields: {}};
  const mask = new Int32Array(32 * 32);
  mask[32] = 1;
  mask[1023] = 1;
  const wizard = {fields: {
    'ml.T': 0, 'ml.u': 0, 'ml.jb': 0, 'ml.ib': 221, 'ml.q': 0,
    'ml.Y': 32, 'ml.lb': 38, 'ml.db': 90, 'ml.x': 0, 'ml.z': 0,
    'ml.w': {fields: {'qb.A': mask}}, 'pg.b': head,
  }};
  head.fields['pg.b'] = wizard;
  const terrain = new Int8Array(64 * 64);
  terrain[1] = -1;
  terrain.fill(-7, 64 * 45);
  const fields = {
    'nf.i': {fields: {'vn.e': head, 'vn.h': wizard}}, 'nf.y': 128, 'nf.H': 128,
    'nf.q': 2, 'nf.J': 0, 'nf.jb': 4, 'nf.O': 3, 'nf.Q': -3381,
    'nf.d': 0, 'nf.f': 0, 'nf.Jb': {fields: {'ll.m': terrain}},
    'nf.v': [[-1, 4, 12]], 'nf.vb': [[0, 0, -1]], 'nf.lb': [[0, 2, 0]],
    'nf.x': [0, 0], 'nf.X': [20, 0],
  };
  const arc = new Map([['battle:Lnf;', {fields}], ['over:I', 0], ['ended:I', 0]]);
  const jvm = {classes: {
    ArcBridge: {staticFields: arc},
    rd: {staticFields: new Map([['e:[I', {4: 2, 12: 0}]])},
    le: {staticFields: new Map([['d:[I', {4: 0, 12: 0}]])},
  }};
  const read = (seat, ticksRemaining = 240) => arcanistsPosition(jvm, (obj, key) => obj[key], {seat, ticksRemaining});
  return {read, fields, head, wizard, arc, terrain, jvm};
}

test('reads only the active seat without exposing accounts or moving the engine deque cursor', () => {
  const {read, head, fields, wizard, terrain} = fixture();
  const state = read(0);
  assert.equal(state.seat, 0);
  assert.equal(state.round, 4);
  assert.equal(state.seed, -3381);
  assert.equal(state.fireLevel, 1);
  assert.deepEqual(state.terrain, [2880, 4096]);
  assert.deepEqual(state.units[0].mask, [0, 1, 255, 256]);
  assert.equal(state.units[0].hp, 221);
  assert.deepEqual(state.spells, [
    {id: 4, slot: 1, charges: 0, recharge: 2, unlock: 0, castType: 2},
    {id: 12, slot: 2, charges: -1, recharge: 0, unlock: 0, castType: 0},
  ]);
  assert.equal(fields['nf.i'].fields['vn.h'], wizard);
  assert.equal(head.fields['pg.b'], wizard);
  state.terrain[0] = 0;
  state.units[0].hp = 0;
  state.spells[0].charges = 500;
  assert.equal(terrain[0], 0);
  assert.equal(wizard.fields['ml.ib'], 221);
  assert.equal(fields['nf.vb'][0][1], 0);
});

test('rejects inactive, ended, unowned and unstable observations', () => {
  const {read, arc, fields} = fixture();
  assert.equal(read(1), null);
  assert.equal(read(-1), null);
  assert.equal(read(0, 0), null);
  for (const key of ['over:I', 'ended:I']) {
    arc.set(key, 1);
    assert.equal(read(0), null);
    arc.set(key, 0);
  }
  for (const key of ['nf.D', 'nf.Gb', 'nf.ub']) {
    fields[key] = 1;
    assert.equal(read(0), null);
    fields[key] = 0;
  }
  arc.delete('battle:Lnf;');
  assert.equal(read(0), null);
});

const gamepack = resolve(process.env.ARCANISTS_GAMEPACK ||
  join(import.meta.dirname, '../../../.work/gamepacks/arcanistsmulti.jar'));
const toolsDirectory = resolve(process.env.JAVA_TOOLS_DIR || join(import.meta.dirname, '../../../../java-tools'));
const available = existsSync(gamepack) && existsSync(join(toolsDirectory, 'src/core/jvm.js'));

test('reads the fixture using the actual gamepack layouts without executing game code', {
  skip: available ? false : 'Requires the local gamepack and java-tools',
}, async () => {
  const fromTools = createRequire(join(toolsDirectory, 'package.json'));
  const {JVM} = fromTools('./src/core/jvm');
  const {newFields, loadHierarchy, denseFieldSlot, readField, writeField} = fromTools('./src/core/objectModel');
  const runtime = new JVM({denseInstanceFields: true, classpath: [gamepack]});
  for (const name of ['nf', 'vn', 'ml', 'mi', 'll', 'qb', 'le', 'rd']) {
    await runtime.loadClassByName(name);
    await loadHierarchy(runtime, name);
  }
  for (const [name, field] of [['le', 'd'], ['rd', 'e']]) {
    const items = runtime.classes[name].ast.classes[0].items;
    assert.ok(items.some(i => i.type === 'field' && i.field.name === field && i.field.descriptor === '[I'));
  }
  const {jvm, arc, fields, wizard, head, read} = fixture();
  Object.assign(fields, {'nf.D': 0, 'nf.Gb': 0, 'nf.ub': 0});
  const effect = {fields: {'mi.I': 68}};
  wizard.fields['ml.gb'] = effect;
  const expected = read(0);
  function convert(ref, name) {
    const dense = newFields(runtime, name);
    for (const [key, value] of Object.entries(ref.fields)) {
      assert.notEqual(denseFieldSlot(dense, key), null, key + ' missing in ' + name);
      writeField(dense, key, value);
    }
    ref.fields = dense;
  }
  convert(head, 'pg');
  convert(effect, 'mi');
  convert(wizard.fields['ml.w'], 'qb');
  convert(wizard, 'ml');
  convert(fields['nf.i'], 'vn');
  convert(fields['nf.Jb'], 'll');
  convert(arc.get('battle:Lnf;'), 'nf');
  assert.deepEqual(arcanistsPosition(jvm, readField, {seat: 0, ticksRemaining: 240}), expected);
  assert.equal(readField(head.fields, 'pg.b'), wizard);
});

test('initializing a server bridge alone exposes no player position', {
  skip: available && process.env.FUNORB_PUBLIC_DIR ? false : 'Requires staged game assets',
}, async () => {
  const {createArcanistsEngine} = await import('../src/arcanists-engine.mjs');
  const assetDirectory = join(process.env.FUNORB_PUBLIC_DIR, 'game-assets/arcanistsmulti');
  const engine = await createArcanistsEngine({assetDirectory, gamepack, toolsDirectory});
  assert.equal(engine.observe({seat: 0, ticksRemaining: 500}), null);
});

test('room observations use an independent port, refresh the clock and discard stale replies', async t => {
  const {port1: worker, port2: simulation} = new MessageChannel();
  t.after(() => { worker.close(); simulation.close(); });
  const {read} = fixture();
  const room = {worker, state: {round: 4}, ticksRemaining: 100};
  const observe = createArcanistsRoomObserver(seat => seat === 0 ? room : null);
  const mainReplies = [];
  worker.on('message', data => mainReplies.push(data));
  assert.equal(await observe({seat: 1}), null);
  assert.equal(await observe({seat: -1}), null);
  const ask = async change => {
    const request = once(simulation, 'message');
    const first = observe({seat: 0});
    assert.equal(await observe({seat: 0}), null);
    const [query] = await request;
    assert.equal(query.observe.ticksRemaining, room.ticksRemaining);
    change();
    replyArcanistsPosition({observe: ({seat, ticksRemaining}) => read(seat, ticksRemaining)}, query);
    return first;
  };
  assert.deepEqual(await ask(() => { room.ticksRemaining = 96; }), read(0, 96));
  // A move can change the position without changing the round number.
  assert.equal(await ask(() => { room.state = {round: 4}; }), null);
  assert.equal(await ask(() => { room.state = {round: 5}; }), null);
  assert.equal(await ask(() => { room.ticksRemaining = 0; }), null);
  assert.equal(await observe({seat: 0}), null);
  assert.deepEqual(mainReplies, []);
});

test('a failed observation is isolated from the worker and the next request can succeed', async t => {
  const {port1: worker, port2: simulation} = new MessageChannel();
  t.after(() => { worker.close(); simulation.close(); });
  const state = {round: 4};
  const observe = createArcanistsRoomObserver(() => ({state, worker, ticksRemaining: 150}));
  simulation.once('message', request => replyArcanistsPosition({
    observe() { throw new Error('Invalid terrain'); },
  }, request));
  await assert.rejects(observe({seat: 0}), /Invalid terrain/);
  simulation.once('message', request => replyArcanistsPosition({observe: () => ({seat: 0, round: 4})}, request));
  assert.deepEqual(await observe({seat: 0}), {seat: 0, round: 4, ticksRemaining: 150});
});

test('a dormant or closed room offers no position and sends no inspection packets', {
  skip: available && process.env.FUNORB_PUBLIC_DIR ? false : 'Requires staged game assets',
}, async () => {
  const {createArcanistsMatch} = await import('../src/arcanists-match.mjs');
  const assetDirectory = join(process.env.FUNORB_PUBLIC_DIR, 'game-assets/arcanistsmulti');
  const messages = [];
  const room = createArcanistsMatch({
    members: [{accountName: 'First'}, {accountName: 'Second'}], options: [0, 3, 0],
    send: (_, opcode) => messages.push(opcode),
  }, null, null, {assetDirectory, gamepack, toolsDirectory});
  assert.equal(await room.observe({seat: 0}), null);
  assert.deepEqual(messages, []);
  room.close();
  assert.equal(await room.observe({seat: 1}), null);
  assert.deepEqual(messages, [59, 59]);
});

test('the real idle simulation worker replies to inspection without posting a game step', {
  skip: available && process.env.FUNORB_PUBLIC_DIR ? false : 'Requires staged game assets',
  timeout: 30000,
}, async t => {
  const assetDirectory = join(process.env.FUNORB_PUBLIC_DIR, 'game-assets/arcanistsmulti');
  const worker = new Worker(new URL('../src/arcanists-engine.mjs', import.meta.url), {
    workerData: {arcanists: {assetDirectory, gamepack, toolsDirectory}},
  });
  const {port1, port2} = new MessageChannel();
  t.after(async () => { port1.close(); port2.close(); await worker.terminate(); });
  const mainReplies = [];
  worker.on('message', value => mainReplies.push(value));
  worker.postMessage({observe: {seat: 0, ticksRemaining: 500}, reply: port2}, [port2]);
  const [response] = await once(port1, 'message', {signal: AbortSignal.timeout(25000)});
  assert.deepEqual(response, {position: null});
  assert.deepEqual(mainReplies, []);
});
