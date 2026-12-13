import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {createArcanistsEngine} from '../src/arcanists-engine.mjs';
import {arcanistsLoadout, createArcanistsProfiles, wandCosts} from '../src/arcanists-profile.mjs';

const gamepack = process.env.ARCANISTS_GAMEPACK ||
  path.join(import.meta.dirname, '../../../.work/gamepacks/arcanistsmulti.jar');
const toolsDirectory = path.resolve(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools'));
const spells = [0, 2, 4, 6, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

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
    const seats = 2 + theme % 5;
    const teams = Number(seats === 4 || seats === 6);
    const names = Array.from({length: seats}, (_, i) => 'Test' + i);
    const outfits = names.flatMap(() => [...Array(18).fill(0), ...spells]);
    const prestige = Array(seats).fill(0);
    if (seats === 2) prestige[0] = theme === 0 ? 6 : 7;
    await step({opcode: 57, names, input: [5, theme, teams, -67282901 + theme, 1, 1500, ...outfits, ...prestige]});
    for (const [turn, checksum] of expected.entries()) {
      const {current} = await step({opcode: 61, input: [0]});
      assert.equal(current, (turn + 1) % seats);
      const move = [current, turn + 1, 0, 1, 0, 158, 1, 0];
      assert.equal((await step({opcode: 63, input: move})).accepted, 1);
      await step({opcode: 64, input: []});
      assert.equal((await step({opcode: 65, input: [0]})).over, 0);
      const result = await step({opcode: 66, input: []});
      assert.equal(result.round, turn + 1);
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
