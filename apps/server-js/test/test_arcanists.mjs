import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {createArcanistsEngine} from '../src/arcanists-engine.mjs';
import {arcanistsLoadout, createArcanistsProfiles, wandCosts} from '../src/arcanists-profile.mjs';
import packets from '../src/packets.js';

const gamepack = process.env.ARCANISTS_GAMEPACK ||
  path.join(import.meta.dirname, '../../../.work/gamepacks/arcanistsmulti.jar');
const toolsDirectory = path.resolve(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools'));
const sources = path.resolve(process.env.FUNORB_DECOMPILED_DIR || path.join(import.meta.dirname, '../../../../funorb-decompiled'),
  'games/arcanistsmulti');
const spells = [0, 2, 4, 6, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

async function openBattle(step, theme) {
  const seats = 2 + theme % 5;
  const teams = Number(seats === 4 || seats === 6);
  const names = Array.from({length: seats}, (_, i) => 'Test' + i);
  const outfits = names.flatMap(() => [...Array(18).fill(0), ...spells]);
  const prestige = Array(seats).fill(0);
  if (seats === 2) prestige[0] = theme === 0 ? 6 : 7;
  const input = [5, theme, teams, -67282901 + theme, 1, 1500, ...outfits, ...prestige];
  await step({opcode: 57, names, input});
  return {seats, names, input, prestige};
}

async function playTurn(step, turn, seats) {
  const {current, round} = await step({opcode: 61, input: [0]});
  assert.equal(current, (turn + 1) % seats);
  const move = [current, turn + 1, 0, 1, 0, 158, 1, 0];
  assert.equal((await step({opcode: 63, input: move})).accepted, 1);
  await step({opcode: 64, input: []});
  assert.equal((await step({opcode: 65, input: [0]})).over, 0);
  const result = await step({opcode: 66, input: []});
  assert.equal(result.round, turn + 1);
  return {round, move, result};
}

// Five two-player sessions, stripped to seeds, action bodies, checksums and
// results. No account IDs, player names, chat or transport headers.
test('recorded Arcanists turns match all five games including timed bombs', {
  timeout: 420000, skip: !process.env.FUNORB_PUBLIC_DIR || !existsSync(gamepack),
}, async t => {
  const games = JSON.parse(readFileSync(new URL('./arcanists-turns.json', import.meta.url)));
  const assetDirectory = path.join(process.env.FUNORB_PUBLIC_DIR, 'game-assets/arcanistsmulti');
  const step = await createArcanistsEngine({assetDirectory, gamepack, toolsDirectory});
  const gear = [0,102,153,0,102,153,255,153,0,255,253,253,9,1,4,4,0,35,
    0,1,2,4,6,7,10,11,12,13,14,15,18,19,20,21,
    0,102,153,255,0,0,0,204,204,198,138,72,0,28,7,1,5,24, ...spells];
  let checks = 0;
  const bombs = [];
  for (const {map, seed, turns} of games) {
    await step({opcode: 57, names: ['A', 'B'], input: [0, map, 0, seed, 1, 1000, ...gear, 0, 0]});
    for (const [round, turn] of turns.entries()) {
      const label = 'seed ' + seed + ', round ' + round;
      let state = await step({opcode: 61, input: [0]});
      if (round < 3) {
        const pos = step.observe({seat: state.current, ticksRemaining: 6000});
        assert.equal(pos.openingRestricted, round < 2, label);
        if (round < 2) {
          const attack = [state.current, 650, 400, -1000, 0, 12, 20, 0];
          assert.equal((await step({opcode: 63, input: attack})).accepted, 0, label);
        }
      }
      for (const hex of turn.actions) {
        const b = Buffer.from(hex, 'hex');
        const input = [b.readUInt16BE(), ...[2,4,6,8].map(i => b.readInt16BE(i)), b[10], b[11], 0];
        state = await step({opcode: 63, input});
        assert.equal(state.accepted, 1, label + ' ' + hex);
        if ([15, 19].includes(b[10])) bombs.push(state.animationTicks);
      }
      if (!state.over) {
        await step({opcode: 64, input: []});
        state = await step({opcode: 65, input: [0]});
      }
      if (turn.winner != null) {
        assert.equal(state.over, 1, label);
        assert.equal(state.current, turn.winner, label);
      } else {
        const result = await step({opcode: 66, input: []});
        assert.equal(result.checksum, turn.checksum, label);
        checks++;
      }
    }
  }
  t.diagnostic('Matched ' + checks + ' checksums. Bomb ticks ' + bombs.join(', '));
  assert.equal(checks, 74);
  assert.deepEqual(bombs, [343, 310, 295, 294]);
});

test('Arcanists preserves colors, bounds sprite indices and supplies the starter spells', () => {
  const appearance = Buffer.of(...Buffer.alloc(12, 255), 63, 64, 12, 64, 71, 0);
  const outfit = arcanistsLoadout(Buffer.of(...appearance, ...Buffer.alloc(16, 255)));
  assert.deepEqual(outfit, Buffer.of(...Buffer.alloc(12, 255), 63, 0, 12, 0, 71, 0, ...spells));
  outfit[33] = 255;
  assert.deepEqual(arcanistsLoadout(outfit), outfit);
});

test('Arcanists matches the native engine for all ten arena options and two to six seats', {
  timeout: 240000,
  skip: !process.env.FUNORB_PUBLIC_DIR || !existsSync(gamepack),
}, async () => {
  const assetDirectory = path.join(process.env.FUNORB_PUBLIC_DIR, 'game-assets/arcanistsmulti');
  const step = await createArcanistsEngine({assetDirectory, gamepack, toolsDirectory});
  // Native nf.o(4) immediately after nf.c(-1), using the original compressed
  // archive with one rightward movement tick per turn. The final row is Random.
  const checksums = [
    [214146304, 214392184, 214300416, 214365320],
    [564425098, 564449554, 564818314, 564850450],
    [243346436, 243420284, 244010228, 244157804],
    [365848367, 365971367, 366052183, 366115079],
    [1121821628, 1121921972, 1121914684, 1122149044],
    [184033507, 184075923, 184138267, 184838041],
    [127310139, 127863219, 128047659, 127901087],
    [667361329, 667582633, 667759193, 667833041],
    [636926993, 638770493, 638659269, 638340173],
    [604376244, 604472420, 605109212, 605292428],
  ];
  for (const [theme, expected] of checksums.entries()) {
    const {seats, prestige} = await openBattle(step, theme);
    for (const [turn, checksum] of expected.entries()) {
      const {result} = await playTurn(step, turn, seats);
      assert.equal(result.checksum, checksum, 'arena ' + theme + ', turn ' + turn);
    }
    if (seats === 2) {
      // The short game's single wand survives at 250 * prestige == mean Elo.
      await step({opcode: 61, input: [0]});
      await step({opcode: 64, input: []});
      const result = await step({opcode: 65, input: [2]});
      assert.equal(result.over, 1);
      assert.equal(result.current, 0);
      assert.deepEqual(result.awards, [prestige[0] === 6 ? 1 : 0, 0]);
    }
  }
});

const canCompileClient = process.env.FUNORB_PUBLIC_DIR && existsSync(sources) &&
  spawnSync('javac', ['-version']).status === 0;

async function compileClient(t, online) {
  const {createGameLauncher} = await import('../../launcher/browser-loader/loader.mjs');
  const launcher = createGameLauncher({game: {internalName: 'arcanistsmulti'}, online});
  const dir = mkdtempSync(path.join(os.tmpdir(), 'arcanists-client-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const files = readdirSync(sources).filter(file => file.endsWith('.java')).map(file => {
    const source = readFileSync(path.join(sources, file), 'utf8');
    const output = path.join(dir, file);
    writeFileSync(output, launcher.patchSource(source, 'games/arcanistsmulti/' + file));
    return output;
  });
  const classpath = [dir, path.join(import.meta.dirname, '../../../lib/dekobloko-stubs.jar')].join(path.delimiter);
  const probes = ['ArcanistsClientProbe.java'];
  if (!online) probes.push('ArcanistsComputerProbe.java');
  execFileSync('javac', ['--release', '8', '-cp', classpath, '-d', dir, ...files,
    ...probes.map(file => path.join(import.meta.dirname, file))], {timeout: 60000});
  const assetDirectory = path.join(process.env.FUNORB_PUBLIC_DIR, 'game-assets/arcanistsmulti');
  return {classpath, assetDirectory};
}

test('Arcanists computer players spawn as wizards and take turns in play and spectator mode', {
  timeout: 120000, skip: !canCompileClient,
}, async t => {
  const {classpath, assetDirectory} = await compileClient(t);
  execFileSync('java', ['-Djava.awt.headless=true', '-cp', classpath, 'ArcanistsComputerProbe', assetDirectory],
    {timeout: 50000});
});

test('Arcanists launcher agrees with the server past the late-game threshold in duels and teams', {
  timeout: 240000, skip: !canCompileClient || !existsSync(gamepack),
}, async t => {
  const {classpath, assetDirectory} = await compileClient(t, {connect() {}, loginModulus: '12345'});
  const step = await createArcanistsEngine({assetDirectory, gamepack, toolsDirectory});
  // Late-game terrain effects begin at ten turns per player on these maps.
  for (const [theme, turns] of [[0, 32], [2, 46]]) {
    const {seats, names, input} = await openBattle(step, theme);
    const replay = [], expected = [];
    for (let turn = 0; turn < turns; turn++) {
      const {round, move, result} = await playTurn(step, turn, seats);
      const action = new packets.PacketBuilder().u32(round);
      for (const value of move.slice(0, 5)) action.u16(value);
      const bytes = action.u8(move[5]).u8(move[6]).finish();
      const checksum = new packets.PacketBuilder().u32(result.checksum).finish();
      replay.push('61', '', '63', bytes.toString('base64'), '64', '', '65', Buffer.of(0).toString('base64'),
        '66', checksum.toString('base64'));
      expected.push([result.round, result.current, result.checksum].join(' '));
    }
    const output = execFileSync('java', ['-Djava.awt.headless=true', '-cp', classpath, 'ArcanistsClientProbe',
      assetDirectory, names.join(','), input.join(' '), ...replay], {encoding: 'utf8', timeout: 30000});
    assert.deepEqual(output.trim().split(/\r?\n/), expected, 'arena ' + theme);
  }
});

function accountFixture() {
  const values = new Map();
  const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
  const player = {playerId: 3n};
  const packets = [];
  const reload = () => createArcanistsProfiles({storage, send(recipient, opcode, payload) {
    assert.equal(recipient.playerId, player.playerId);
    assert.equal(opcode, 74);
    packets.push(payload);
  }});
  return {player, reload, packets};
}

test('Arcanists checks prices, parent books, repeat purchases and the prestige limit across reloads', () => {
  const {player, reload, packets} = accountFixture();
  let accounts = reload();
  const buy = id => accounts.handle(player, 66, Buffer.of(id));
  accounts.award([player, {playerId: 4n}], [5, 5], 2);
  assert.equal(accounts.get({playerId: 4n}).earned, 0);
  buy(3);
  buy(58);
  buy(255);
  assert.equal(accounts.get(player).purchases, 0n);
  buy(2);
  buy(2);
  buy(3);
  assert.equal(accounts.get(player).purchases, 4n);
  accounts.award([player], [2], 0);
  buy(3);
  accounts.handle(player, 68);
  assert.deepEqual(accounts.get(player), {earned: 7, purchases: 12n, prestige: 0});
  assert.equal(wandCosts.reduce((sum, cost) => sum + cost), 153);
  accounts.award([player], [146], 0);
  for (let id = 0; id < 58; id++) buy(id);
  accounts = reload();
  accounts.handle({...player}, 65);
  assert.deepEqual(packets.at(-1), Buffer.from('009903ffffffffffffff00', 'hex'));
  assert.equal(accounts.get(player).purchases, (1n << 58n) - 1n);
  for (let prestige = 1; prestige <= 10; prestige++) {
    accounts.handle(player, 68);
    assert.deepEqual(reload().get(player), {earned: 0, purchases: 0n, prestige});
    accounts.award([player], [153], 0);
  }
  accounts.handle(player, 68);
  assert.deepEqual(reload().get(player), {earned: 153, purchases: 0n, prestige: 10});
});

test('Arcanists revalidates the equipped spells after purchases and prestige', () => {
  const {player, reload} = accountFixture();
  const accounts = reload();
  const equip = (...ids) => accounts.handle(player, 64, Buffer.of(...Buffer.alloc(18), ...ids, ...Buffer.alloc(16 - ids.length, 255)));
  const selected = () => [...accounts.loadout(player).subarray(18)].filter(id => id !== 255);
  equip(3, 10, 0, 0, 12, 22, 24, 25, 34, 108, 120, 155);
  assert.deepEqual(selected(), [0, 10, 12]);
  accounts.award([player], [153], 0);
  for (const id of [0, 2, 3, 8, 50, 57]) accounts.handle(player, 66, Buffer.of(id));
  assert.deepEqual(selected(), [0, 10, 12, 24, 25]);
  equip(34, 25, 24, 26, 28, 30, 12, 13, 14, 15, 16, 22, 23);
  assert.deepEqual(selected(), [12, 13, 14, 15, 16, 22, 24, 25, 26, 28, 30, 34]);
  equip(96, 98, 100, 102, 104, 106, 107, 108, 109);
  assert.deepEqual(selected(), [96, 98, 100, 102, 104, 107]);
  accounts.handle(player, 68);
  assert.deepEqual(selected(), [108, 109]);
  equip(24, 25, 34);
  assert.deepEqual(selected(), spells);
});
