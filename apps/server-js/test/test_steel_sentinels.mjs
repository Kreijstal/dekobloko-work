import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createSteelEngine, terrainFiles} from '../src/steel-sentinels-engine.mjs';
import {steelCommand, steelOpening} from '../src/steel-sentinels-service.mjs';

const gamepack = process.env.STEEL_SENTINELS_GAMEPACK || path.resolve(import.meta.dirname, '../../../.work/gamepacks/steelsentinels.jar');
const toolsDirectory = process.env.JAVA_TOOLS_DIR || path.resolve(import.meta.dirname, '../../../../java-tools');
const assetDirectory = path.resolve(process.env.FUNORB_PUBLIC_DIR || path.resolve(import.meta.dirname, '../../../../blank-github-cloner/public'), 'game-assets/steelsentinels');
const available = existsSync(gamepack) && existsSync(path.join(toolsDirectory, 'src/core/jvm.js')) && existsSync(assetDirectory);
const int = n => { const bytes = Buffer.alloc(4); bytes.writeInt32BE(n); return bytes; };
const action = (type, slot, tick) => Buffer.concat([Buffer.of(type, slot), int(tick), int(0), int(0), int(0)]);

test('Steel Sentinels binds commands to a seat and rejects stale, invalid and server-only events', () => {
  const check = packet => steelCommand(packet, 1, [0, 13], 2, 20);
  assert.deepEqual(check(action(6, -1, 21)), [1, 6, -1, 21, 0, 0, 0]);
  assert.ok(check(action(0, 13, 520)));
  for (const packet of [Buffer.alloc(1), action(10, 0, 25), action(0, 3, 25), action(6, -2, 25),
    action(5, 2, 33), action(3, 0, 20), action(3, 0, 521)]) assert.equal(check(packet), undefined);
});

test('Steel Sentinels Java client replays all maps, live commands, spectator catch-up and match completion', {
  timeout: 120000, skip: !available || spawnSync('javac', ['-version']).status !== 0,
}, async t => {
  const temp = mkdtempSync(path.join(tmpdir(), 'steel-replay-'));
  t.after(() => rmSync(temp, {recursive: true, force: true}));
  const classpath = [temp, gamepack, path.resolve(import.meta.dirname, '../../../lib/dekobloko-stubs.jar')].join(path.delimiter);
  const compile = spawnSync('javac', ['--release', '8', '-cp', classpath, '-d', temp,
    path.join(import.meta.dirname, 'SteelSentinelsReplayProbe.java')]);
  assert.equal(compile.status, 0, String(compile.stderr));
  const engine = await createSteelEngine({gamepack, toolsDirectory, assetDirectory});
  for (const map of [4, 5, 0, 1, 2, 3]) {
    const groups = [[0], [], [2], [], [1, 4], [0]][map];
    const records = [Buffer.of(groups.length)];
    for (const group of groups) {
      const files = terrainFiles(assetDirectory, group);
      records.push(Buffer.of(group, files.length));
      for (const file of files) records.push(int(file.length), file);
    }
    const send = (opcode, payload) => records.push(Buffer.of(opcode, payload.length >>> 8, payload.length), payload);
    const clock = result => send(71, Buffer.concat([int(result.tick), int(result.checksum), int(result.tick)]));
    const game = {names: ['Home', 'Away'], seed: 12560 + map, speed: map % 2, mode: [0, 1, 0, 0, 1, 3][map],
      tier: map % 3, designs: [Buffer.of(255), Buffer.of(0)]};
    const initial = await engine(game);
    game.designs = initial.designs;
    assert.equal(game.designs[0][0], 55);
    send(57, steelOpening(game, 0, 0));
    clock(initial);
    const move = action(6, 1, 600);
    const event = steelCommand(move, 0, initial.slots[0], 2, 500);
    clock(await engine({ticks: 500}));
    send(69, Buffer.of(0, ...move));
    const middle = await engine({ticks: 1000, events: [event]});
    clock(middle);
    send(58, steelOpening(game, -1, middle.tick));
    send(69, Buffer.of(0, ...move));
    clock(middle);
    const events = [];
    for (const seat of map === 5 ? [0, 1] : [1]) {
      send(76, Buffer.of(seat, ...int(1502)));
      events.push([seat, 10, 0, 1502, 0, 0, 0]);
    }
    const last = await engine({ticks: 10, events});
    assert.ok(last.ended, 'Map ' + map + ' did not finish');
    clock(last);
    send(62, int(last.tick));
    const probe = spawnSync('java', ['-Djava.awt.headless=true', '-cp', classpath, 'SteelSentinelsReplayProbe'],
      {input: Buffer.concat(records), timeout: 30000});
    assert.equal(probe.status, 0, 'Map ' + map + ' ' + (probe.error || probe.stderr));
    assert.equal(String(probe.stdout).trim(), 'ok');
  }
});
