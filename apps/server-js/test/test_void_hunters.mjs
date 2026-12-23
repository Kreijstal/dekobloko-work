import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createVoidHuntersEngine} from '../src/void-hunters-engine.mjs';
import {gameChunks, leaveAction, readAction, serverTick} from '../src/void-hunters-packets.mjs';

const gamepack = process.env.VOID_HUNTERS_GAMEPACK || path.resolve(import.meta.dirname, '../../../.work/gamepacks/voidhunters.jar');
const toolsDirectory = process.env.JAVA_TOOLS_DIR || path.resolve(import.meta.dirname, '../../../../java-tools');
const engineAvailable = existsSync(gamepack) && existsSync(path.join(toolsDirectory, 'src/core/jvm.js'));
const decode = s => Buffer.from(s, 'base64');
// Original PlayerAction.writeState with player IDs disabled and enabled.
const ready = decode('AABkkAAAABAAAAAAAAAAAAAA');
const movement = decode('AABlAASAAADIf///gwA=');
const vote = decode('AABlAASAAADIf///g0AAAAAIAAAAGA==');

test('Void Hunters validates room seats, event sizes, order types and native player-ID insertion', () => {
  assert.deepEqual(readAction(ready, 1), {tick: 100, ready: true});
  assert.equal(readAction(ready, 0), null);
  assert.deepEqual(readAction(movement, 1).packet, decode('AABlCABIAAAMh///+DA='));
  assert.deepEqual(readAction(vote, 1).packet, decode('AABlCABIAAAMh///+DQAAAAAgAAAAYA='));
  assert.notDeepEqual(readAction(vote, 0).packet, readAction(vote, 1).packet);
  for (const packet of [movement, vote, ready]) {
    for (let i = 0; i < packet.length; i++) assert.equal(readAction(packet.subarray(0, i), 1), null);
    assert.equal(readAction(Buffer.concat([packet, Buffer.of(0)]), 1), null);
  }
  const invalid = Buffer.from(vote);
  invalid[16] = 255;
  assert.equal(readAction(invalid, 1), null);
  assert.equal(readAction(leaveAction(20, 1), 1), null);
});

test('Void Hunters checks native blueprint component types and socket order before relay', () => {
  const valid = decode('AABlAASAAADIf///g0AAAAAEFEAAAAADDR0=');
  assert.deepEqual(readAction(valid, 1).packet, decode('AABlCABIAAAMh///+DQAAAAAQUQAAAAAMNHQ'));
  for (const invalid of ['AABlAASAAADIf///g0AAAAAEFEAAAAADDQ0=', // Repeated socket.
    'AABlAASAAADIf///g0AAAAAEDEAAAAAw2g==', // Socket beyond the chassis.
    'AABlAASAAADIf///g0AAAAAEDGAAAAAAwOA=']) { // Unknown component.
    assert.equal(readAction(decode(invalid), 1), null);
  }
});

test('Void Hunters Java client replays three modes, votes, live inputs, departures and spectator snapshots', {
  timeout: 180000, skip: !engineAvailable || spawnSync('javac', ['-version']).status !== 0,
}, async t => {
  const temp = mkdtempSync(path.join(tmpdir(), 'void-hunters-replay-'));
  t.after(() => rmSync(temp, {recursive: true, force: true}));
  const classpath = [temp, gamepack, path.resolve(import.meta.dirname, '../../../lib/dekobloko-stubs.jar')].join(path.delimiter);
  const compile = spawnSync('javac', ['--release', '8', '-cp', classpath, '-d', temp,
    path.join(import.meta.dirname, 'VoidHuntersReplayProbe.java')]);
  assert.equal(compile.status, 0, String(compile.stderr));
  const engine = await createVoidHuntersEngine({gamepack, toolsDirectory});
  for (const mode of [0, 1, 2]) {
    const records = [];
    let checks = 0;
    function send(opcode, packet) {
      records.push(Buffer.of(opcode, packet.length >>> 8, packet.length), packet);
      if (opcode === 69) checks++;
    }
    const match = {names: ['Home', 'Away', 'Third'], mode, seed: 12345};
    const initial = await engine(match);
    assert.equal(initial.phase, mode === 2 ? 5 : 0);
    for (const chunk of gameChunks(match, 0)) send(57, chunk);
    send(69, serverTick(initial, true));
    const actions = [readAction(vote, 1).packet, readAction(movement, 0).packet];
    for (const packet of actions) send(68, packet);
    const middle = await engine({ticks: 110, events: actions, snapshot: true});
    assert.equal(middle.phase, mode === 2 ? 5 : 1);
    send(69, serverTick(middle));
    for (const chunk of gameChunks(match, -1, middle.snapshot)) send(58, chunk);
    send(69, serverTick(middle, true));
    const departure = leaveAction(113, 2);
    send(68, departure);
    const last = await engine({ticks: 20, events: [departure]});
    send(69, serverTick(last));
    if (mode === 0) {
      // Continue through the votes and team selection into live play.
      const active = await engine({ticks: 3100, snapshot: true});
      assert.equal(active.phase, 5);
      send(69, serverTick(active));
      for (const chunk of gameChunks(match, -1, active.snapshot)) send(58, chunk);
      send(69, serverTick(active, true));
      for (let group = 0; group < 6; group++) {
        const events = [];
        for (let i = 0; i < 10; i++) {
          const action = Buffer.from(movement);
          action.writeUIntBE(active.tick + group * 10 + i, 0, 3);
          for (const seat of [0, 1]) {
            const {packet} = readAction(action, seat);
            events.push(packet);
            send(68, packet);
          }
        }
        send(69, serverTick(await engine({ticks: 10, events})));
      }
    }
    const native = spawnSync('java', ['-Djava.awt.headless=true', '-cp', classpath, 'VoidHuntersReplayProbe'],
      {input: Buffer.concat(records)});
    assert.equal(native.status, 0, 'Mode ' + mode + ' ' + String(native.stderr));
    assert.equal(+native.stdout, checks);
  }
});
