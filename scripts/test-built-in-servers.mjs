import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createBrowserGameServer} from '../apps/launcher/browser-loader/browser-game-server.mjs';
import {accountRecordCrc, localPlayerId} from '../apps/launcher/browser-loader/escape-account-service.mjs';

const boards = {
  '36cardtrick': [7, 8], aceofskies: [0, 1], bouncedown: [13], confined: [0, 1], crazycrystals: [0, 1],
  drphlogistonsavestheearth: [21], fleacircus: [40], geoblox: [22], holdtheline: [32, 33, 34, 35],
  hostilespawn_vengeance: [1, 3], lexicominos: [9], minerdisturbance: [6, 7], monkeypuzzle2: [41],
  orbdefence: [0, 1, 2, 3, 4, 5], pixelate: [0], pool: [0, 1], solknight: [15], starcannon: [1],
  stellarshard: [5], sumoblitz: [0, 1], terraphoenix: [23], tombracer: [0, 1, 2, 3, 4, 5, 6, 7, 8],
  torchallenge: [31], torquing: [11], trackcontroller: [10], transmogrify: [29], vertigo2: [0],
  wizardrun: [2], zombiedawn: [42, 43],
};
const lobbies = ['arcanistsmulti', 'armiesofgielinor', 'bachelorfridge', 'brickabrac', 'chess', 'dekobloko',
  'kickabout', 'pixelate', 'pool', 'shatteredplans', 'steelsentinels', 'tetralink', 'tombracer',
  'vertigo2', 'virogrid', 'voidhunters', 'zombiedawnmulti'];

function checksum(bytes) {
  const result = Buffer.from([...bytes, 0, 0, 0, 0]);
  result.writeUInt32BE(accountRecordCrc(bytes), bytes.length);
  return result;
}

function client(internalName, records = new Map(), name = 'Alice', configure) {
  const storage = {getItem: key => records.get(key) ?? null, setItem: (key, value) => records.set(key, value)};
  const server = createBrowserGameServer({game: {internalName}, storage});
  configure?.(server);
  const player = server.createSocket();
  player.accountName = name;
  player.playerId = localPlayerId(name);
  player.inboundIsaac = new server.Isaac([1, 2, 3, 4]);
  const cipher = new server.Isaac([1, 2, 3, 4]);
  player.outboundIsaac = {next: () => 0};
  return (opcode, ...body) => {
    for (const byte of [(opcode + cipher.next()) & 255, ...body]) {
      player.outgoing.push(byte);
      server.processAccountPackets(player);
    }
    assert.equal(player.outgoing.length, 0, internalName + ' client framing');
    return server.takeSocketChunks(player).map(chunk => Buffer.from(chunk));
  };
}

for (const [game, ids] of Object.entries(boards)) {
  test(game + ' restores each score board with the correct columns', () => {
    const records = new Map();
    const request = client(game, records);
    const values = id => game === 'holdtheline' ? [-id - 6, 1, 2, 3, id] :
      game === 'sumoblitz' ? [id + 1, 123] : game === 'pool' ? [-id - 1] : [id + 1];
    for (const id of ids) {
      const row = values(id);
      const submission = Buffer.alloc(24 + row.length * 4);
      submission.set([1, 0, 99, 0, id, 255, id ^ 255]);
      submission[23] = row.length;
      row.forEach((value, i) => submission.writeInt32BE(value, 24 + i * 4));
      const body = checksum(submission);
      const [ack] = request(3, body.length, ...body);
      assert.equal(ack.readBigUInt64BE(6), 1n);
      body[body.length - 1] ^= 1;
      assert.equal(request(3, body.length, ...body)[0].readBigUInt64BE(6), 0n);
    }
    const restored = client(game, records, 'ALICE');
    for (const id of ids) {
      const expected = values(id);
      const [table] = restored(3, 5, 0, 0, id, 10, expected.length);
      assert.deepEqual([...table.subarray(3, 9)], [0, 0, id, 1, 1, 0]);
      assert.deepEqual(expected.map((_, i) => table.readInt32BE(17 + 4 * i)), expected);
    }
  });
}

for (const game of lobbies) {
  test(game + ' local lobby supports ratings, chat, rankings, exit and re-entry', () => {
    const request = client(game);
    const text = [4, 0xe7, 0xbc]; // Huffman-encoded "test"
    const chat = () => request(12, 4, 0, ...text);
    const id = Buffer.alloc(8);
    id.writeBigUInt64BE(localPlayerId('Alice'));
    const sender = [0, 0, ...id, 0, ...Buffer.from('Alice'), 0];
    assert.deepEqual(chat(), []);
    const packets = request(9);
    const entry = packets.slice(0, -2);
    assert.deepEqual(entry[0], Buffer.of(14));
    const identity = game === 'dekobloko' ? [] : [Buffer.of(10, 9, 23, ...id)];
    assert.deepEqual(entry.slice(1, -2), identity);
    const [personal, row] = entry.slice(-2);
    assert.deepEqual(personal, Buffer.of(10, 4, 22, 5, 220, 0));
    assert.deepEqual(row.subarray(0, 11), Buffer.of(10, 31, 5, ...id));
    assert.equal(row.toString('ascii', 11, 16), 'Alice');
    assert.equal(row.readUInt16BE(row.length - 5), personal.readUInt16BE(3));
    assert.deepEqual(chat(), [Buffer.of(11, sender.length + text.length, ...sender, ...text)]);
    assert.deepEqual(request(15, 3, 0, 0, 7), [Buffer.of(12, sender.length + 2, ...sender, 0, 7)]);
    assert.deepEqual(request(7, 0, 10), [Buffer.of(6, 0, 2, 0, 0)]);
    assert.deepEqual(request(10), [Buffer.of(15)]);
    assert.deepEqual(chat(), []);
    assert.deepEqual(request(9), packets);
    assert.deepEqual(request(11, 1, 0).map(frame => frame[0]), [15, 9]);
    assert.deepEqual(chat(), []);
    assert.deepEqual(request(0), [Buffer.of(0)]);
  });
}

test('local chat ignores room messages, invalid lengths and overflowing broadcasts', () => {
  const request = client('zombiedawnmulti');
  request(9);
  assert.deepEqual(request(12, 4, 1, 4, 0xe7, 0xbc), []);
  assert.deepEqual(request(15, 3, 1, 0, 7), []);
  assert.deepEqual(request(15, 2, 0, 0), []);
  assert.deepEqual(request(12, 2, 0, 0), []);
  assert.deepEqual(request(12, 3, 0, 81, 1), []);
  assert.deepEqual(request(12, 255, 0, 80, ...new Uint8Array(253)), []);
  assert.deepEqual(request(0), [Buffer.of(0)]);
});

test('older personal score histories migrate to the matching board only', () => {
  const scores = [{variant: 1, values: [27]}, {variant: 2, values: [80]}, {variant: 1, values: [18]}];
  const records = new Map([['funorb.account.orbdefence.alice', JSON.stringify({scores})]]);
  const request = client('orbdefence', records);
  assert.equal(request(3, 5, 0, 0, 0, 10, 1)[0][7], 0);
  assert.equal(request(3, 5, 0, 0, 1, 10, 1)[0].readInt32BE(17), 27);
  assert.equal(request(3, 5, 0, 0, 2, 10, 1)[0].readInt32BE(17), 80);
});

test('level submissions acknowledge the original pack and index and restore the next level', () => {
  for (const game of ['brickabrac', 'zombiedawn', 'escapevector']) {
    const records = new Map();
    const request = client(game, records);
    const result = checksum([1, 1, 66, ...Array(16).fill(0)]);
    assert.deepEqual(request(5, result.length, ...result), [Buffer.of(4, 3, 1, 1, 66)]);
    const restored = client(game, records);
    assert.deepEqual(restored(5, 2, 0, 1), [Buffer.of(4, 6, 0, 1, 3, 0, 0, 0)]);
    assert.deepEqual(restored(5, 2, 0, 0), [Buffer.of(4, 6, 0, 0, 0, 0, 0, 0)]);
    assert.equal(client(game, records, 'Bob')(5, 2, 0, 1)[0][4], 0);
  }
});

test('profile requests consume game-specific lengths and restore saved settings', () => {
  const request = client('arcanistsmulti');
  assert.deepEqual(request(64, ...new Uint8Array(34)), []);
  assert.deepEqual(request(65), [Buffer.of(74, ...new Uint8Array(11))]);
  const records = new Map();
  const fridge = client('bachelorfridge', records);
  const [inventory] = fridge(64);
  assert.equal(inventory[0], 69);
  assert.equal(inventory.readUInt16BE(1), inventory.length - 3);
  assert.equal(inventory[3], 5);
  assert.equal(inventory.readInt32BE(20), 500);
  assert.deepEqual(fridge(94, 1), []);
  assert.equal(client('bachelorfridge', records)(64)[0].at(-3), 1);
  assert.equal(client('bachelorfridge', records, 'Bob')(64)[0].at(-3), 0);
  const [receipt] = fridge(80, 0, 3, 1, 0, 1);
  assert.equal(receipt[0], 79);
  assert.equal(receipt[3], 1);
  assert.ok(fridge(64)[0].readInt32BE(20) < 500);
});

test('the local lobby is disabled for externally provided account services', () => {
  const server = createBrowserGameServer({game: {internalName: 'chess'},
    createAccountService: () => ({handle: () => false}), storage: {getItem: () => null}});
  const player = server.createSocket();
  server.handleAccountPacket(player, 9, new Uint8Array());
  assert.equal(player.size, 0);
});

// Exercise the launcher's public login fixture and actual catalog when installed.
const cloner = path.resolve(import.meta.dirname, '../../blank-github-cloner');
const fixture = path.join(cloner, 'tests/fixtures/browser-login.json');
test('all catalog games accept a fragmented login, initial profile and encrypted keepalive', {
  skip: !existsSync(fixture) && 'Requires the browser host login vectors',
}, () => {
  const {games} = JSON.parse(readFileSync(path.join(cloner, 'public/game-catalog.json')));
  const covered = new Set([...Object.keys(boards), ...lobbies, 'escapevector', 'dungeonassault']);
  assert.deepEqual(covered, new Set(games.map(game => game.internalName)));
  const vector = JSON.parse(readFileSync(fixture))[1];
  for (const game of games) {
    const records = new Map();
    const storage = {getItem: key => records.get(key) ?? null, setItem: (key, value) => records.set(key, value)};
    const server = createBrowserGameServer({game, storage});
    const state = server.createSocket();
    try {
      const body = Buffer.from(vector.body, 'hex');
      if (game.internalName === 'kickabout') body[12] |= 4;
      else body[12] &= ~4;
      for (const byte of [14, 0, 16, body.length >> 8, body.length & 255, ...body]) {
        state.outgoing.push(byte);
        server.processWrites(state);
      }
      const [, login, ...initial] = server.takeSocketChunks(state).map(b => Buffer.from(b));
      const nameStart = body[12] & 4 ? 24 : 16;
      assert.equal(login[1], login.length - 2, game.internalName);
      assert.equal(login.toString('latin1', nameStart, -2 + login.length), vector.username, game.internalName);
      const decode = new server.Isaac(vector.seed.map(value => (value + 50) >>> 0));
      const opcode = b => (b[0] - decode.next()) & 255;
      if (game.internalName === 'kickabout') {
        assert.equal(opcode(initial[0]), 70);
        assert.equal(initial[0].readUInt16BE(1), initial[0].length - 3);
        assert.deepEqual([...login.subarray(16, 24)], Array(8).fill(0));
      } else if (game.internalName === 'dungeonassault') {
        assert.deepEqual(initial.map(opcode), [54, 55]);
        assert.equal(initial[1].length, 705);
        assert.equal(initial[1].readUInt32BE(2), 2500);
      } else assert.equal(initial.length, 0, game.internalName);
      state.outgoing.push(new server.Isaac(vector.seed).next() & 255);
      server.processWrites(state);
      assert.deepEqual(server.takeSocketChunks(state).map(opcode), [0], game.internalName);
    } finally { server.close(state); }
  }
});

test('checked achievement updates are acknowledged and restored per account', () => {
  const records = new Map();
  const request = client('orbdefence', records);
  const event = checksum([1, 37, 0, ...Array(16).fill(0)]);
  assert.deepEqual(request(4, event.length, ...event), [Buffer.of(3, 1, 1)]);
  assert.equal(client('orbdefence', records)(4, 1, 2)[0].readUInt32BE(8), 32);
  assert.equal(client('orbdefence', records, 'Bob')(4, 1, 2)[0].length, 8);
  assert.deepEqual(request(7, 2, 10), [Buffer.of(6, 0, 2, 2, 0)]);
  assert.deepEqual(client('dekobloko')(4, event.length, ...event), []);
});

test('club edits and settings are restored for the same Kickabout player', () => {
  const records = new Map();
  const request = client('kickabout', records);
  request(65, 12, 34, 3);
  request(81, 0, 4, 1, 1, 4, 2);
  const [club] = client('kickabout', records)(81, 0, 1, 1);
  assert.equal(club[0], 70);
  assert.equal(club.readUInt16BE(1), club.length - 3);
  assert.deepEqual([...club.subarray(20, 22)], [34, 12]);
  assert.equal(club[41], 2);
});

for (const game of lobbies) test(game + ' loads and saves contacts and chat settings per browser account', () => {
  const records = new Map();
  const request = client(game, records);
  const world = Buffer.from(game === 'dekobloko' ? 'Deko Bloko' : game);
  const init = settings => Buffer.of(13, world.length + 3, 4, ...world, 0, settings);
  const done = Buffer.of(13, 1, 2);
  const friend = Buffer.of(13, 7, 1, 0, 66, 111, 98, 0, 0);
  const ignore = Buffer.of(13, 7, 0, 0, 69, 118, 101, 0, 0);
  assert.deepEqual(request(9).filter(frame => frame[0] === 13), [init(2), done]);
  assert.deepEqual(request(13, 5, 0, 66, 111, 98, 0), [friend]);
  assert.deepEqual(request(13, 5, 2, 66, 111, 98, 0), []);
  assert.deepEqual(request(13, 5, 2, 69, 118, 101, 0), [ignore]);
  assert.deepEqual(request(13, 2, 4, 1), []);
  assert.deepEqual(request(15, 7, 2, 66, 111, 98, 0, 128, 1).map(b => b[0]), [9]);
  assert.deepEqual(client(game, records, 'Bob')(9).filter(frame => frame[0] === 13), [init(2), done]);
  const restored = client(game, records);
  assert.deepEqual(restored(9).filter(frame => frame[0] === 13), [init(1), friend, ignore, done]);
  assert.deepEqual(restored(13, 5, 1, 66, 111, 98, 0), []);
  assert.deepEqual(restored(13, 5, 3, 69, 118, 101, 0), []);
  assert.deepEqual(client(game, records)(9).filter(frame => frame[0] === 13), [init(1), done]);
});

test('Kickabout can add and remove a computer in the local lobby without affecting online ratings', () => {
  const saved = new Map();
  let setAi;
  const request = client('kickabout', saved, 'Alice', server => { setAi = server.setLocalAiPlayer; });
  setAi(true);
  const roster = request(9).filter(row => row[0] === 10 && row[2] === 5);
  assert.equal(roster.length, 2);
  assert.equal(roster[1].toString('ascii', 11, 22), 'Computer AI');
  assert.deepEqual(request(11, 1, 0), [Buffer.of(64, 0, 0)]);
  assert.deepEqual(request(11, 7, 4, 2, 132, 0, 0, 0, 0), [Buffer.of(64, 0, 0)]);
  setAi(false);
  setAi(false);
  assert.deepEqual(request(0), [Buffer.of(10, 10, 6, ...roster[1].subarray(3, 11), 0), Buffer.of(0)]);
  setAi(true);
  assert.deepEqual(request(0), [roster[1], Buffer.of(0)]);
  assert.deepEqual(request(10), [Buffer.of(15)]);
  setAi(false);
  assert.deepEqual(request(9).filter(row => row[0] === 10 && row[2] === 5), [roster[0]]);
  assert.deepEqual(request(11, 1, 0).map(frame => frame[0]), [15, 9]);
  assert.equal(saved.has('funorb.turn-game-ratings'), false);
});

function ratingOf(frames) {
  const personal = frames.find(b => b[0] === 10 && b[2] === 22);
  return personal && [personal.readUInt16BE(3), personal[5]];
}

test('Kickabout persists rated results once per game and account, and publishes local rankings', () => {
  const saved = new Map(), updates = [];
  const play = client('kickabout', saved, 'Alice', server => {
    server.onLocalRating(result => updates.push(result));
    server.setLocalAiPlayer(true);
  });
  assert.deepEqual(ratingOf(play(9)), [1500, 0]);
  play(11, 1, 0);
  assert.deepEqual(ratingOf(play(240)), [1516, 1]);
  assert.deepEqual(updates.at(-1), {rating: 1516, games: 1, delta: 16, saved: true});
  assert.deepEqual(play(240), []);
  play(11, 1, 4);
  assert.deepEqual(play(241), []);
  play(10);
  assert.deepEqual(play(240), []);
  const reload = client('kickabout', saved, 'ALICE', server => server.setLocalAiPlayer(true));
  const lobby = reload(9);
  assert.deepEqual(ratingOf(lobby), [1516, 1]);
  const roster = lobby.filter(b => b[0] === 10 && b[2] === 5);
  assert.deepEqual(roster.map(row => [row.readUInt16BE(row.length - 5), row.at(-3)]), [[1516, 2], [1484, 2]]);
  const [rankings] = reload(7, 0, 10);
  assert.ok(rankings.includes('Computer AI'));
  assert.equal(rankings[4], 2);
  assert.equal(rankings.readUInt16BE(rankings.length - 12), 1516);
  assert.deepEqual(ratingOf(client('kickabout', saved, 'Bob')(9)), [1500, 0]);
  assert.deepEqual(ratingOf(client('chess', saved, 'Alice')(9)), [1500, 0]);
  reload(11, 1, 0);
  assert.deepEqual(ratingOf(reload(242)), [1515, 2]);
  assert.equal(saved.has('funorb.turn-game-ratings'), false);
});

const resign = {
  chess: [59], virogrid: [60], tetralink: [60], pool: [67], armiesofgielinor: [66],
  shatteredplans: [64], brickabrac: [66], dekobloko: [62], zombiedawnmulti: [11, 3, 9, 0, 1], pixelate: [60],
};
for (const [game, command] of Object.entries(resign)) test(game + ' rates only a rated resignation', () => {
  const saved = new Map();
  const play = client(game, saved, 'Alice', server => server.setLocalAiPlayer(true));
  play(9);
  try {
    play(11, 1, 4);
    play(...command);
    assert.deepEqual(ratingOf(play(9)), [1500, 0]);
    play(11, 1, 0);
    play(...command);
    assert.deepEqual(ratingOf(client(game, saved)(9)), [1484, 1]);
  } finally {
    play(10);
  }
});

test('Arcanists sends one fresh 32-bit map seed per rated or unrated AI match', t => {
  const request = client('arcanistsmulti', new Map(), 'Alice', server => server.setLocalAiPlayer(true));
  request(9);
  const seeds = [[0x83, 0x11, 0xab, 0xff], [0, 0, 0, 0], [0x12, 0x34, 0x56, 0x78]];
  let index = 0;
  t.mock.method(globalThis.crypto, 'getRandomValues', bytes => {
    assert.equal(bytes.length, 4);
    bytes.set(seeds[index++]);
    return bytes;
  });
  const themes = [0, 8, 4];
  t.mock.method(Math, 'random', () => (themes[index] + 0.5) / 9);
  for (const [i, action] of [0, 4, 0].entries()) {
    assert.deepEqual(request(11, 1, action), [Buffer.of(57, 0, 5, themes[i], ...seeds[i])]);
  }
  assert.equal(index, 3);
  request(10);
});

test('Arcanists accepts all nine map IDs for rated and unrated games and can revert to Random', t => {
  let server;
  const request = client('arcanistsmulti', new Map(), 'Alice', local => {
    server = local;
    local.setLocalAiPlayer(true);
  });
  assert.deepEqual(server.localAiMaps, [
    "Giants' Mountains", 'Elven Isles', 'Goblin Caves', 'Grassy Hills', 'Murky Swamp',
    'Graveyard', 'Sky Castles', "Mos Le'Harmless", 'Arcane Crystals',
  ]);
  request(9);
  let seed = 0;
  t.mock.method(globalThis.crypto, 'getRandomValues', bytes => bytes.fill(++seed));
  for (const id of server.localAiMaps.keys()) {
    server.setLocalAiMap(id);
    for (const invalid of [-2, 9, 1.5, '1', NaN]) server.setLocalAiMap(invalid);
    for (const action of [0, 4]) {
      const expected = seed + 1;
      assert.deepEqual(request(11, 1, action), [Buffer.of(57, 0, 5, id, expected, expected, expected, expected)]);
    }
  }
  server.setLocalAiMap(-1);
  t.mock.method(Math, 'random', () => 0);
  assert.deepEqual(request(11, 1, 4), [Buffer.of(57, 0, 5, 0, 19, 19, 19, 19)]);
  request(10);
  assert.equal(createBrowserGameServer({game: {internalName: 'arcanistsmulti'}, connectRemote() {}}).localAiMaps, null);
  assert.equal(createBrowserGameServer({game: {internalName: 'kickabout'}}).localAiMaps, null);
});

const computerOpenings = {
  arcanistsmulti: 57, armiesofgielinor: 64, bachelorfridge: 57, brickabrac: 64,
  chess: 57, dekobloko: 58, kickabout: 64, pixelate: 57, pool: 65, shatteredplans: 58,
  steelsentinels: 57, tetralink: 57, tombracer: 64, vertigo2: 57, virogrid: 57,
  voidhunters: 57, zombiedawnmulti: 57,
};

for (const game of lobbies) test(game + ' starts local computer games from both lobby buttons', () => {
  const saved = new Map();
  let setAi;
  const request = client(game, saved, 'Alice', server => {
    assert.equal(server.localAiMode, 'match');
    setAi = server.setLocalAiPlayer;
  });
  const computers = frames => frames.filter(b => b[0] === 10 && b[2] === 5 && b.includes('Computer AI'));
  assert.equal(computers(request(9)).length, 0);
  setAi(true);
  setAi(true);
  assert.equal(computers(request(0)).length, 1);
  try {
    for (const action of [0, 4]) {
      const received = request(11, 1, action).map(b => b[0]);
      assert.ok(received.includes(computerOpenings[game]), game + ' opening ' + received);
    }
  } finally {
    request(10);
  }
  setAi(false);
  assert.equal(computers(request(9)).length, 0);
  assert.equal(saved.has('funorb.local-ratings.' + game), false, 'closing must not award a win');
  assert.equal(saved.has('funorb.turn-game-ratings'), false);
});

test('Local opponents are unavailable for single-player and remote sessions', () => {
  assert.equal(createBrowserGameServer({game: {internalName: 'geoblox'}}).localAiMode, null);
  for (const internalName of [...lobbies, 'dungeonassault']) {
    assert.equal(createBrowserGameServer({game: {internalName}, connectRemote() {}}).localAiMode, null);
  }
});

test('Dungeon Assault lists a temporary computer dungeon only when requested', async () => {
  const {createLocalProfile} = await import('../apps/launcher/browser-loader/catalog-profiles-generated.mjs');
  const game = {internalName: 'dungeonassault'};
  assert.equal(createBrowserGameServer({game}).localAiMode, 'raid');
  const player = {accountName: 'Alice', playerId: 1n};
  let page;
  const storage = {getItem: () => null, setItem(key, value) { assert.ok(!value.includes('Computer AI')); }};
  const profile = createLocalProfile({game, storage, send(to, opcode, data) {
    if (opcode === 56) page = Buffer.from(data);
  }});
  profile.onLogin(player);
  for (const enabled of [true, false]) {
    profile.setLocalAiPlayer(enabled);
    profile.handle(player, 70, Buffer.of(0, 0, 0, 10));
    assert.equal(page.includes('Computer AI'), enabled);
  }
});

test('Dungeon Assault supplies target and display names in both rankings and search', async () => {
  const {createLocalProfile} = await import('../apps/launcher/browser-loader/catalog-profiles-generated.mjs');
  const player = {accountName: 'Alice', playerId: 1n};
  const pages = new Map();
  const profile = createLocalProfile({
    game: {internalName: 'dungeonassault'},
    storage: {getItem: () => null, setItem() {}},
    send(to, opcode, data) { pages.set(opcode, Buffer.from(data)); },
  });
  profile.onLogin(player);
  profile.handle(player, 58, Buffer.alloc(0)); // Publish Alice's dungeon.
  profile.setLocalAiPlayer(true);
  profile.handle(player, 70, Buffer.of(0, 0, 0, 1));
  profile.handle(player, 71, Buffer.from('\0Computer AI\0\x01'));
  for (const [opcode, name] of [[56, 'Alice'], [57, 'Computer AI']]) {
    const page = pages.get(opcode);
    assert.equal(page[6], 1);
    // RenownRankingEntry reads four prefixed strings before the title bytes.
    const expected = Buffer.from(`\0${name}\0\0${name}\0\0\0\0\0`);
    assert.deepEqual(page.subarray(7, -12), expected);
    assert.equal(page.readUIntBE(page.length - 9, 3), 2500);
  }
});

test('Local board opponents reply with a legal move on their turn', async () => {
  const games = {
    chess: [0, 0, 12, 0, 28, 0],
    tetralink: [0, 3],
    virogrid: [0, 0, 1, 0, 0],
  };
  const clients = Object.keys(games).map(game => [game, client(game, new Map(), 'Alice', server => server.setLocalAiPlayer(true))]);
  try {
    for (const [game, request] of clients) {
      request(9);
      request(11, 1, 0);
      assert.equal(request(58, ...games[game]).filter(b => b[0] === 61).length, 1, game);
    }
    await new Promise(resolve => setTimeout(resolve, 750));
    for (const [game, request] of clients) {
      assert.equal(request(0).filter(b => b[0] === 61).length, 1, game);
    }
  } finally {
    for (const [, request] of clients) request(10);
  }
});

test('Void Hunters can switch from a logged-in sandbox to a computer match', () => {
  const request = client('voidhunters', new Map(), 'Alice', server => server.setLocalAiPlayer(true));
  request(71);
  request(69, 0);
  request(57);
  assert.ok(request(9).some(b => b.includes('Computer AI')));
  assert.deepEqual(request(11, 1, 0), [Buffer.of(57, 0, 0)]);
  request(10);
});
