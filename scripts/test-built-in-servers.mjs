import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {brickOpening} from '../apps/server-js/src/brickabrac-board.mjs';
import huffman from '../apps/server-js/src/huffman.js';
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
  return connectClient(server, internalName, name);
}

function connectClient(server, internalName, name) {
  const player = server.createSocket();
  player.accountName = name;
  player.playerId = localPlayerId(name);
  player.inboundIsaac = new server.Isaac([1, 2, 3, 4]);
  const cipher = new server.Isaac([1, 2, 3, 4]);
  player.outboundIsaac = {next: () => 0};
  function request(opcode, ...body) {
    for (const byte of [(opcode + cipher.next()) & 255, ...body]) {
      player.outgoing.push(byte);
      server.processAccountPackets(player);
    }
    assert.equal(player.outgoing.length, 0, internalName + ' client framing');
    return server.takeSocketChunks(player).map(chunk => Buffer.from(chunk));
  }
  request.disconnect = () => server.close(player);
  return request;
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
    assert.deepEqual(personal, game === 'arcanistsmulti'
      ? Buffer.of(10, 4, 22, 3, 232, 0) : Buffer.of(10, 4, 22, 5, 220, 0));
    assert.deepEqual(row.subarray(0, 11), Buffer.of(10, 31, 5, ...id));
    assert.equal(row.toString('ascii', 11, 16), 'Alice');
    assert.equal(row.readUInt16BE(row.length - 5), personal.readUInt16BE(3));
    assert.deepEqual(chat(), [Buffer.of(11, sender.length + text.length, ...sender, ...text)]);
    assert.deepEqual(request(15, 3, 0, 0, 7), [Buffer.of(12, sender.length + 2, ...sender, 0, 7)]);
    assert.deepEqual(request(7, 0, 10), [Buffer.of(6, 0, 2, 0, 0)]);
    assert.deepEqual(request(10), [Buffer.of(15)]);
    assert.deepEqual(chat(), []);
    assert.deepEqual(request(9), packets);
    assert.deepEqual(request(11, 1, 0), [Buffer.of(10, 1, 2)], 'rated settings without an opponent');
    assert.deepEqual(request(11, 1, 1), [Buffer.of(10, 1, 0)]);
    assert.deepEqual(chat(), [Buffer.of(11, sender.length + text.length, ...sender, ...text)]);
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
  assert.deepEqual(request(9).filter(frame => frame[0] === 13), [init(0), done]);
  assert.deepEqual(request(13, 5, 0, 66, 111, 98, 0), [friend]);
  assert.deepEqual(request(13, 5, 2, 66, 111, 98, 0), []);
  assert.deepEqual(request(13, 5, 2, 69, 118, 101, 0), [ignore]);
  assert.deepEqual(request(13, 2, 4, 1), []);
  assert.deepEqual(request(15, 7, 2, 66, 111, 98, 0, 128, 1).map(b => b[0]), [9]);
  assert.deepEqual(client(game, records, 'Bob')(9).filter(frame => frame[0] === 13), [init(0), done]);
  const restored = client(game, records);
  assert.deepEqual(restored(9).filter(frame => frame[0] === 13), [init(1), friend, ignore, done]);
  assert.deepEqual(restored(13, 5, 1, 66, 111, 98, 0), []);
  assert.deepEqual(restored(13, 5, 3, 69, 118, 101, 0), []);
  assert.deepEqual(client(game, records)(9).filter(frame => frame[0] === 13), [init(1), done]);
});

for (const game of lobbies) test(game + ' shows active computers online in Friends across roster changes', () => {
  const saved = new Map();
  let server;
  const request = client(game, saved, 'Alice', local => { server = local; });
  const world = game === 'dekobloko' ? 'Deko Bloko' : game;
  const status = (name, location = '') => {
    const body = Buffer.from([1, ...Buffer.from(location), 0, ...Buffer.from(name), 0, 0]);
    return Buffer.of(13, body.length, ...body);
  };
  const friends = frames => frames.filter(b => b[0] === 13 && b[2] === 1);
  const contact = (action, name) => request(13, name.length + 2, action, ...Buffer.from(name), 0);
  server.addLocalAiPlayer();
  request(9);
  assert.deepEqual(contact(0, 'Computer AI'), [status('Computer Ai', world)]);
  assert.deepEqual(contact(0, 'Computer 2'), [status('Computer 2')]);
  assert.deepEqual(contact(0, 'Bob'), [status('Bob')]);
  server.addLocalAiPlayer();
  assert.deepEqual(friends(request(0)), [status('Computer 2', world)]);
  server.removeLocalAiPlayer();
  assert.deepEqual(friends(request(0)), [status('Computer 2')]);
  request(10);
  assert.deepEqual(friends(request(9)), [status('Computer Ai', world), status('Computer 2'), status('Bob')]);
  server.removeLocalAiPlayer();
  assert.deepEqual(friends(request(0)), [status('Computer Ai')]);
  server.addLocalAiPlayer();
  assert.deepEqual(friends(request(0)), [status('Computer Ai', world)]);
  try {
    hostRoom(request, game);
    invite(request);
    const opening = request(roomCommands[game][0]);
    assert.ok(opening.some(frame => frame[0] === computerOpenings[game]));
    assert.deepEqual(friends(opening), []);
    const pm = [2, ...Buffer.from('Computer Ai'), 0, 4, 0xe7, 0xbc];
    const messages = request(12, pm.length, ...pm).filter(frame => [9, 11, 12].includes(frame[0]));
    assert.equal(messages.length, 2);
    assert.equal(messages[1][2], 2);
    assert.ok(messages[1].readUIntBE(12, 5) > 0);
    assert.equal(huffman.decode(messages[1].subarray(31), messages[1][30]), 'I got your message!');
    assert.deepEqual(messages[0].subarray(0, 4), Buffer.of(11, 31, 2, 0));
    assert.deepEqual(messages[0].subarray(30), Buffer.of(4, 0xe7, 0xbc));
    contact(1, 'Computer AI');
    assert.deepEqual(friends(contact(0, 'Computer AI')), [status('Computer Ai', world)]);
    contact(1, 'Computer AI');
  } finally {
    request(9);
  }
  assert.ok(server.removeLocalAiPlayer());
  assert.deepEqual(friends(request(0)), []);
  assert.deepEqual(friends(client(game, saved)(9)), [status('Computer 2'), status('Bob')]);
});

test('Kickabout can add and remove a computer in the local lobby without affecting online ratings', () => {
  const saved = new Map();
  let setAi;
  const request = client('kickabout', saved, 'Alice', server => { setAi = server.setLocalAiPlayer; });
  setAi(true);
  const roster = request(9).filter(row => row[0] === 10 && row[2] === 5);
  assert.equal(roster.length, 2);
  assert.equal(roster[1].toString('ascii', 11, 22), 'Computer AI');
  assert.deepEqual(startRated(request, 'kickabout'), [Buffer.of(64, 0, 1, 0)]);
  assert.ok(request(11, 7, 4, 2, 132, 0, 0, 0, 0).every(b => b[0] === 10));
  invite(request);
  request(11, 7, 5, 2, 132, 2, 0, 0, 0);
  assert.deepEqual(request(50).filter(b => b[0] !== 10), [Buffer.of(64, 0, 1, 2)]);
  request(9); // Return from the active game before editing the lobby roster.
  setAi(false);
  setAi(false);
  assert.deepEqual(request(0), [Buffer.of(10, 10, 6, ...roster[1].subarray(3, 11), 0), Buffer.of(0)]);
  setAi(true);
  assert.deepEqual(request(0), [roster[1], Buffer.of(0)]);
  assert.deepEqual(request(10), [Buffer.of(15)]);
  setAi(false);
  assert.deepEqual(request(9).filter(row => row[0] === 10 && row[2] === 5), [roster[0]]);
  assert.deepEqual(request(11, 1, 0), [Buffer.of(10, 1, 2)]);
  assert.deepEqual(request(11, 1, 1), [Buffer.of(10, 1, 0)]);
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
  startRated(play, 'kickabout');
  assert.deepEqual(ratingOf(play(240)), [1516, 1]);
  assert.deepEqual(updates.at(-1), {rating: 1516, games: 1, delta: 16, saved: true});
  assert.deepEqual(play(240), []);
  startUnrated(play, 'kickabout');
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
  startRated(reload, 'kickabout');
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
    startUnrated(play, game);
    play(...command);
    assert.deepEqual(ratingOf(play(9)), [1500, 0]);
    startRated(play, game);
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
    if (i) request(9);
    const frames = action ? startUnrated(request, 'arcanistsmulti') : startRated(request, 'arcanistsmulti');
    assert.deepEqual(frames, [Buffer.of(57, 0, 8, themes[i], ...seeds[i], 0, 1, 0)]);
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
      request(9);
      const expected = seed + 1;
      const frames = action ? startUnrated(request, 'arcanistsmulti') : startRated(request, 'arcanistsmulti');
      assert.deepEqual(frames, [Buffer.of(57, 0, 8, id, expected, expected, expected, expected, 0, 1, 0)]);
    }
  }
  server.setLocalAiMap(-1);
  t.mock.method(Math, 'random', () => 0);
  assert.deepEqual(startUnrated(request, 'arcanistsmulti'), [Buffer.of(57, 0, 8, 0, 19, 19, 19, 19, 0, 1, 0)]);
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

// Start Game opcode and a two-player selection from each native lobby.
const roomCommands = {
  arcanistsmulti: [57, 0, 9, 0], armiesofgielinor: [64, 3, 0, 0, 0, 0, 0],
  bachelorfridge: [57, 0, 0, 0, 0, 0], brickabrac: [64, 0], chess: [57, 3],
  dekobloko: [58, 0, 0, 0, 0, 0], kickabout: [50, 0, 0, 0, 0], pixelate: [57, 0, 0],
  pool: [64, 2, 1, 0, 0], shatteredplans: [58, 0, 2, 0, 2, 0], steelsentinels: [57, 0, 0, 0],
  tetralink: [57, 2], tombracer: [64, 0, 0], vertigo2: [57, 1, 0, 0], virogrid: [57, 2, 0],
  voidhunters: [57, 0], zombiedawnmulti: [57, 4],
};

function hostRoom(request, game) {
  const [, ...options] = roomCommands[game];
  const frames = request(11, 3 + options.length, 4, 2, 68, ...options);
  assert.ok(frames.every(b => b[0] === 10), 'creating a room should only return lobby packets');
  assert.ok(frames.some(b => b[2] === 4 && b.includes('Alice')), 'Alice is the host');
  return frames;
}

function invite(request, id = 2) {
  const frames = request(11, 9, 6, 0, 0, 0, 0, 0, 0, 0, id);
  const joined = frames.filter(b => b[0] === 10 && b[2] === 18);
  assert.deepEqual(joined.map(b => b.readBigUInt64BE(3)), [BigInt(id)], 'only the invited computer joins');
  return joined[0];
}

function startUnrated(request, game, seats = 2) {
  hostRoom(request, game);
  for (let id = 2; id <= seats; id++) invite(request, id);
  return request(roomCommands[game][0]).filter(b => b[0] !== 10);
}

// Size of the packed game-specific option masks after count, criterion and spectators.
const searchBytes = {
  arcanistsmulti: 3, armiesofgielinor: 4, bachelorfridge: 3, brickabrac: 1, chess: 1,
  dekobloko: 3, kickabout: 2, pixelate: 1, pool: 3, shatteredplans: 3, steelsentinels: 2,
  tetralink: 1, tombracer: 1, vertigo2: 2, virogrid: 2, voidhunters: 1, zombiedawnmulti: 1,
};
function searchRated(request, game, masks = new Uint8Array(searchBytes[game]), criterion = 0) {
  const filters = [1, ...(game === 'steelsentinels' ? [0] : []), criterion, 2, ...masks];
  const frames = request(11, filters.length + 1, 2, ...filters);
  assert.deepEqual(frames[0], Buffer.of(10, filters.length + 1, 3, ...filters), game + ' search confirmation');
  return frames.slice(1);
}
function startRated(request, game) {
  assert.deepEqual(request(11, 1, 0), [Buffer.of(10, 1, 2)], game + ' rated setup');
  return searchRated(request, game).filter(b => b[0] !== 10);
}

// Client vote and server vote-mask opcodes. Exercise actual finished tables,
// including games where resigning would remove the player from the room.
const rematches = {
  brickabrac: [67, 70], chess: [61, 65], tetralink: [61, 65], virogrid: [61, 65],
  armiesofgielinor: [67, 72], pool: [68, 72], shatteredplans: [65, 64],
  dekobloko: [63, 73], zombiedawnmulti: [61, 65],
};

function finishForRematch(t, request, game) {
  if (game !== 'brickabrac' && game !== 'zombiedawnmulti') return request(...resign[game]);
  // Let the AI finish the board or the level clock expire.
  const result = game === 'brickabrac' ? 67 : 62;
  for (let second = 0; second < 1300; second++) {
    t.mock.timers.tick(1000);
    if (request(0).some(b => b[0] === result)) return;
  }
  assert.fail(game + ' never finished');
}

function expectRematchRoom(frames, game, seats = 2) {
  assert.ok(!frames.some(b => b[0] === computerOpenings[game]), 'no automatic opening');
  if (game === 'arcanistsmulti') {
    const removed = frames.find(b => b[0] === 10 && b[2] === 9);
    const joined = frames.find(b => b[0] === 10 && b[2] === 4);
    assert.ok(removed && joined);
    assert.notEqual(removed.readUInt16BE(3), joined.readUInt16BE(3));
    assert.equal(frames.at(-1)[0], 59);
  } else {
    assert.ok(!frames.some(b => b[0] === 10 && [0, 5, 9].includes(b[2])), 'no room exit or available players');
  }
  const row = frames.findLast(b => b[0] === 10 && b[2] === 8 && (b[8] & 8));
  assert.equal(row?.[5], seats, 'all seats remain in the room');
  const options = frames.find(b => b[0] === 10 && b[2] === 20 && (b[5] & 8));
  assert.equal(options?.[5] & (4 | 32 | 64), 0, 'unrated room with no active or completed match');
  assert.ok(options?.includes('Alice'), 'human is the host');
}

for (const [game, [offer, mask]] of Object.entries(rematches)) test(game + ' AI rematch returns to the room until Start Game', t => {
  t.mock.timers.enable({apis: ['setInterval', 'setTimeout', 'Date']});
  t.mock.method(performance, 'now', Date.now);
  const saved = new Map();
  const request = client(game, saved, 'Alice', server => server.addLocalAiPlayer());
  request(9);
  try {
    const first = startRated(request, game).find(b => b[0] === computerOpenings[game]);
    assert.ok(first);
    finishForRematch(t, request, game);
    const rating = ratingOf(client(game, saved)(9));
    assert.equal(rating[1], 1);
    const votes = frames => frames.filter(b => b[0] === mask).map(b => b[1]);
    t.mock.timers.tick(1000);
    assert.deepEqual(votes(request(0)), [], 'AI waits for an offer');
    const [mine] = votes(request(offer));
    assert.ok(mine === 1 || mine === 2);
    assert.deepEqual(votes(request(offer)), [0], 'cancel');
    t.mock.timers.tick(2000);
    assert.deepEqual(request(0), [Buffer.of(0)]);
    assert.deepEqual(votes(request(offer)), [mine]);
    t.mock.timers.tick(700);
    const reply = request(0);
    assert.deepEqual(votes(reply), [3], 'both seats accepted');
    t.mock.timers.tick(1200);
    expectRematchRoom([...reply, ...request(0)], game);
    t.mock.timers.tick(10000);
    assert.deepEqual(request(0), [Buffer.of(0)], 'waiting for the host');
    const starts = request(roomCommands[game][0]).filter(b => b[0] === computerOpenings[game]);
    assert.equal(starts.length, 1);
    if (game === 'brickabrac') {
      assert.deepEqual([...starts[0].subarray(3, 6)], [0, 2, 0]);
      assert.notEqual(starts[0].readUInt32BE(starts[0].length - 6), first.readUInt32BE(first.length - 6));
    }
    request(...resign[game]);
    assert.deepEqual(ratingOf(client(game, saved)(9)), rating);
  } finally {
    request(10);
  }
});

test('Arcanists AI resignation settles once and waits for the original rematch command', () => {
  const request = client('arcanistsmulti', new Map(), 'Alice', local => local.addLocalAiPlayer());
  request(9);
  startRated(request, 'arcanistsmulti');
  assert.deepEqual(request(59), [Buffer.of(68, 1)]);
  assert.deepEqual(request(59), [Buffer.of(68, 0)]);
  assert.deepEqual(request(60), [Buffer.of(69, 1)]);
  assert.deepEqual(request(60), []);
  assert.deepEqual(request(61), [], 'wait for the surviving wizards to finish');
  assert.deepEqual(ratingOf(request(241)), [984, 1]);
  assert.deepEqual(request(241), []);
  assert.deepEqual(request(59), []);
  assert.deepEqual(request(60), []);
  expectRematchRoom(request(61), 'arcanistsmulti');
  assert.deepEqual(request(0), [Buffer.of(0)]);
  assert.equal(request(57).filter(b => b[0] === 57).length, 1);
  request(10);
});

test('Arcanists rated rematch keeps the updated ratings in the room and accepts revised settings', () => {
  const request = client('arcanistsmulti', new Map(), 'Alice', local => local.addLocalAiPlayer());
  request(9);
  startRated(request, 'arcanistsmulti');
  const result = request(240);
  const ratings = (frames, mode) => frames.filter(b => b[0] === 10 && b[2] === mode).map(b => b.readUInt16BE(b.length - 5));
  assert.deepEqual(ratings(result, 18), [1016, 984]);
  assert.deepEqual(ratings(result, 5), []);
  expectRematchRoom(request(61), 'arcanistsmulti');
  const settings = request(11, 6, 5, 2, 128, 1, 6, 0); // 90 seconds, Sky Castles.
  assert.ok(settings.every(b => b[0] === 10));
  const next = request(57).find(b => b[0] === 57);
  assert.equal(next[3], 6);
  assert.deepEqual([...next.subarray(8)], [1, 1, 0]);
  assert.deepEqual(request(241), [], 'unrated rematch leaves the ladder alone');
  expectRematchRoom(request(61), 'arcanistsmulti');
  const leaving = request(11, 3, 9, 0, 3);
  assert.deepEqual(ratings(leaving, 5), [1016, 984]);
  request(10);
});

test('Brick-a-Brac keeps all invited AIs and only those seats on a rematch', t => {
  t.mock.timers.enable({apis: ['setInterval', 'setTimeout', 'Date']});
  t.mock.method(performance, 'now', Date.now);
  const request = client('brickabrac', new Map(), 'Alice', server => {
    for (let i = 0; i < 3; i++) server.addLocalAiPlayer();
  });
  request(9);
  try {
    request(11, 4, 4, 3, 68, 0);
    invite(request, 2);
    invite(request, 3);
    const first = request(64).find(b => b[0] === 64);
    assert.equal(first[4], 3);
    finishForRematch(t, request, 'brickabrac');
    const frames = request(67);
    t.mock.timers.tick(1000);
    frames.push(...request(0));
    assert.deepEqual(frames.filter(b => b[0] === 70).map(b => b[1]), [1, 3, 7]);
    expectRematchRoom(frames, 'brickabrac', 3);
    const starts = request(64).filter(b => b[0] === 64);
    assert.equal(starts.length, 1);
    assert.deepEqual(starts[0].subarray(0, -6), first.subarray(0, -6));
  } finally {
    request(10);
  }
});

for (const [game, offer] of Object.entries({
  arcanistsmulti: [61], bachelorfridge: [61], steelsentinels: [61], vertigo2: [61], voidhunters: [61],
  pixelate: [61], kickabout: [75, 3], tombracer: [67],
})) {
  test(game + ' native rematch reopens the room and waits for Start Game', () => {
    const request = client(game, new Map(), 'Alice', server => server.addLocalAiPlayer());
    request(9);
    const opening = computerOpenings[game];
    const first = startUnrated(request, game).find(b => b[0] === opening);
    assert.ok(first);
    assert.deepEqual(request(...offer), [], 'cannot restart mid-game');
    const result = game === 'pixelate' ? 60 : game === 'voidhunters' || game === 'steelsentinels' ? 243 : 240;
    request(result);
    assert.deepEqual(request(0), [Buffer.of(0)], 'wait for the client to offer');
    const reply = request(...offer);
    expectRematchRoom(reply, game);
    assert.ok(reply.some(b => b.equals(Buffer.of(opening === 64 ? 66 : 59))), 'close results');
    assert.deepEqual(request(...offer), [], 'late offer ignored');
    const starts = request(roomCommands[game][0]).filter(b => b[0] === opening);
    assert.equal(starts.length, 1);
    const [again] = starts;
    if (game === 'pixelate') {
      assert.deepEqual(again.subarray(0, -5), first.subarray(0, -5));
      assert.equal(again.at(-1), first.at(-1));
    } else if (game === 'arcanistsmulti') {
      assert.notEqual(again[3], first[3], 'rotate the random arena');
      assert.deepEqual(again.subarray(8), first.subarray(8));
    } else if (game === 'steelsentinels') {
      assert.deepEqual(again.subarray(0, 5), first.subarray(0, 5));
      assert.deepEqual(again.subarray(9), first.subarray(9));
    } else assert.deepEqual(again, first);
    assert.deepEqual(request(...offer), []);
    request(result);
    const exit = request(11, 3, 9, 0, game === 'arcanistsmulti' ? 2 : 1);
    assert.ok(exit.some(b => b[0] === 10 && b[2] === 0));
    assert.ok(!exit.some(b => b[0] === opening));
    request(10);
  });
}

test('Kickabout waits for Find Opponent, honors Cancel and removes the rated room on exit', () => {
  const saved = new Map();
  let server;
  const request = client('kickabout', saved, 'Alice', local => { server = local; });
  request(9);
  assert.deepEqual(request(11, 1, 0), [Buffer.of(10, 1, 2)]);
  assert.deepEqual(searchRated(request, 'kickabout'), []);
  assert.deepEqual(request(11, 1, 3), [Buffer.of(10, 1, 2)]);
  server.addLocalAiPlayer();
  assert.deepEqual(request(240).map(b => [b[0], b[2]]), [[10, 5]], 'only the lobby roster changes');
  assert.equal(saved.has('funorb.local-ratings.kickabout'), false);
  const start = searchRated(request, 'kickabout', [2, 0], 1).filter(b => b[0] !== 10);
  assert.deepEqual(start, [Buffer.of(64, 0, 1, 1)], 'eight minutes');
  const exit = request(11, 3, 9, 0, 1);
  assert.ok(exit.some(b => b.equals(Buffer.of(10, 4, 9, 0, 1, 0))));
  assert.ok(!exit.some(b => b[0] === 10 && b[2] === 8 && b.includes('Computer AI')));
  request(10);
});

test('Virogrid pairs a queued search with a later AI and preserves the packed grid and clock choices', () => {
  let server;
  const request = client('virogrid', new Map(), 'Alice', local => { server = local; });
  request(9);
  request(11, 1, 0);
  assert.deepEqual(searchRated(request, 'virogrid', [128 | 8, 0]), []);
  server.addLocalAiPlayer();
  const start = request(0).find(b => b[0] === 57);
  assert.deepEqual([...start.slice(3, 6)], [3, 0, 1], '45 seconds, 7×7, rated');
  request(10);
});

for (const game of lobbies) test(game + ' lets the host prepare an unrated room before Start Game', () => {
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
    assert.ok(startRated(request, game).some(b => b[0] === computerOpenings[game]), 'rated play');
    const [start, ...options] = roomCommands[game];
    const room = hostRoom(request, game);
    assert.equal(room.filter(b => b[2] === 18).length, 1);
    assert.equal(computers(room).length, 1, 'former opponent returns to the available list');
    assert.ok(!room.some(b => b[2] === 18 && b.includes('Computer AI')));
    const edit = request(11, 3 + options.length, 5, 2, 128, ...options);
    assert.ok(edit.every(b => b[0] === 10));
    assert.ok(edit.some(b => b[2] === 20 && b[4] === 0 && b[5] & 16), 'private with spectators');
    invite(request);
    const received = request(start).map(b => b[0]);
    assert.ok(received.includes(computerOpenings[game]), game + ' opening ' + received);
  } finally {
    request(10);
  }
  setAi(false);
  assert.equal(computers(request(9)).length, 0);
  const solo = request(11, 1, 4);
  assert.ok(solo.some(b => b[0] === 10 && b[2] === 4));
  assert.equal(solo.filter(b => b[2] === 18).length, 1);
  request(10);
  assert.equal(saved.has('funorb.local-ratings.' + game), false, 'closing must not award a win');
  assert.equal(saved.has('funorb.turn-game-ratings'), false);
});

for (const game of lobbies) test(game + ' lists only available opponents while hosting, inviting, kicking and leaving', () => {
  const request = client(game, new Map(), 'Alice', local => local.addLocalAiPlayer());
  const ids = (frames, mode) => frames.filter(b => b[0] === 10 && b[2] === mode).map(b => b.readBigUInt64BE(3));
  const host = localPlayerId('Alice');
  assert.deepEqual(ids(request(9), 5), [host, 2n]);
  assert.deepEqual(ids(hostRoom(request, game), 6), [host]);
  const action = code => request(11, 9, code, 0, 0, 0, 0, 0, 0, 0, 2);
  assert.deepEqual(ids(action(6), 6), [2n]);
  assert.deepEqual(ids(action(7), 5), [2n]);
  assert.deepEqual(ids(action(6), 6), [2n]);
  assert.deepEqual(ids(request(11, 3, 9, 0, 1), 5).sort(), [host, 2n].sort());
  request(10);
});

for (const game of ['chess', 'arcanistsmulti', 'pool']) test(game + ' can host alone, invite, kick and leave', () => {
  let setAi;
  const request = client(game, new Map(), 'Alice', local => { setAi = local.setLocalAiPlayer; });
  request(9);
  const room = hostRoom(request, game);
  assert.equal(room.filter(b => b[2] === 18).length, 1);
  const [chat] = request(12, 4, 0, 4, 0xe7, 0xbc);
  assert.equal(chat[2], 1, 'echo the message on the game channel');
  assert.ok(chat.includes(Buffer.of(0, 1, ...Buffer.from('Alice'), 0, 4, 0xe7, 0xbc)));
  assert.equal(request(15, 3, 1, 0, 1)[0][2], 1, 'quick chat stays in the room');
  assert.ok(!request(roomCommands[game][0]).some(b => b[0] === computerOpenings[game]));
  const joined = frames => frames.some(b => b[0] === 10 && b[2] === 18 && b.includes('Computer AI'));
  const removed = frames => frames.some(b => b[0] === 10 && b[2] === 19);
  setAi(true);
  assert.ok(!joined(request(0)), 'adding to the lobby is not an invitation');
  invite(request);
  const bot = [0, 0, 0, 0, 0, 0, 0, 2];
  assert.ok(removed(request(11, 9, 7, ...bot)));
  assert.ok(joined(request(11, 9, 6, ...bot)));
  setAi(false);
  assert.ok(removed(request(0)));
  assert.ok(request(11, 3, 9, 0, 1).some(b => b[0] === 10 && b[2] === 0));
  assert.equal(request(12, 4, 0, 4, 0xe7, 0xbc)[0][2], 0, 'leaving restores lobby chat');
  setAi(true);
  request(0);
  assert.ok(!joined(hostRoom(request, game)));
  invite(request);
  request(10);
});

test('Tomb Racer can request a starter profile before entering the room', () => {
  const request = client('tombracer');
  assert.deepEqual(request(75), [Buffer.of(86, 0, 1, 0)]);
  assert.deepEqual(request(80, 0, 255, 0), []);
  assert.deepEqual(request(96, 0, 1), []);
  assert.deepEqual(request(97, 0, 1, 2, 3), []);
  assert.deepEqual(request(77, 1, 0), []);
  assert.deepEqual(request(76), []);
  assert.deepEqual(request(9)[0], Buffer.of(14));
  hostRoom(request, 'tombracer');
  request(10);
});

test('Deko Bloko sets the local host ID only during the room', () => {
  const request = client('dekobloko', new Map(), 'Alice', local => local.setLocalAiPlayer(true));
  request(9);
  const [identity, hidden, created] = hostRoom(request, 'dekobloko');
  assert.equal(hidden[2], 6);
  assert.equal(hidden.readBigUInt64BE(3), localPlayerId('Alice'));
  assert.equal(identity[2], 23);
  assert.equal(identity.readBigUInt64BE(3), localPlayerId('Alice'));
  assert.equal(created[2], 4);
  const reset = Buffer.of(10, 9, 23, ...Array(8).fill(255));
  assert.deepEqual(request(11, 3, 9, 0, 1).at(-1), reset);
  assert.deepEqual(request(10), [Buffer.of(15)]);
  request(9);
  hostRoom(request, 'dekobloko');
  invite(request);
  request(11, 8, 5, 2, 128, 1, 3, 2, 1, 1);
  const start = request(58).find(b => b[0] === 58);
  assert.equal(start.readUInt16BE(3) & 0x100f, 0x1003, 'large bucket, speed 3');
  assert.deepEqual(request(10), [reset, Buffer.of(15)]);
});

for (const mode of ['unrated', 'rated', 'spectator']) test('Deko Bloko repairs and resumes a local ' + mode + ' match', () => {
  let server;
  const saved = new Map();
  const first = client('dekobloko', saved, 'Alice', local => {
    server = local;
    local.addLocalAiPlayer();
    if (mode === 'spectator') local.addLocalAiPlayer();
  });
  first(9);
  const watching = mode === 'spectator';
  if (watching) assert.ok(server.spectateLocalAi());
  const gamePackets = frames => frames.filter(b => b[0] >= 58);
  const initial = gamePackets(watching ? first(0) : mode === 'rated' ? startRated(first, 'dekobloko') : startUnrated(first, 'dekobloko'));
  assert.deepEqual(initial.map(b => b[0]), [watching ? 59 : 58, 61, 61]);
  assert.equal(initial[0].readUInt16BE(3) & 0xa000, mode === 'rated' ? 0xa000 : watching ? 0x2000 : 0);
  const cmd = huffman.encode(Buffer.from('::resync'));
  assert.deepEqual(gamePackets(first(12, cmd.length + 2, 0, 8, ...cmd)), initial);
  if (!watching) {
    assert.deepEqual(first(59, 99), [initial[1]]);
    assert.deepEqual(first(59, 99), [], 'coalesce duplicate corrections');
    assert.deepEqual(first(59, 0), []);
  }
  first.disconnect();
  const again = connectClient(server, 'dekobloko', 'Alice');
  try {
    assert.deepEqual(gamePackets(again(9)), initial);
    if (!watching) {
      again(59, 0);
      assert.ok(again(62).some(b => b[0] === 70));
    }
    assert.deepEqual(ratingOf(again(9)), mode === 'rated' ? [1484, 1] : [1500, 0]);
  } finally { again(10); }
});

test('Deko Bloko automatic reconnect keeps the original local seat across a lobby refresh', {
  skip: !existsSync(fixture) && 'Requires the browser host login vectors',
}, () => {
  const vector = JSON.parse(readFileSync(fixture))[1];
  const body = Buffer.from(vector.body, 'hex');
  const records = new Map([['funorb.account.name', vector.username]]);
  let server;
  const play = client('dekobloko', records, vector.username, local => {
    server = local;
    server.addLocalAiPlayer();
  });
  play(9);
  const opening = startRated(play, 'dekobloko').filter(packet => packet[0] >= 58);
  assert.deepEqual(opening.map(packet => packet[0]), [58, 61, 61]);
  play.disconnect();
  const socket = server.createSocket();
  const outbound = new server.Isaac(vector.seed);
  const inbound = new server.Isaac(vector.seed.map(value => (value + 50) >>> 0));
  function decode(packet) {
    return Buffer.of((packet[0] - inbound.next()) & 255, ...packet.subarray(1));
  }
  try {
    socket.outgoing.push(14, 0, 18, body.length >>> 8, body.length & 255, ...body);
    server.processWrites(socket);
    const [, login, ...frames] = server.takeSocketChunks(socket);
    assert.equal(login[0], 0);
    const restored = frames.map(decode);
    assert.deepEqual(restored.filter(packet => packet[0] >= 58), opening);
    socket.outgoing.push((9 + outbound.next()) & 255, (59 + outbound.next()) & 255, 0, (62 + outbound.next()) & 255);
    server.processWrites(socket);
    assert.ok(server.takeSocketChunks(socket).map(decode).some(packet => packet[0] === 70),
      'the player can still resign after recovery');
  } finally { server.close(socket); }
});

test('Arcanists applies room map and timer edits when the host starts', () => {
  const request = client('arcanistsmulti', new Map(), 'Alice', server => server.setLocalAiPlayer(true));
  request(9);
  const created = request(11, 6, 4, 6, 128, 2, 9, 1).find(b => b[2] === 4);
  assert.deepEqual([...created.subarray(5, 11)], [2, 0, 24, 2, 9, 0], 'two-player free-for-all');
  invite(request);
  const edit = request(11, 6, 5, 2, 68, 4, 1, 0);
  assert.deepEqual([...edit.find(b => b[2] === 20).subarray(6, 9)], [4, 1, 0]);
  const start = request(57).find(b => b[0] === 57);
  assert.equal(start[3], 0, 'Giants Mountains');
  assert.equal(start.at(-3), 4, '30 seconds per turn');
  const question = 'what map are we on?';
  const pm = [2, ...Buffer.from('Computer Ai'), 0, question.length, ...huffman.encode(Buffer.from(question))];
  const reply = request(12, pm.length, ...pm).filter(frame => frame[0] === 11)[1];
  assert.match(huffman.decode(reply.subarray(31), reply[30]), /Giants' Mountains/);
  request(10);
});

test('Local simulations receive the edited options only when the host starts', () => {
  for (const [game, options, expected] of [
    ['bachelorfridge', [2, 1, 0, 2, 3], [2, 1, 3, 3, 3]],
    ['steelsentinels', [1, 2, 0], [1, 2]],
    ['tombracer', [2, 1], [5, 3]],
    ['vertigo2', [1, 3, 2], [2, 14, 14, 10]],
    ['voidhunters', [2], [2]],
  ]) {
    const request = client(game, new Map(), 'Alice', local => local.setLocalAiPlayer(true));
    request(9);
    hostRoom(request, game);
    invite(request);
    const edit = request(11, 3 + options.length, 5, 2, 68, ...options);
    assert.ok(edit.every(b => b[0] === 10));
    const start = request(roomCommands[game][0]).find(b => b[0] === computerOpenings[game]);
    assert.deepEqual([...start.subarray(3, 3 + expected.length)], expected, game);
    request(10);
  }
});

test('Armies and Zombie Dawn can start on each available two-player map style', () => {
  for (const game of ['armiesofgielinor', 'zombiedawnmulti']) {
    const request = client(game, new Map(), 'Alice', local => local.setLocalAiPlayer(true));
    request(9);
    try {
      for (let theme = 0; theme < 4; theme++) {
        const armies = game === 'armiesofgielinor';
        for (let size = 0; size < (armies ? 3 : 1); size++) {
          hostRoom(request, game);
          invite(request);
          const options = armies ? [3, size, 0, theme, 0, 0] : [theme];
          request(11, 3 + options.length, 5, 2, 68, ...options);
          assert.ok(request(roomCommands[game][0]).some(b => b[0] === computerOpenings[game]),
            game + ' theme ' + theme + ' size ' + size);
        }
      }
    } finally {
      request(10);
    }
  }
});

test('Local opponents are unavailable for single-player and remote sessions', () => {
  assert.equal(createBrowserGameServer({game: {internalName: 'geoblox'}}).localAiMode, null);
  for (const internalName of [...lobbies, 'dungeonassault']) {
    assert.equal(createBrowserGameServer({game: {internalName}, connectRemote() {}}).localAiMode, null);
  }
});

test('Dungeon Assault offers a temporary local raid target without a match toggle', async () => {
  const {createLocalProfile} = await import('../apps/launcher/browser-loader/catalog-profiles-generated.mjs');
  const game = {internalName: 'dungeonassault'};
  assert.equal(createBrowserGameServer({game}).localAiMode, null);
  const player = {accountName: 'Alice', playerId: 1n};
  let page;
  const storage = {getItem: () => null, setItem(key, value) { assert.ok(!value.includes('Computer AI')); }};
  const profile = createLocalProfile({game, storage, send(to, opcode, data) {
    if (opcode === 56) page = Buffer.from(data);
  }});
  profile.onLogin(player);
  profile.handle(player, 70, Buffer.of(0, 0, 0, 10));
  assert.equal(page[6], 1);
  assert.ok(page.includes('Computer AI'));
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
      startRated(request, game);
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

test('a spectator sees both chess computers take separate turns without sending any moves', t => {
  let step, server;
  t.mock.method(globalThis, 'setInterval', callback => { step = callback; return 1; });
  t.mock.method(globalThis, 'clearInterval', () => { step = undefined; });
  const saved = new Map();
  const request = client('chess', saved, 'Alice', local => { server = local; });
  request(9);
  server.addLocalAiPlayer();
  server.addLocalAiPlayer();
  try {
    assert.ok(server.spectateLocalAi());
    request(0);
    for (let turn = 0; turn < 4; turn++) {
      step();
      assert.equal(request(0).filter(b => b[0] === 61).length, 1);
    }
  } finally { request(10); }
  assert.equal(step, undefined);
  assert.ok(!saved.has('funorb.local-ratings.chess'));
});

test('Void Hunters can switch from a logged-in sandbox to a computer match', () => {
  const request = client('voidhunters', new Map(), 'Alice', server => server.setLocalAiPlayer(true));
  request(71);
  request(69, 0);
  request(57);
  assert.ok(request(9).some(b => b.includes('Computer AI')));
  const [start] = startRated(request, 'voidhunters');
  assert.ok(start[3] < 3);
  assert.deepEqual(start, Buffer.of(57, 0, 3, start[3], 1, 0));
  assert.deepEqual(request(240), [], 'practice results do not affect ratings');
  assert.deepEqual(request(243), []);
  assert.deepEqual(ratingOf(request(9)), [1500, 0]);
  request(10);
});

test('Steel Sentinels reads all login probes and records the first training mission', () => {
  const saved = new Map();
  const request = client('steelsentinels', saved);
  assert.deepEqual(request(65), [Buffer.of(60, 32, ...new Uint8Array(32))]);
  assert.deepEqual(request(68), []);
  const [record] = request(70);
  assert.deepEqual([...record.subarray(0, 7)], [78, 43, 0, 0, 0, 4, 176]);
  const [inventory] = request(71, 0, ...new Uint8Array(18));
  assert.equal(inventory.readUInt32BE(10), 1 << 29);
  assert.equal(inventory.readUInt32BE(14), 1 << (53 - 32));
  assert.equal(client('steelsentinels', saved)(70)[0][2], 1);
  assert.equal(client('steelsentinels', saved, 'Bob')(70)[0][2], 0);
  const [second] = request(71, 1, ...new Uint8Array(18));
  assert.equal(second.readUInt32BE(14) & (1 << 23), 0);
  const [third] = request(71, 2, ...new Uint8Array(18));
  assert.equal(third.readUInt32BE(14) & (1 << 23), 1 << 23);
  assert.equal(third.readUInt32BE(26), 1 << 17);
  assert.deepEqual(client('steelsentinels', saved)(65), [third]);
  assert.deepEqual(request(71, 2, ...new Uint8Array(18)), []);
  assert.deepEqual(request(63, 3, 2, 55, 1), []);
  assert.equal(request(9)[0][0], 14);
  request(10);
});

test('Steel Sentinels advertises the host design and all computer tiers in the lobby and room', () => {
  const request = client('steelsentinels', new Map(), 'Alice', local => {
    local.addLocalAiPlayer();
    local.addLocalAiPlayer();
  });
  const empty = Array(8).fill(255);
  for (const [design, flags] of [
    [[55, 53, 18, 24, 24, 24, 54, 29, 56, 29, 29, 97, 17, ...empty.slice(1)], 7],
    [[55, 92, 53, 17, 18, ...empty], 6], // 6100 points
    [[55, 92, 53, 17, 18, 17, ...empty], 4],
    [[55, 92, 92, 92, 34, ...empty.slice(1)], 6],
  ]) {
    request(63, design.length + 1, design.length, ...design);
    const roster = request(9).filter(b => b[0] === 10 && b[2] === 5);
    assert.deepEqual(roster.map(b => b.at(-1)), [flags, 7, 7]);
    const room = hostRoom(request, 'steelsentinels').filter(b => b[2] === 18);
    assert.deepEqual(room.map(b => b.at(-1)), [flags]);
    assert.equal(invite(request, 3).at(-1), 7);
    request(10);
  }
});

test('Steel Sentinels rated setup passes the chosen mode, technology level and map into battle', () => {
  const request = client('steelsentinels', new Map(), 'Alice', local => local.addLocalAiPlayer());
  request(9);
  for (let tier = 0; tier < 3; tier++) {
    if (tier) request(9);
    assert.deepEqual(request(11, 1, 0), [Buffer.of(10, 1, 2)]);
    const mask = 1 | (4 << tier) | (32 << 3);
    const start = searchRated(request, 'steelsentinels', [mask & 255, mask >> 8]).find(b => b[0] === 57);
    assert.deepEqual([...start.slice(3, 5)], [0, tier]);
    assert.equal(start.readUInt32BE(5) & 15, 3);
  }
  request(10);
});

test('Steel Sentinels uses fresh non-training terrain seeds for every host map', () => {
  const request = client('steelsentinels', new Map(), 'Alice', local => local.addLocalAiPlayer());
  request(9);
  for (let map = 0; map < 6; map++) {
    hostRoom(request, 'steelsentinels');
    invite(request);
    request(11, 6, 5, 2, 68, 1, 2, map);
    const start = request(57).find(b => b[0] === 57);
    assert.deepEqual([...start.slice(3, 5)], [1, 2]);
    assert.ok(start.readUInt32BE(5) >= 32);
    assert.equal(start.readUInt32BE(5) & 15, map);
    assert.deepEqual([...start.slice(-2)], [1, 0]);
  }
  request(10);
});

test('Brick-a-Brac varies the actual first board and scene across consecutive local matches', () => {
  const request = client('brickabrac', new Map(), 'Alice', server => server.addLocalAiPlayer());
  request(9);
  let previous;
  try {
    for (let i = 0; i < 16; i++) {
      const start = startUnrated(request, 'brickabrac')[0];
      const next = brickOpening(start.readUInt32BE(start.length - 6), 2, 45);
      assert.notEqual(next.level, previous?.level);
      assert.notEqual(next.background, previous?.background);
      previous = next;
    }
  } finally { request(10); }
});

test('all 24 multiplayer Zombie Dawn maps are reachable from the browser bundle', t => {
  let draw = 0;
  t.mock.method(globalThis.crypto, 'getRandomValues', word => { word[0] = draw; return word; });
  const found = [];
  for (const [seats, count] of [[2, 13], [4, 11]]) {
    const request = client('zombiedawnmulti', new Map(), 'Alice', local => {
      for (let i = 1; i < seats; i++) local.addLocalAiPlayer();
    });
    request(9);
    try {
      for (let i = 0; i < count; i++) {
        // The previous map is excluded from subsequent draws.
        draw = Math.max(0, i - 1);
        const [start] = startUnrated(request, 'zombiedawnmulti', seats);
        assert.equal(start[4], seats);
        let offset = 6;
        for (let seat = 0; seat < seats; seat++) offset = start.indexOf(0, offset + 1) + 1;
        found.push(start[offset]);
      }
    } finally { request(10); }
  }
  assert.deepEqual(found.sort((a, b) => a - b), Array.from({length: 24}, (_, i) => i + 2));
});

test('direct AI spectator launches rotate their default arena or course', t => {
  t.mock.method(Math, 'random', () => 0);
  for (const [game, offset] of [['vertigo2', 4], ['voidhunters', 3], ['arcanistsmulti', 3], ['steelsentinels', 8]]) {
    let server;
    const request = client(game, new Map(), 'Alice', local => { server = local; });
    server.addLocalAiPlayer();
    server.addLocalAiPlayer();
    request(9);
    try {
      function spectate() {
        assert.ok(server.spectateLocalAi());
        const opening = request(0).find(b => b[0] === 57);
        request(11, 3, 10, 0, 0);
        return opening[offset];
      }
      assert.notEqual(spectate(), spectate(), game);
    } finally { request(10); }
  }
});

const watchOpenings = {armiesofgielinor: 65, brickabrac: 65, chess: 58, dekobloko: 59, pool: 64,
  shatteredplans: 58, tetralink: 58, virogrid: 58, zombiedawnmulti: 58};
for (const game of lobbies) test(game + ' adds distinct AI players and runs unrated AI-only matches', () => {
  let server, info;
  const saved = new Map();
  const request = client(game, saved, 'Alice', local => { server = local; });
  server.onLocalAiChange(next => { info = next; });
  assert.equal(server.spectateLocalAi(), false);
  request(9);
  try {
    for (let i = 0; i < info.limit; i++) assert.ok(server.addLocalAiPlayer());
    assert.equal(server.addLocalAiPlayer(), false);
    const roster = request(0).filter(b => b[0] === 10 && b[2] === 5);
    assert.equal(new Set(roster.map(b => b.readBigUInt64BE(3))).size, info.limit);
    assert.equal(server.spectateLocalAi(), true);
    assert.equal(info.watching, true);
    assert.equal(info.playing, true);
    assert.equal(server.removeLocalAiPlayer(), false);
    const frames = request(0);
    const start = frames.find(b => b[0] === (watchOpenings[game] ?? computerOpenings[game]));
    assert.ok(start, 'spectator opening ' + frames.map(b => b[0]));
    assert.ok(!start.includes('Alice'));
    if (game === 'brickabrac') assert.deepEqual([...start.subarray(3, 6)], [0, 5, 255]);
    if (['arcanistsmulti', 'steelsentinels', 'tombracer', 'voidhunters', 'bachelorfridge'].includes(game)) {
      assert.deepEqual([...start.slice(-2)], [info.limit, 1]);
    }
    if (game === 'kickabout') assert.equal(start.at(-1), 1);
    if (game === 'pixelate') assert.equal(start[5], 254);
    if (game === 'vertigo2') assert.equal(start[12], 0);
    const leave = request(11, 3, 10, 0, 0);
    assert.ok(leave.some(b => b[0] === 10 && b[2] === 9));
    assert.equal(info.watching, false);
    assert.ok(server.removeLocalAiPlayer());
    assert.equal(info.count, info.limit - 1);
    request(0);
    const room = hostRoom(request, game);
    assert.equal(room.filter(b => b[2] === 18).length, 1);
    for (let id = 2; id <= info.limit; id++) invite(request, id);
    const opening = request(roomCommands[game][0]);
    assert.ok(opening.some(b => b[0] === computerOpenings[game]), 'full table starts');
  } finally { request(10); }
  assert.ok(!saved.has('funorb.local-ratings.' + game));
});

for (const game of lobbies) test(game + ' local private messages use active AI recipients and respect privacy', () => {
  let server;
  const request = client(game, new Map(), 'Alice', local => { server = local; });
  server.addLocalAiPlayer();
  request(9);
  const target = Buffer.from('Computer Ai');
  const message = (op, body, name = target) => request(op, name.length + body.length + 2, 2, ...name, 0, ...body);
  const text = value => [value.length, ...huffman.encode(Buffer.from(value))];
  const echo = (op, body) => Buffer.of(op, 28 + body.length, 2, 0, ...Buffer.alloc(7), 2,
    ...Buffer.alloc(6), ...Buffer.from('Computer AI'), 0, ...body);
  const [outgoing, fallback] = message(12, text('test'));
  assert.deepEqual(outgoing, echo(11, text('test')));
  assert.equal(huffman.decode(fallback.subarray(31), fallback[30]), 'I got your message!');
  assert.deepEqual(message(15, [0, 7]), [echo(12, [0, 7])]);
  assert.deepEqual(message(12, [80, 1]), []);
  assert.deepEqual(message(15, [1]), []);
  assert.equal(message(12, text('test'), Buffer.from('Bob'))[0][0], 9);
  request(13, 2, 4, 2);
  const [sent, hidden] = message(12, text('hello'));
  assert.deepEqual(sent, echo(11, text('hello')));
  assert.equal(hidden[0], 9);
  assert.match(hidden.toString(), /settings/);
  request(13, 2, 4, 1);
  request(13, target.length + 2, 0, ...target, 0);
  const greet = () => {
    const [sent, received] = message(12, text('hello'));
    assert.deepEqual(sent, echo(11, text('hello')));
    assert.equal(received[0], 11);
    assert.equal(received[2], 2);
    assert.equal(received.readBigUInt64BE(4), 2n);
    assert.deepEqual(received.subarray(30), Buffer.from(text('Hello!')));
    return received.readUIntBE(12, 5);
  };
  const id = greet();
  assert.ok(id > 0 && greet() > id);
  request(13, target.length + 2, 1, ...target, 0);
  request(13, target.length + 2, 2, ...target, 0);
  assert.equal(message(12, text('test'))[0][0], 9);
  request(13, target.length + 2, 3, ...target, 0);
  server.removeLocalAiPlayer();
  request(0);
  assert.equal(message(12, text('test'))[0][0], 9);
});

test('Arcanists loads KLM only for eligible free-text PMs and rechecks recipients before delivery', t => {
  const workers = [];
  class FakeWorker {
    messages = [];
    constructor() { workers.push(this); }
    postMessage(data) { this.messages.push(data); }
    terminate() { this.closed = true; }
  }
  const previous = globalThis.Worker;
  globalThis.Worker = FakeWorker;
  t.after(() => {
    if (previous === undefined) delete globalThis.Worker;
    else globalThis.Worker = previous;
    for (const worker of workers) if (!worker.closed) worker.onerror();
  });
  let server;
  const request = client('arcanistsmulti', new Map(), 'Alice', local => { server = local; });
  server.addLocalAiPlayer();
  request(9);
  const target = [...Buffer.from('Computer Ai'), 0];
  const pm = text => {
    const body = [2, ...target, text.length, ...huffman.encode(Buffer.from(text))];
    return request(12, body.length, ...body);
  };
  request(15, target.length + 3, 2, ...target, 0, 7);
  pm('hello');
  request(13, 2, 4, 2);
  pm('Do you play?');
  assert.equal(workers.length, 0);
  request(13, 2, 4, 0);
  assert.equal(pm('Do you play?').length, 1);
  const [worker] = workers;
  assert.equal(worker.messages[0].text, 'Do you play?');
  assert.ok(worker.messages[0].expires > Date.now());
  assert.match(worker.messages[0].context, /Arcanists.*lobby/);
  assert.deepEqual(worker.messages[0].history, [{text: 'hello', reply: 'Hello!'}]);
  pm('Which map?');
  assert.equal(worker.messages.length, 1);
  worker.onmessage({data: {reply: 'Yes!'}});
  const [reply] = request(0);
  assert.equal(reply[2], 2);
  assert.equal(huffman.decode(reply.subarray(31), reply[30]), 'Yes!');
  assert.equal(worker.messages.length, 2);
  assert.deepEqual(worker.messages[1].history.at(-1), {text: 'Do you play?', reply: 'Yes!'});
  assert.match(worker.messages[1].context, /Grassy Hills/);
  request(13, 2, 4, 2);
  worker.onmessage({data: {reply: 'Hills!'}});
  assert.deepEqual(request(0), [Buffer.of(0)]);
  request(13, 2, 4, 0);
  pm('Play again?');
  server.removeLocalAiPlayer();
  request(0);
  worker.onmessage({data: {reply: 'Sure!'}});
  assert.deepEqual(request(0), [Buffer.of(0)]);
  server.addLocalAiPlayer();
  request(0);
  pm('Where?');
  worker.onerror();
  assert.ok(worker.closed);
  assert.equal(request(0)[0][0], 11, 'worker failure answers pending message');
  assert.equal(pm('Where?').length, 2);
  assert.equal(pm('hello').length, 2);
  assert.equal(workers.length, 1);
});

test('Arcanists PM nicknames and map suggestions are scoped to a bot and lobby visit', () => {
  let server;
  const request = client('arcanistsmulti', new Map(), 'Alice', local => { server = local; });
  server.addLocalAiPlayer();
  server.addLocalAiPlayer();
  request(9);
  const pm = (text, name = 'Computer AI') => {
    const body = [2, ...Buffer.from(name), 0, text.length, ...huffman.encode(Buffer.from(text))];
    const frames = request(12, body.length, ...body).filter(frame => frame[0] === 11);
    assert.equal(frames.length, 2, text);
    const reply = frames[1];
    const offset = reply.indexOf(0, 18) + 1;
    return huffman.decode(reply.subarray(offset + 1), reply[offset]);
  };
  assert.match(pm('lets do Graveyard. call me Krei btw'), /Graveyard.*Krei/);
  assert.match(pm('what did I ask you to call me?'), /Krei/);
  assert.match(pm('what map did I suggest?'), /Graveyard/);
  assert.match(pm('what map are we on?'), /No match/);
  assert.doesNotMatch(pm('my name?', 'Computer 2'), /Krei/);
  pm('call me Blue', 'Computer 2');
  server.removeLocalAiPlayer();
  server.addLocalAiPlayer();
  assert.doesNotMatch(pm('my name?', 'Computer 2'), /Blue/);
  assert.match(pm('my name?'), /Krei/);
  assert.match(pm('why Gate when you could walk?'), /Walking is free/);
  assert.match(pm('rematch?'), /another round/);
  request(10);
  request(9);
  assert.doesNotMatch(pm('my name?'), /Krei/);
});

test('Arcanists private chat distinguishes mocked wizard actions, outcomes and match boundaries', async () => {
  const {installArcanistsPlanner} = await import('../apps/launcher/browser-loader/catalog-profiles-generated.mjs');
  let server;
  const request = client('arcanistsmulti', new Map(), 'Alice', local => { server = local; });
  const jvm = {jre: {}};
  installArcanistsPlanner(jvm, server.observeWizard);
  const observe = (...args) => jvm.jre.LocalArcPlanner.methods['observe(IIII)V'](jvm, null, args);
  const pm = text => {
    const body = [2, ...Buffer.from('Computer Ai'), 0, text.length, ...huffman.encode(Buffer.from(text))];
    const reply = request(12, body.length, ...body).filter(frame => frame[0] === 11)[1];
    return huffman.decode(reply.subarray(31), reply[30]);
  };
  server.addLocalAiPlayer();
  request(9);
  observe(1, 4, 22, 1);
  assert.match(pm('what did you cast?'), /not sure/);
  hostRoom(request, 'arcanistsmulti');
  invite(request);
  request(57);
  observe(0, 15, 95, 0);
  observe(1, 4, 22, 1);
  assert.match(pm('what did I cast?'), /You tried Magma Bomb/);
  assert.match(pm('how much hp did you have then?'), /I had 22 HP/);
  assert.match(pm('how much hp did I have?'), /You had 95 HP/);
  assert.match(pm('what did you cast?'), /I tried Gate/);
  assert.match(pm('why Gate when you could walk?'), /underwater/);
  assert.match(pm('did my bomb hit?'), /can.t see/);
  observe(1, 4, 22, 0);
  assert.doesNotMatch(pm('why Gate?'), /underwater/);
  observe(1, 12, 22, 0);
  assert.match(pm('why Gate?'), /Fireball/);
  request(10);
  request(9);
  assert.match(pm('what did you cast?'), /not sure/);
});

for (const game of lobbies) test(game + ' AI answers on the native lobby, room and match channels', () => {
  let server;
  const request = client(game, new Map(), 'Alice', local => { server = local; });
  server.addLocalAiPlayer();
  request(9);
  const greet = (channel, expected) => {
    const body = [channel, 5, ...huffman.encode(Buffer.from('hello'))];
    const frames = request(12, body.length, ...body).filter(frame => frame[0] === 11);
    assert.equal(frames.length, 2, 'expected one echo and one reply on channel ' + expected);
    const [echo, reply] = frames;
    assert.equal(reply[2], expected);
    assert.equal(reply.readBigUInt64BE(4), 2n);
    assert.equal(reply.toString('ascii', 13, 24), 'Computer AI');
    if (expected) assert.deepEqual(reply.subarray(25, -1 - huffman.encode(Buffer.from('Hello!')).length),
      echo.subarray(19, -1 - huffman.encode(Buffer.from('hello')).length));
    assert.ok(reply.includes(Buffer.from([6, ...huffman.encode(Buffer.from('Hello!'))])));
  };
  try {
    greet(0, 0);
    hostRoom(request, game);
    invite(request);
    greet(0, 1);
    request(roomCommands[game][0]);
    greet(1, 1);
  } finally { request(10); }
});

test('Arcanists AI keeps PM details private, respects ignored bots and sends only one public answer', () => {
  let server;
  const request = client('arcanistsmulti', new Map(), 'Alice', local => { server = local; });
  server.addLocalAiPlayer();
  server.addLocalAiPlayer();
  request(9);
  const target = [...Buffer.from('Computer Ai'), 0];
  const say = (text, channel = 0) => {
    const body = [channel, ...(channel === 2 ? target : []), text.length, ...huffman.encode(Buffer.from(text))];
    return request(12, body.length, ...body).filter(frame => frame[0] === 11);
  };
  say('call me Secret', 2);
  assert.ok(say('hey', 2)[1].includes(huffman.encode(Buffer.from('Hey Secret!'))));
  const lobby = say('hey');
  assert.equal(lobby.length, 2);
  assert.ok(lobby[1].includes(huffman.encode(Buffer.from('Hello!'))));
  assert.equal(say('hello Computer 2')[1].readBigUInt64BE(4), 3n);
  request(13, target.length + 1, 2, ...target);
  assert.equal(say('hello Computer AI').length, 1);
  assert.equal(say('hey')[1].readBigUInt64BE(4), 3n);
  request(13, 2, 4, 32);
  assert.equal(say('hey').length, 1);
});

test('Arcanists AI handles slow workers, rejects late duplicates and retries after a load error', t => {
  t.mock.timers.enable({apis: ['setTimeout', 'Date']});
  const workers = [];
  const previous = globalThis.Worker;
  globalThis.Worker = class {
    constructor() { workers.push(this); }
    postMessage() {}
    terminate() {}
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.Worker;
    else globalThis.Worker = previous;
  });
  const request = client('arcanistsmulti', new Map(), 'Alice', s => s.addLocalAiPlayer());
  request(9);
  const say = () => request(12, 4, 0, 4, 0xe7, 0xbc);
  const answers = () => request(0).filter(frame => frame[0] === 11);
  assert.equal(say().length, 1);
  t.mock.timers.tick(12000);
  assert.equal(answers().length, 1);
  workers[0].onmessage({data: {reply: 'Late'}});
  assert.equal(answers().length, 0);
  say();
  say();
  workers[0].onerror();
  assert.equal(answers().length, 2);
  assert.equal(say().length, 2);
  t.mock.timers.tick(30001);
  say();
  assert.equal(workers.length, 2);
  workers[1].onmessage({data: {reply: 'Back!'}});
  assert.ok(answers()[0].includes(huffman.encode(Buffer.from('Back!'))));
  say();
  workers[1].onmessage({data: {reply: ''}});
  assert.equal(answers().length, 1);
});

test('Arcanists answers favourite spell and map questions without inference', async () => {
  const {createConversation} = await import('../tools/browser-accounts/chat-context.mjs');
  const chat = createConversation('Arcanists', 0);
  assert.equal(chat.prepare('What is your favorite spell?', {}, []), 'I like Magma Bomb!');
  assert.equal(chat.prepare('Your favourite arena?', {}, []), 'I like Grassy Hills!');
});

test('KLM skips expired prompts and frees cached tensors when a decode times out', async () => {
  const {runInNewContext} = await import('node:vm');
  const source = readFileSync(new URL('../tools/browser-accounts/klm.worker.js', import.meta.url), 'utf8');
  let now = 100, runs = 0, freed = 0;
  const generate = runInNewContext(source + '\ngenerate', {self: {}, Date: {now: () => now}});
  const tensor = () => ({delete() { freed++; }});
  const runner = {
    getInputDetails: () => [],
    getOutputDetails: () => [{name: 'logits'}, {name: 'state'}],
    run() { runs++; now += 10; return [tensor(), tensor()]; },
  };
  const ask = expires => generate({}, runner, {encode: () => [1], decode: () => ''}, 'test', '', [], expires);
  assert.equal(await ask(100), '');
  assert.equal(runs, 0);
  assert.equal(await ask(105), '');
  assert.equal(runs, 1);
  assert.equal(freed, 2);
});
