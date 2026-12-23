import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createFridgeEngine} from '../src/bachelor-fridge-engine.mjs';
import {createFridgeProfiles, encodeCreature, fridgeCatalog, starterCreature} from '../src/bachelor-fridge-profile.mjs';
import {fridgeOrders, fridgeResult} from '../src/bachelor-fridge-service.mjs';

const gamepack = process.env.BACHELOR_FRIDGE_GAMEPACK || path.resolve(import.meta.dirname, '../../../.work/gamepacks/bachelorfridge.jar');
const toolsDirectory = process.env.JAVA_TOOLS_DIR || path.resolve(import.meta.dirname, '../../../../java-tools');
const assetDirectory = path.resolve(process.env.FUNORB_PUBLIC_DIR || path.resolve(import.meta.dirname, '../../../../blank-github-cloner/public'), 'game-assets/bachelorfridge');
const assets = existsSync(path.join(assetDirectory, '16-0.bin'));
const available = assets && existsSync(gamepack) && existsSync(path.join(toolsDirectory, 'src/core/jvm.js'));
const short = n => Buffer.of(n >> 8, n);
const int = n => Buffer.of(n >> 24, n >> 16, n >> 8, n);
const packet = bytes => Buffer.concat([short(bytes.length), bytes]);

function exerciseProfile() {
  const values = new Map(), player = {playerId: 5n};
  const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
  let reply;
  const create = () => createFridgeProfiles({storage, send(p, opcode, data) { reply = data; }}, assetDirectory);
  let service = create();
  const send = (opcode, ...bytes) => service.handle(player, opcode, Buffer.from(bytes));
  send(64);
  const initial = reply;
  send(80, 2, 0, 1, 0, 2);
  assert.equal(reply[0], 0);
  assert.equal(service.get(player).money, 500);
  send(80, 1, 0, 2);
  assert.equal(reply[0], 1);
  const pet = encodeCreature(starterCreature(0, 123));
  send(90, ...pet, 0, 1, 3);
  assert.equal(service.get(player).live.length, 0);
  send(90, ...pet, 0, 2, 3);
  send(90, ...pet, 0, 2, 3);
  send(81, 6, 0, 7);
  assert.equal(service.get(player).stock[6], 1);
  send(81, 6, 0, 1);
  send(89, ...pet, 6, 0, 1, 3, 0, 1);
  send(88, ...pet, 0, 0, 0, 1, 14, 255, 255);
  assert.equal(service.get(player).live[0].moves[2], -1);
  send(88, ...pet, 0, 0, 0, 1, 3, 255, 255);
  send(85, ...pet, 0, 3);
  send(94, 10);
  send(79);
  service = create();
  assert.equal(service.get({playerId: 6n}).money, 500);
  assert.equal(service.get(player).live.length, 0);
  assert.equal(service.get(player).freezer[3].mask, 5);
  send(64);
  const saved = reply;
  send(91, 4, ...pet);
  assert.equal(service.get(player).live.length, 0);
  send(91, 3, ...pet);
  assert.equal(service.get(player).live[0].key, 123);
  send(92, ...pet);
  assert.equal(service.get(player).live.length, 0);
  return [initial, saved];
}

test('Bachelor Fridge saves inventory, hatches, unlocked moves and freezer slots per account', {skip: !assets}, exerciseProfile);

test('Bachelor Fridge rejects malformed orders, duplicate actors, stale turns and other seats', () => {
  const parse = bytes => fridgeOrders(Buffer.from(bytes), 1, 3, 2);
  const walk = [2, 0, 0, 32, 11], empty = Array(6).fill(255);
  assert.deepEqual(parse([3, ...walk, ...empty]), [1, 0, 2, 0, 3, 1, 0, 0]);
  assert.deepEqual(parse([3, 4, 0, 93, 32, 1, 3, 0, ...empty]), [1, 0, 4, 93, 0, 1, 3, 0]);
  for (const data of [[2, ...walk, ...empty], [3, ...walk, ...walk, ...empty.slice(1)], [3, 2, 0, 0, 0, 11, ...empty],
    [3, ...walk, ...empty, 255], [3, ...empty], [3, ...empty, 4, 0, 93, 32, 0]]) assert.equal(parse(data), undefined);
});

test('Bachelor Fridge original client decodes profiles and replays all three arena modes with matching checksums', {
  timeout: 90000, skip: !available || spawnSync('javac', ['-version']).status !== 0,
}, async t => {
  const temp = mkdtempSync(path.join(tmpdir(), 'bachelor-fridge-'));
  t.after(() => rmSync(temp, {recursive: true, force: true}));
  const classpath = [temp, gamepack, path.resolve(import.meta.dirname, '../../../lib/dekobloko-stubs.jar')].join(path.delimiter);
  const compile = spawnSync('javac', ['--release', '8', '-cp', classpath, '-d', temp,
    path.join(import.meta.dirname, 'BachelorFridgeReplayProbe.java')]);
  assert.equal(compile.status, 0, String(compile.stderr));
  const engine = await createFridgeEngine({gamepack, toolsDirectory, assetDirectory});
  const records = [...fridgeCatalog(assetDirectory).map(f => short(f.price)), ...exerciseProfile().map(packet)];
  for (const mode of [1, 2, 3]) {
    const count = mode + 1, size = mode === 3 ? 6 : mode + 2;
    const names = Array.from({length: count}, (_, i) => 'Player' + i);
    const teams = names.map((_, seat) => Buffer.concat(Array.from({length: 7}, (_, i) =>
      encodeCreature(i < size ? starterCreature(i, seat * 10 + i) : null))));
    records.push(Buffer.of(count, size, mode));
    const opening = await engine({names, settings: [0, mode - 1, size, mode, 0]});
    let state = await engine({teams});
    records.push(packet(opening.data), int(opening.checksum), packet(state.data), int(state.checksum));
    for (let turn = 2; turn <= 7; turn++) {
      const orders = turn === 3 ? [] : [0, 0, 2, 0, 3, 1, 0, 0, 1, 0, 2, 0, 1, 1, 0, 0];
      state = await engine({orders});
      assert.equal(state.turn, turn);
      records.push(packet(state.data), int(state.checksum), Buffer.of(state.alternate, state.owner, state.control), packet(state.snapshot));
    }
    records.push(packet(fridgeResult(0, state.stats)));
  }
  const result = spawnSync('java', ['-Djava.awt.headless=true', '-cp', classpath, 'BachelorFridgeReplayProbe', assetDirectory],
    {input: Buffer.concat(records), timeout: 15000});
  assert.equal(result.status, 0, String(result.stderr));
});
