import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {crc32, gunzipSync} from 'node:zlib';
import {WebSocket, createWebSocketStream} from 'ws';
import {createOnlineServer} from './server.mjs';
import {loadCatalogGames} from '../src/catalog-server.mjs';
import {loadArmiesMaps} from '../src/armies-maps.mjs';
import {openCatalogState} from '../src/catalog-state.mjs';
import {kickaboutClub} from '../src/kickabout-club.mjs';
import {createArcanistsProfiles, wandCosts} from '../src/arcanists-profile.mjs';
import {openTurnGameRatings} from '../src/turn-game-ratings.mjs';
import {DUNGEON_RAIDERS} from '../src/dungeon-assault-data.mjs';
import {DUNGEON_CENTER, DUNGEON_ENTRANCES, EDITABLE_ROOMS, getDungeonDoors} from '../src/dungeon-assault-layout.mjs';
import {fightDungeonEncounter, moveDungeonRaider, openDungeonRaid} from '../src/dungeon-assault-raid.mjs';
import {createDungeonAssaultService} from '../src/dungeon-assault-service.mjs';
import {loadZombieDawnMaps} from '../src/zombie-dawn-maps.mjs';
import {createZombieDawnHumanAI} from '../src/zombie-dawn-humans.mjs';
import {createZombieDawnMatch as createLiveZombieDawnMatch, zombieClientMatchLengths, zombieServerMatchLengths}
  from '../src/zombie-dawn-match.mjs';
import {createZombieDawnMultiplayerProfile} from '../src/zombie-dawn-profile.mjs';
import {createShatteredMap, loadShatteredNameCount, SOL_SYSTEM} from '../src/shattered-plans-map.mjs';
import {clientMatchLengths as shatteredClientLengths, serverMatchLengths as shatteredServerLengths,
  orderChecksum as shatteredOrderChecksum, writeOrders as writeShatteredOrders} from '../src/shattered-plans-protocol.mjs';
import {newShatteredGame, resolveShatteredTurn, shatteredChecksum, shatteredObjectiveLeaders,
  validOrders as validShatteredOrders} from '../src/shattered-plans-rules.mjs';
import {createArmiesBattle} from '../src/armies-battle.mjs';
import {loadBrickABracLevels} from '../src/brickabrac-levels.mjs';
import {createBrickABracBoards} from '../src/brickabrac-board.mjs';
import {poolCueImpulse, simulatePoolShot} from '../src/pool-physics.mjs';
import {buildPoolOpening, poolShotChecksum} from '../src/pool-protocol.mjs';
import {createPoolRack, encodePoolTable} from '../src/pool-rack.mjs';
import {resolveKillerShot, resolvePoolTimeout} from '../src/pool-rules.mjs';
import {eightBallTargetGroup, isEightBallSnookered, resolveEightBallShot, resolveEightBallTimeout}
  from '../src/pool-eight-ball.mjs';
import crypto from '../src/crypto.js';
import huffman from '../src/huffman.js';
import packets from '../src/packets.js';
import tcp from '../src/tcp.js';
import {createBrowserGameServer, LOBBY_GAMES} from '../../launcher/browser-loader/browser-game-server.mjs';
import {deityStarterMasks} from '../../launcher/browser-loader/armies-unit-data.mjs';
import {accountRecordCrc} from '../../launcher/browser-loader/escape-account-service.mjs';
import {createGameLauncher, resolveOnlineGame} from '../../launcher/browser-loader/loader.mjs';

const origin = 'http://localhost:3000';
const vectors = JSON.parse(await fs.readFile(new URL('../test/fixtures/login.json', import.meta.url)));
const rsaKey = new crypto.RsaPrivateKey(vectors.key);

function createZombieDawnMatch(options) {
  // Keep the actors in place until the test issues movement orders or supplies a different RNG.
  return createLiveZombieDawnMatch({random: limit => Math.trunc(limit / 2), ...options});
}

function js5Request(game) {
  const request = Buffer.of(12, 0, 0, 0, 0, 0, 0, 0, 15, 0, 0, 0, 0, 1, 255, 0, 0, 0, 255);
  request.writeUInt16BE(game.js5GameId, 3);
  request.writeUInt32BE(game.gamecrc >>> 0, 9);
  return request;
}

function loginPacket(challenge, accountId = 1n) {
  const {Isaac} = createBrowserGameServer({game: {internalName: 'test'}});
  const inner = Buffer.alloc(64);
  inner.writeUInt32BE(123, 0);
  inner.writeUInt32BE(456, 4);
  challenge.copy(inner, 8);
  inner.writeBigUInt64BE(accountId, 42);
  const password = vectors.base38.find(entry => entry.out === 'hunter2');
  Buffer.from(password.in_hex, 'hex').copy(inner, 50);
  const seed = [0, 4, 8, 12].map(offset => inner.readUInt32BE(offset));
  const rsa = Buffer.alloc(19);
  rsa[0] = 10;
  seed.forEach((value, index) => rsa.writeUInt32BE(value, 1 + index * 4));
  rsa.writeUInt16BE(inner.length, 17);
  let base = BigInt('0x' + rsa.toString('hex'));
  let cipher = 1n;
  for (let exponent = rsaKey.e; exponent; exponent >>= 1n) {
    if (exponent & 1n) cipher = cipher * base % rsaKey.n;
    base = base * base % rsaKey.n;
  }
  const hex = cipher.toString(16);
  const encrypted = Buffer.from(hex.length % 2 ? '0' + hex : hex, 'hex');
  const prefix = Buffer.alloc(16);
  prefix.writeUInt16BE(encrypted.length, 14);
  const body = Buffer.concat([prefix, encrypted, crypto.xtea_encrypt_dekobloko(inner, seed)]);
  const wire = Buffer.concat([Buffer.of(16, body.length >>> 8, body.length & 255), body]);
  return {wire, seed, keepalive: new Isaac(seed).next() & 255,
    outgoing: new Isaac(seed.map(word => (word + 50) >>> 0)).next() & 255};
}

async function start(t, catalog, assets, stateDirectory) {
  const runtime = createOnlineServer({catalog, assets, stateDirectory, origins: [origin], rsaKey});
  runtime.server.listen(0, '127.0.0.1');
  t.after(() => runtime.close());
  await once(runtime.server, 'listening');
  return `http://127.0.0.1:${runtime.server.address().port}`;
}

async function loginClient(stream, preamble, accountId, serverLengths = packets.SERVER_PACKET_LENGTHS,
  clientLengths = packets.CLIENT_PACKET_LENGTHS, reconnect = false) {
  const reader = tcp.makeSocketReader(stream);
  async function bytes(length) {
    const result = Buffer.alloc(length);
    for (let offset = 0; offset < length;) {
      const chunk = await reader.recv(length - offset);
      assert.ok(chunk.length, 'Game connection closed mid-packet');
      offset += chunk.copy(result, offset);
    }
    return result;
  }
  for (const byte of preamble) stream.write(Buffer.of(byte));
  const challenge = await bytes(9);
  assert.equal(challenge[0], 0);
  const login = loginPacket(challenge.subarray(1), accountId);
  if (reconnect) login.wire[0] = 18;
  stream.write(login.wire);
  const loginHeader = await bytes(2);
  const response = await bytes(loginHeader[1]);
  assert.equal(loginHeader[0], 0, response.toString('latin1'));
  const clientCipher = new crypto.IsaacCipher(login.seed);
  const serverCipher = new crypto.IsaacCipher(login.seed.map(word => (word + 50) >>> 0));
  return {
    playerId: response.readBigUInt64BE(0),
    send(opcode, payload = Buffer.alloc(0), splitAt = []) {
      const tag = (opcode + clientCipher.next()) & 255;
      let header = Buffer.of(tag);
      if (clientLengths[opcode] === -1) header = Buffer.of(tag, payload.length);
      if (clientLengths[opcode] === -2) header = Buffer.of(tag, payload.length >>> 8, payload.length & 255);
      const wire = Buffer.concat([header, payload]);
      let previous = 0;
      for (const offset of [...splitAt, wire.length]) {
        stream.write(wire.subarray(previous, offset));
        previous = offset;
      }
    },
    async expect(opcode, predicate = () => true) {
      for (let count = 0; count < 60; count++) {
        const tag = ((await bytes(1))[0] - serverCipher.next()) & 255;
        let length = serverLengths[tag];
        assert.ok(length !== undefined, 'Unknown server opcode ' + tag);
        if (length === -1) length = (await bytes(1))[0];
        else if (length === -2) length = (await bytes(2)).readUInt16BE(0);
        const payload = await bytes(length);
        if (tag === opcode && predicate(payload)) return payload;
      }
      assert.fail('Expected server opcode ' + opcode);
    },
  };
}

async function open(url, slug) {
  const client = new WebSocket(`${url.replace('http:', 'ws:')}/games/${slug}/socket`, {origin});
  await once(client, 'open');
  return client;
}

function receive(client, count) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const closed = () => { client.off('message', message); reject(new Error('Socket closed before reply')); };
    const message = (bytes, binary) => {
      assert.equal(binary, true);
      chunks.push(bytes);
      if (chunks.length === count) {
        client.off('close', closed);
        client.off('message', message);
        resolve(chunks);
      }
    };
    client.once('close', closed);
    client.on('message', message);
  });
}

async function startFromRematchRoom(host, teardown, start) {
  await host.expect(teardown);
  const settings = await host.expect(10, packet => packet[0] === 20);
  assert.equal(settings[3] & (4 | 8 | 32 | 64), 8, 'same room is waiting for its host, unrated');
  host.send(start);
}

async function requestRankings(player, limit) {
  player.send(7, Buffer.of(0, limit));
  const reply = await player.expect(6);
  assert.equal(reply[0], 0);
  let position = 2;
  const names = [null]; // The client supplies its own name for row zero.
  for (let index = 1; index < reply[1]; index++) {
    const end = reply.indexOf(0, position);
    assert.ok(end >= position);
    names.push(reply.toString('latin1', position, end));
    position = end + 1;
  }
  const result = [];
  for (let index = 0; index < reply[1]; index++, position += 10) {
    const first = reply[position + 2];
    const second = reply[position + 5];
    const third = reply[position + 7];
    result.push({
      name: names[index],
      wins: (reply.readUInt16BE(position) << 5) | (first >>> 3),
      draws: ((first & 7) << 18) | (reply.readUInt16BE(position + 3) << 2) | (second >>> 6),
      losses: ((second & 63) << 15) | (reply[position + 6] << 7) | (third >>> 1),
      rating: ((third & 1) << 16) | reply.readUInt16BE(position + 8),
    });
  }
  assert.equal(position, reply.length);
  return result;
}

test('online WebSocket connections isolate game assets, authenticate and enforce origins', {timeout: 10000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const catalog = new Map();
  for (const [slug, value] of [['zombiedawn', 17], ['armiesofgielinor', 24]]) {
    const game = {internalName: slug, gamecrc: -value, js5GameId: value, assetRoot: `/assets/${slug}`};
    catalog.set(slug, game);
    await fs.mkdir(path.join(directory, game.assetRoot), {recursive: true});
    await fs.writeFile(path.join(directory, game.assetRoot, '255-255.bin'), Buffer.of(0, 0, 0, 0, 1, value));
  }
  const url = await start(t, catalog, directory, path.join(directory, 'state'));
  const forbidden = new WebSocket(url.replace('http:', 'ws:') + '/games/zombiedawn/socket', {origin: 'http://unauthorized.test'});
  await assert.rejects(once(forbidden, 'open'), /403/);
  const config = await fetch(url + '/games/zombiedawn/config', {headers: {Origin: origin}});
  assert.equal(config.headers.get('access-control-allow-origin'), origin);
  assert.deepEqual(await config.json(), {version: 1, game: 'zombiedawn', loginModulus: rsaKey.n.toString(),
    loginExponent: '65537', socketPath: '/games/zombiedawn/socket'});

  const game = catalog.get('zombiedawn');
  class BrowserSocket extends WebSocket {
    constructor(url) { super(url, {origin}); }
  }
  const online = await resolveOnlineGame({game, serverUrl: url, WebSocketClass: BrowserSocket});
  const launcher = createGameLauncher({game, online});
  assert.ok(launcher.sourcePatchAbi.endsWith(rsaKey.n.toString()));
  const jvm = {handleException() {}, jre: {'java/net/InetAddress': {staticMethods: {}},
    'java/net/Socket': {methods: {}}, 'java/net/SocketInputStream': {methods: {}},
    'java/net/SocketOutputStream': {methods: {}}}};
  launcher.server.install(jvm);
  const socketMethods = jvm.jre['java/net/Socket'].methods;
  const socket = {};
  socketMethods['<init>(Ljava/lang/String;I)V'](jvm, socket);
  try {
    const output = socketMethods['getOutputStream()Ljava/io/OutputStream;'](jvm, socket);
    const input = socketMethods['getInputStream()Ljava/io/InputStream;'](jvm, socket);
    // The guest can send the first packet while the WebSocket is connecting.
    jvm.jre['java/net/SocketOutputStream'].methods['write([B)V'](jvm, output, [js5Request(game)]);
    const read = jvm.jre['java/net/SocketInputStream'].methods['read()I'];
    const bytes = [];
    for (let i = 0; i < 12; i++) bytes.push(await read(jvm, input));
    assert.deepEqual(bytes, [0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 1, 17]);
  } finally { socketMethods['close()V'](jvm, socket); }

  const playerIds = [];
  for (const [slug, game] of catalog) {
    const cache = await open(url, slug);
    try {
      const response = receive(cache, 2);
      cache.send(js5Request(game));
      const [ack, frame] = await response;
      assert.deepEqual(ack, Buffer.of(0));
      assert.deepEqual(frame, Buffer.of(255, 0, 0, 0, 255, 0, 0, 0, 0, 1, game.js5GameId));
    } finally { cache.terminate(); }

    const account = await open(url, slug);
    try {
      let response = receive(account, 1);
      account.send(Buffer.of(14, 0));
      const [hello] = await response;
      assert.equal(hello.length, 9);
      assert.equal(hello[0], 0);
      const login = loginPacket(hello.subarray(1));
      response = receive(account, 2);
      account.send(Buffer.concat([login.wire, Buffer.of(login.keepalive)]));
      const [accepted, reply] = await response;
      assert.equal(accepted[0], 0);
      playerIds.push(accepted.readBigUInt64BE(2));
      assert.deepEqual(reply, Buffer.of(login.outgoing));
    } finally { account.terminate(); }
  }
  assert.notEqual(playerIds[0], playerIds[1]);

  const rejected = await open(url, 'zombiedawn');
  try {
    let response = receive(rejected, 1);
    rejected.send(Buffer.of(14, 0));
    await response;
    response = receive(rejected, 1);
    rejected.send(loginPacket(Buffer.alloc(8)).wire);
    const [error] = await response;
    assert.equal(error[0], 3);
  } finally { rejected.terminate(); }
});

for (const slug of LOBBY_GAMES) test(slug + ' contacts across WebSocket and TCP', {timeout: 10000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-contacts-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const assets = process.env.FUNORB_PUBLIC_DIR ?? directory;
  const game = process.env.FUNORB_PUBLIC_DIR
    ? loadCatalogGames(path.join(assets, 'game-catalog.json')).get(slug)
    : {internalName: slug, gamecrc: 1, js5GameId: 7, assetRoot: '/assets/' + slug};
  if (assets === directory) {
    await fs.mkdir(path.join(directory, game.assetRoot), {recursive: true});
    await fs.writeFile(path.join(directory, game.assetRoot, '255-255.bin'), Buffer.alloc(5));
  }
  const runtime = createOnlineServer({catalog: new Map([[slug, game]]), assets,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener(slug);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const ws = await open('http://127.0.0.1:' + runtime.server.address().port, slug);
  const tcp = net.createConnection(listener.address().port, '127.0.0.1');
  try {
    const lengths = slug === 'kickabout' ? {...packets.SERVER_PACKET_LENGTHS, 70: -2} : packets.SERVER_PACKET_LENGTHS;
    const a = await loginClient(createWebSocketStream(ws), [14, 0], 1n, lengths);
    const b = await loginClient(tcp, [14, 0], 2n, lengths);
    for (const player of [a, b]) {
      player.send(9);
      await player.expect(14);
      assert.equal((await player.expect(13))[0], 4);
      assert.deepEqual(await player.expect(13), Buffer.of(2));
    }
    const offline = Buffer.of(1, 0, 66, 0, 0);
    a.send(13, Buffer.of(0, 66, 0), [1, 3]);
    assert.deepEqual(await a.expect(13), offline);
    b.send(13, Buffer.of(0, 65, 0));
    assert.deepEqual(await b.expect(13), Buffer.of(1, 0, 65, 0, 0));
    b.send(13, Buffer.of(4, 1));
    const online = await a.expect(13, body => body[0] === 1 && body[1] !== 0);
    assert.deepEqual(online.subarray(-4), Buffer.of(0, 66, 0, 0));
    assert.equal(online.toString('latin1', 1, online.length - 4), game.name ?? (slug === 'dekobloko' ? 'Deko Bloko' : slug));
    for (const [outgoing, incoming, body] of [[12, 11, Buffer.of(4, 0xe7, 0xbc)], [15, 12, Buffer.of(128, 1)]]) {
      a.send(outgoing, Buffer.of(2, 66, 0, ...body));
      const received = await b.expect(incoming);
      assert.equal(received[0], 2);
      assert.equal(received.readBigUInt64BE(2), a.playerId);
      assert.notEqual(received.readUIntBE(10, 5), 0);
      assert.deepEqual(received.subarray(18), body);
      const echo = await a.expect(incoming);
      assert.equal(echo.readBigUInt64BE(2), b.playerId);
      assert.equal(echo.readUIntBE(10, 5), 0);
    }
    b.send(13, Buffer.of(1, 65, 0));
    assert.deepEqual(await a.expect(13), offline);
    b.send(13, Buffer.of(2, 65, 0));
    assert.deepEqual(await b.expect(13), Buffer.of(0, 0, 65, 0, 0));
    b.send(13, Buffer.of(4, 0));
    b.send(10);
    await b.expect(15);
    b.send(9);
    await b.expect(14);
    assert.equal((await b.expect(13)).at(-1), 0);
    assert.deepEqual(await b.expect(13), Buffer.of(0, 0, 65, 0, 0));
    assert.deepEqual(await b.expect(13), Buffer.of(2));
    a.send(15, Buffer.of(2, 66, 0, 128, 1));
    assert.match((await a.expect(9)).toString(), /unavailable/);
    b.send(13, Buffer.of(3, 65, 0));
    await a.expect(13, body => body.equals(online));
    // Exercise both the turn-based and real-time lobby admission paths.
    if (slug === 'chess' || slug === 'zombiedawnmulti') {
      a.send(11, Buffer.of(4, 2, 130, 0));
      const room = (await a.expect(10, row => row[0] === 4)).subarray(1, 3);
      const joinFlag = async () => (await b.expect(10, row => row[0] === 8))[6] & 128;
      assert.equal(await joinFlag(), 128);
      a.send(13, Buffer.of(1, 66, 0));
      assert.equal(await joinFlag(), 0);
      a.send(13, Buffer.of(0, 66, 0));
      assert.deepEqual(await a.expect(13), online);
      assert.equal(await joinFlag(), 128);
      b.send(11, Buffer.of(8, ...room));
      assert.deepEqual((await b.expect(10, row => row[0] === 4)).subarray(1, 3), room);
    }
    tcp.destroy();
    assert.deepEqual(await a.expect(13), offline);
  } finally {
    tcp.destroy();
    ws.terminate();
  }
});

test('Deko Bloko TCP and WebSocket players share an authoritative match', {timeout: 10000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-deko-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'dekobloko', js5GameId: 7, gamecrc: 1, assetRoot: '/assets/dekobloko'};
  const assetDirectory = path.join(directory, game.assetRoot);
  await fs.mkdir(assetDirectory, {recursive: true});
  await fs.writeFile(path.join(assetDirectory, '255-255.bin'), Buffer.alloc(5));
  const runtime = createOnlineServer({catalog: new Map([['dekobloko', game]]), assets: directory,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener('dekobloko');
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const hostSocket = await open(url, 'dekobloko');
  const guestSocket = net.createConnection(listener.address().port, '127.0.0.1');
  await once(guestSocket, 'connect');
  let hostStream = createWebSocketStream(hostSocket);
  try {
    let host = await loginClient(hostStream, [14, 0], 1n);
    host.send(9);
    await host.expect(14);
    assert.equal((await host.expect(10, packet => packet[0] === 5)).readBigUInt64BE(1), host.playerId);
    const guest = await loginClient(guestSocket, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0], 2n);
    assert.notEqual(host.playerId, guest.playerId);
    assert.equal((await host.expect(10, packet => packet[0] === 5)).readBigUInt64BE(1), guest.playerId);
    guest.send(9);
    await guest.expect(14);
    host.send(11, Buffer.of(4));
    const room = await host.expect(10, packet => packet[0] === 4);
    const roomId = room.readUInt16BE(1);
    assert.equal(room.readBigUInt64BE(17), host.playerId);
    host.send(58);
    await host.expect(9, packet => packet.toString('latin1').includes('at least two players'));
    const invite = Buffer.alloc(9);
    invite[0] = 6;
    invite.writeBigUInt64BE(guest.playerId, 1);
    host.send(11, invite);
    assert.equal((await guest.expect(10, packet => packet[0] === 11)).readUInt16BE(1), roomId);
    guest.send(11, Buffer.of(8, roomId >>> 8, roomId & 255));
    assert.equal((await host.expect(10, packet => packet[0] === 6)).readBigUInt64BE(1), guest.playerId);
    assert.equal((await guest.expect(10, packet => packet[0] === 4)).readBigUInt64BE(17), host.playerId);
    assert.equal((await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId)).readBigUInt64BE(1), guest.playerId);
    host.send(58);
    const [hostStart, guestStart] = await Promise.all([host.expect(58), guest.expect(58)]);
    for (const start of [hostStart, guestStart]) {
      assert.equal(start.readUInt16BE(2), roomId);
      assert.equal(start[5], 2);
    }
    assert.deepEqual([hostStart[6], guestStart[6]], [0, 1]);
    for (const player of [host, guest]) {
      assert.equal((await player.expect(61))[0], 0);
      assert.equal((await player.expect(61))[0], 1);
    }
    const controls = Array(20).fill(0);
    host.send(60, Buffer.concat([Buffer.of(controls.length), packets.pack_5bit(controls)]));
    const relay = await guest.expect(63);
    assert.equal(relay[0], 0);
    assert.deepEqual(packets.decode_control_batch(relay.subarray(1)), controls);
    // A counter drift repairs only the owner. Its next batch must wait for
    // the snapshot acknowledgement. Reconnect in the middle of that wait.
    host.send(59, Buffer.of(99));
    const snapshot = await host.expect(61);
    assert.equal(snapshot[0], 0);
    const id = host.playerId;
    hostStream.destroy();
    await once(hostStream, 'close');
    hostStream = createWebSocketStream(await open(url, 'dekobloko'));
    host = await loginClient(hostStream, [14, 0], id, undefined, undefined, true);
    assert.equal(host.playerId, id);
    assert.deepEqual(await host.expect(58), hostStart);
    assert.deepEqual(await host.expect(61), snapshot);
    assert.equal((await host.expect(61))[0], 1);
    host.send(12, Buffer.concat([Buffer.of(1, 8), huffman.encode(Buffer.from('::resync'))]));
    assert.deepEqual(await host.expect(58), hostStart);
    assert.deepEqual(await host.expect(61), snapshot);
    assert.equal((await host.expect(61))[0], 1);
    host.send(59, Buffer.of(0));
    host.send(60, Buffer.concat([Buffer.of(controls.length), packets.pack_5bit(controls)]));
    assert.deepEqual(await guest.expect(63), relay);
    guest.send(62);
    assert.deepEqual(await host.expect(70), Buffer.of(0));
    assert.deepEqual(await guest.expect(70), Buffer.of(0));
    host.send(63);
    guest.send(63);
    await startFromRematchRoom(host, 60, 58);
    for (const player of [host, guest]) assert.equal((await player.expect(58)).readUInt16BE(2), roomId);
  } finally {
    hostStream.destroy();
    guestSocket.destroy();
  }
});

test('Arcanists shares rooms, chat and account preferences over TCP and WebSockets', {timeout: 10000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-arcanists-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'arcanistsmulti', js5GameId: 19, gamecrc: 1, assetRoot: '/assets/arcanistsmulti'};
  const assetDirectory = path.join(directory, game.assetRoot);
  await fs.mkdir(assetDirectory, {recursive: true});
  await fs.writeFile(path.join(assetDirectory, '255-255.bin'), Buffer.alloc(5));
  const stateFile = path.join(directory, 'state', game.internalName + '.json');
  const state = openCatalogState(stateFile);
  const account = state.authenticate({username: 'A', username_raw: 1n, password: 'hunter2'});
  createArcanistsProfiles({...state, send() {}}).award([account], [153], 0);
  const available = Buffer.from('0099000000000000000000', 'hex');
  const purchased = Buffer.from('0099000000000000000c00', 'hex');
  const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets: directory,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);

  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const web = createWebSocketStream(await open(url, game.internalName));
  const guest = createWebSocketStream(await open(url, game.internalName));
  const native = net.createConnection(listener.address().port, '127.0.0.1');
  const serverLengths = {0: 0, 5: -1, 10: -1, 11: -1, 13: -1, 14: 0, 15: 0, 74: 11};
  const clientLengths = {6: -1, 9: 0, 10: 0, 11: -1, 12: -1, 57: 0, 64: 34, 65: 0, 66: 1, 68: 0};
  const atMode = mode => packet => packet[0] === mode;
  const enterLobby = async (stream, preamble, accountId, expected = Buffer.alloc(11)) => {
    const player = await loginClient(stream, preamble, accountId, serverLengths, clientLengths);
    player.send(65);
    player.send(64, Buffer.alloc(34, 255), [2, 20]);
    player.send(9);
    player.send(0);
    assert.deepEqual(await player.expect(74), expected);
    assert.deepEqual(await player.expect(14), Buffer.alloc(0));
    assert.equal((await player.expect(10, atMode(23))).readBigUInt64BE(1), player.playerId);
    assert.deepEqual(await player.expect(0), Buffer.alloc(0));
    return player;
  };
  try {
    const browserPlayer = await enterLobby(web, [14, 0], 1n, available);
    browserPlayer.send(66, Buffer.of(3));
    assert.deepEqual(await browserPlayer.expect(74), available);
    browserPlayer.send(66, Buffer.of(2), [1]);
    assert.equal((await browserPlayer.expect(74)).readBigUInt64BE(2), 4n);
    browserPlayer.send(66, Buffer.of(3));
    assert.deepEqual(await browserPlayer.expect(74), purchased);
    const prefs = Buffer.alloc(27);
    prefs[1] = 2;
    const saved = Buffer.concat([Buffer.of(1, prefs.length), prefs, Buffer.alloc(4)]);
    const crc = saved.subarray(-4);
    crc.writeUInt32BE(accountRecordCrc(saved.subarray(0, -4)));
    browserPlayer.send(6, saved);
    assert.deepEqual(await browserPlayer.expect(5), Buffer.concat([Buffer.of(1), crc]));
    browserPlayer.send(10);
    assert.deepEqual(await browserPlayer.expect(15), Buffer.alloc(0));

    const nativePlayer = await enterLobby(native, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0], 1n, purchased);
    assert.equal(nativePlayer.playerId, browserPlayer.playerId);
    nativePlayer.send(68);
    assert.deepEqual(await nativePlayer.expect(74), Buffer.of(...Buffer.alloc(10), 1));
    assert.deepEqual(createArcanistsProfiles(openCatalogState(stateFile)).get(account),
      {earned: 0, purchases: 0n, prestige: 1});
    nativePlayer.send(6, Buffer.of(0));
    const reply = await nativePlayer.expect(5);
    assert.deepEqual(reply.subarray(0, -4), Buffer.concat([Buffer.of(0, prefs.length), prefs]));
    assert.equal(reply.readUInt32BE(reply.length - 4), accountRecordCrc(reply.subarray(0, -4)));

    const guestPlayer = await enterLobby(guest, [14, 0], 2n);
    assert.equal((await nativePlayer.expect(10, atMode(5))).readBigUInt64BE(1), guestPlayer.playerId);
    nativePlayer.send(11, Buffer.of(4, 2, 132, 6, 9, 1));
    const room = await nativePlayer.expect(10, atMode(4));
    const roomId = room.readUInt16BE(1);
    assert.deepEqual(room.subarray(3, 9), Buffer.of(2, 4, 152, 6, 9, 1));
    assert.equal(room.readBigUInt64BE(15), nativePlayer.playerId);
    assert.equal((await guestPlayer.expect(10, atMode(8))).readUInt16BE(1), roomId);

    guestPlayer.send(11, Buffer.of(8, roomId >>> 8, roomId & 255));
    assert.equal((await nativePlayer.expect(10, atMode(6))).readBigUInt64BE(1), guestPlayer.playerId);
    assert.equal((await guestPlayer.expect(10, atMode(4))).readUInt16BE(1), roomId);
    await nativePlayer.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guestPlayer.playerId);
    const direct = Buffer.from('Private test');
    guestPlayer.send(12, Buffer.concat([Buffer.of(2, 65, 0, direct.length), huffman.encode(direct)]));
    for (const [peer, from, echo] of [[nativePlayer, guestPlayer, false], [guestPlayer, nativePlayer, true]]) {
      const pm = await peer.expect(11, atMode(2));
      assert.equal(pm.readBigUInt64BE(2), from.playerId);
      assert.equal(pm.readUIntBE(10, 5) === 0, echo);
      const offset = pm.indexOf(0, 16) + 1;
      assert.equal(huffman.decode(pm.subarray(offset + 1), pm[offset]), direct.toString());
    }
    const message = Buffer.from('Hello Arcanists');
    guestPlayer.send(12, Buffer.concat([Buffer.of(0, message.length), huffman.encode(message)]));
    const chat = await nativePlayer.expect(11);
    assert.equal(chat[0], 1);
    assert.equal(chat.readBigUInt64BE(2), guestPlayer.playerId);
    const roomOffset = chat.indexOf(0, 11) + 1;
    assert.equal(chat.readUInt16BE(roomOffset), roomId);
    const messageOffset = chat.indexOf(0, roomOffset + 2) + 1;
    assert.equal(huffman.decode(chat.subarray(messageOffset + 1), chat[messageOffset]), message.toString());

    nativePlayer.send(57);
    assert.equal((await nativePlayer.expect(11))[0], 129);
    nativePlayer.send(10);
    const left = await guestPlayer.expect(10, atMode(19));
    assert.equal(left.readBigUInt64BE(1), nativePlayer.playerId);
    assert.equal(left[9], 4);
    const inherited = await guestPlayer.expect(10, atMode(20));
    assert.equal(inherited.readBigUInt64BE(13), guestPlayer.playerId);
    guestPlayer.send(11, Buffer.of(5, 3, 132, 0, 3, 0));
    assert.equal((await guestPlayer.expect(10, atMode(20)))[1], 3);
    await nativePlayer.expect(15);
    guestPlayer.send(10);
    assert.deepEqual(await guestPlayer.expect(15), Buffer.alloc(0));
  } finally {
    web.destroy();
    guest.destroy();
    native.destroy();
  }
});

const arcanistsPack = process.env.ARCANISTS_GAMEPACK ||
  path.join(import.meta.dirname, '../../../.work/gamepacks/arcanistsmulti.jar');

test('Arcanists simulates turns across TCP and WebSockets with spectator replay', {
  timeout: 150000,
  skip: !process.env.FUNORB_PUBLIC_DIR || !existsSync(arcanistsPack),
}, async t => {
  const assets = process.env.FUNORB_PUBLIC_DIR;
  const game = loadCatalogGames(path.join(assets, 'game-catalog.json')).get('arcanistsmulti');
  const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-arcanists-match-'));
  t.after(() => fs.rm(stateDirectory, {recursive: true, force: true}));
  const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets, stateDirectory,
    origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = 'http://127.0.0.1:' + runtime.server.address().port;
  const streams = [net.createConnection(listener.address().port, '127.0.0.1'),
    createWebSocketStream(await open(url, game.internalName)), createWebSocketStream(await open(url, game.internalName))];
  const outfit = Buffer.concat([Buffer.alloc(18), Buffer.of(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 255, 255, 255, 255)]);
  try {
    const serverLengths = {0: 0, 6: -2, 10: -1, 11: -1, 13: -1, 14: 0, 15: 0,
      57: -2, 58: -2, 59: 0, 60: 1, 61: 0, 62: 2, 63: 16,
      64: 0, 65: 1, 66: 4, 67: 2, 68: 1, 69: 1, 70: 1, 71: 1, 74: 11};
    const clientLengths = {0: 0, 7: 2, 9: 0, 11: -1, 12: -1, 57: 0, 58: 13,
      59: 0, 60: 0, 61: 0, 63: 1, 64: 34, 65: 0, 66: 1, 67: 4, 68: 0};
    const [host, guest, viewer] = await Promise.all(streams.map(async (stream, i) => {
      const preamble = i ? [14, 0] : [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0];
      const client = await loginClient(stream, preamble, BigInt(i + 1), serverLengths, clientLengths);
      client.send(64, outfit);
      client.send(9);
      await client.expect(14);
      return client;
    }));
    // Pack the 7 clock, 10 arena and 2 team settings consecutively, low bit first.
    for (const player of [host, guest]) {
      player.send(11, Buffer.of(0));
      await player.expect(10, packet => packet[0] === 2);
      player.send(11, Buffer.of(2, 1, 0, 2, 2, 4, 2));
      assert.deepEqual(await player.expect(10, packet => packet[0] === 3), Buffer.of(3, 1, 0, 2, 2, 4, 2));
    }
    const room = (await host.expect(10, packet => packet[0] === 4)).subarray(1, 3);
    const opening = await host.expect(57);
    assert.deepEqual(opening.subarray(0, 8), Buffer.of(1, 2, 0, 1, 3, 232, 2, 0));
    assert.deepEqual(await guest.expect(57), Buffer.of(...opening.subarray(0, 7), 1, ...opening.subarray(8)));
    const first = opening.at(-1);
    const players = [host, guest];
    const current = players[first];
    let other = players[1 - first];
    other.send(0);
    await other.expect(0);
    const checksums = [];
    for (let round = 0; round < 3; round++) {
      const turn = (round + first) % 2;
      const player = players[turn];
      for (const peer of players) {
        await peer.expect(61);
        assert.equal((await peer.expect(62)).readUInt16BE(), 4500);
      }
      const move = Buffer.of(round, 0, turn, 0, round + 1, 0, 0, 0, 1, 0, 0, 158, 1);
      players[1 - turn].send(58, move);
      const opponentMove = Buffer.from(move);
      opponentMove[2] = 1 - turn;
      player.send(58, opponentMove);
      player.send(58, move, [3, 9]);
      player.send(58, move);
      for (const peer of players) assert.deepEqual((await peer.expect(63)).subarray(4), move.subarray(1));
      if (round === 2) {
        const cast = new packets.PacketBuilder().u8(round).u16(turn).u16(910).u16(400)
          .u16(810).u16(300).u8(0).u8(44).finish();
        player.send(58, cast);
        for (const peer of players) assert.deepEqual((await peer.expect(63)).subarray(4), cast.subarray(1));
      } else {
        player.send(63, Buffer.of(round));
      }
      for (const peer of players) {
        await peer.expect(64);
        assert.deepEqual(await peer.expect(65), Buffer.of(0));
      }
      const checksum = await host.expect(66);
      checksums.push(checksum.readInt32BE());
      assert.deepEqual(await guest.expect(66), checksum);
    }
    let spectator = viewer;
    spectator.send(11, Buffer.of(10, ...room));
    const replayOpening = await spectator.expect(58);
    assert.deepEqual(replayOpening, Buffer.of(...opening.subarray(0, 7), 255, ...opening.subarray(8)));
    const replay = [replayOpening.toString('base64')];
    for (const [round, checksum] of checksums.entries()) {
      for (const opcode of [61, 63, ...(round === 2 ? [63] : []), 64, 65, 66]) {
        const payload = await spectator.expect(opcode);
        replay.push(String(opcode), payload.toString('base64'));
        if (opcode === 66) assert.equal(payload.readInt32BE(), checksum);
      }
    }
    if (spawnSync('javac', ['-version']).status === 0) {
      const probe = path.join(import.meta.dirname, '../test/ArcanistsReplayProbe.java');
      const classpath = [stateDirectory, arcanistsPack, path.join(import.meta.dirname, '../../../lib/dekobloko-stubs.jar')].join(path.delimiter);
      const compile = spawnSync('javac', ['--release', '8', '-cp', classpath, '-d', stateDirectory, probe]);
      assert.equal(compile.status, 0, String(compile.stderr));
      const resumed = Buffer.from(opening);
      resumed[7] = 1 - first;
      resumed[resumed.length - 1] |= 128;
      for (const header of [replayOpening, resumed]) {
        const native = spawnSync('java', ['-Djava.awt.headless=true', '-cp', classpath, 'ArcanistsReplayProbe',
          path.join(assets, game.assetRoot), header.toString('base64'), ...replay.slice(1),
          '67', Buffer.of(first, 1 << (1 - first)).toString('base64')], {timeout: 20000});
        assert.equal(native.status, 0, String(native.stderr));
        assert.equal(String(native.stdout).trim(), '3 ' + wandCosts.join(''));
      }
    }
    const time = (await spectator.expect(62)).readUInt16BE();
    assert.ok(time > 0);
    for (const peer of players) await peer.expect(62);
    const seat = 1 - first;
    const movement = Buffer.of(3, 0, seat, 0, 4, 0, 0, 0, 1, 0, 0, 158, 1);
    other.send(58, movement);
    for (const peer of [...players, spectator]) assert.deepEqual((await peer.expect(63)).subarray(4), movement.subarray(1));
    async function verifyRecovery(client, index) {
      const restored = Buffer.from(opening);
      restored[7] = index;
      restored[restored.length - 1] |= 128;
      assert.deepEqual(await client.expect(index === 255 ? 58 : 57), restored);
      for (let i = 1; i < replay.length; i += 2) {
        assert.deepEqual(await client.expect(Number(replay[i])), Buffer.from(replay[i + 1], 'base64'));
      }
      await client.expect(61);
      assert.deepEqual((await client.expect(63)).subarray(4), movement.subarray(1));
      const live = (await client.expect(62)).readUInt16BE();
      assert.ok(live > 0 && live <= time, 'the current timer did not restart');
    }
    const mismatch = Buffer.alloc(4);
    mismatch.writeInt32BE(checksums.at(-1) ^ 1);
    spectator.send(67, mismatch);
    await verifyRecovery(spectator, 255);
    streams[2].destroy();
    await current.expect(10, packet => packet[0] === 6 && packet.readBigUInt64BE(1) === viewer.playerId);
    streams[2] = createWebSocketStream(await open(url, game.internalName));
    spectator = await loginClient(streams[2], [14, 0], viewer.playerId, serverLengths, clientLengths, true);
    await verifyRecovery(spectator, 255);
    current.send(12, Buffer.concat([Buffer.of(1, 8), huffman.encode(Buffer.from('::resync'))]));
    await verifyRecovery(current, first);
    other.send(67, mismatch);
    await verifyRecovery(other, seat);
    const id = other.playerId;
    streams[seat].destroy();
    await once(streams[seat], 'close');
    streams[seat] = createWebSocketStream(await open(url, game.internalName));
    other = players[seat] = await loginClient(streams[seat], [14, 0], id, serverLengths, clientLengths, true);
    assert.equal(other.playerId, id);
    await verifyRecovery(other, seat);
    await new Promise(resolve => setTimeout(resolve, 200));
    movement[4] = 0; // the new client starts its sequence at zero
    other.send(58, movement);
    for (const peer of [...players, spectator]) assert.deepEqual((await peer.expect(63)).subarray(4), movement.subarray(1));
    current.send(59);
    assert.deepEqual(await other.expect(68), Buffer.of(1 << first));
    other.send(60);
    for (const peer of [...players, spectator]) {
      assert.deepEqual(await peer.expect(69), Buffer.of(1 << (1 - first)));
      assert.deepEqual(await peer.expect(67), Buffer.of(first, 1 << (1 - first)));
    }
    const earned = Buffer.of(0, 1, ...Buffer.alloc(9));
    assert.deepEqual(await current.expect(74), earned);
    other.send(65);
    assert.deepEqual(await other.expect(74), Buffer.alloc(11));
    current.send(66, Buffer.of(0));
    assert.deepEqual(await current.expect(74), earned);
    current.send(68);
    assert.deepEqual(await current.expect(74), earned);
    spectator.send(11, Buffer.of(10, 0, 0));
    await spectator.expect(59);
    // A spectator entering the concluded room watches the battle from
    // turn one. Recovery above must still skip every historical clock.
    spectator.send(11, Buffer.of(10, ...room));
    assert.deepEqual(await spectator.expect(58), replayOpening);
    assert.deepEqual(await spectator.expect(60), Buffer.of(50));
    for (let i = 1; i < replay.length; i += 2) {
      const opcode = Number(replay[i]);
      assert.deepEqual(await spectator.expect(opcode), Buffer.from(replay[i + 1], 'base64'));
      if (opcode === 61) assert.equal((await spectator.expect(62)).readUInt16BE(), 4500);
    }
    await spectator.expect(61);
    assert.equal((await spectator.expect(62)).readUInt16BE(), 4500);
    const beforeMoves = performance.now();
    assert.equal((await spectator.expect(63)).readUInt16BE(6), 4);
    assert.equal((await spectator.expect(63)).readUInt16BE(6), 0);
    assert.ok(performance.now() - beforeMoves >= 100, 'playback preserves the pause between moves');
    assert.deepEqual(await spectator.expect(67), Buffer.of(first, 1 << (1 - first)));
    spectator.send(11, Buffer.of(10, 0, 0));
    await spectator.expect(59);
    const rankings = await requestRankings(current, 10);
    assert.deepEqual(rankings[0], {name: null, wins: 1, draws: 0, losses: 0, rating: 1016});
    assert.equal(rankings[1].losses, 1);
    assert.equal(rankings[1].rating, 984);
    const saved = openCatalogState(path.join(stateDirectory, game.internalName + '.json'));
    const profiles = createArcanistsProfiles(saved);
    assert.deepEqual(profiles.get(current), {earned: 1, purchases: 0n, prestige: 0});
    assert.equal(profiles.get(other).earned, 0);
    const ratings = openTurnGameRatings(saved.storage, saved.accountNameForId);
    assert.deepEqual(ratings.get(current), {rating: 1016, games: 1, wins: 1, losses: 0, draws: 0});
    current.send(61);
    assert.deepEqual(await other.expect(70), Buffer.of(1 << first));
    other.send(61);
    const [rematchHost, rematchGuest] = players;
    for (const peer of players) {
      assert.deepEqual(await peer.expect(70, p => p[0] === 3), Buffer.of(3));
      assert.deepEqual(await peer.expect(10, p => p[0] === 9), Buffer.of(9, ...room, 0));
    }
    const nextRoom = await rematchHost.expect(10, packet => packet[0] === 4);
    assert.notDeepEqual(nextRoom.subarray(1, 3), room);
    assert.deepEqual(nextRoom.subarray(3, 9), Buffer.of(2, 4, 152, 1, 3, 0));
    const idBytes = nextRoom.subarray(1, 3);
    assert.deepEqual(await rematchGuest.expect(10, p => p[0] === 11), Buffer.of(11, ...idBytes));
    const hidden = await rematchGuest.expect(10, p => p[0] === 6);
    assert.equal(hidden.readBigUInt64BE(1), rematchGuest.playerId);
    assert.equal(hidden[9], 1);
    assert.deepEqual(await rematchGuest.expect(10, p => p[0] === 13), Buffer.of(13, ...idBytes, 0));
    assert.deepEqual((await rematchGuest.expect(10, p => p[0] === 4)).subarray(1, 3), idBytes);
    for (const peer of players) {
      for (const member of players) {
        const row = await peer.expect(10, p => p[0] === 18);
        assert.equal(row.readBigUInt64BE(1), member.playerId);
      }
      await peer.expect(10, p => p[0] === 8 && p[3] === 2);
      await peer.expect(10, p => p[0] === 20);
      await peer.expect(59);
    }
    rematchHost.send(57);
    for (const peer of players) {
      assert.equal((await peer.expect(57))[3], 0);
      await peer.expect(62);
      peer.send(59);
    }
    for (const peer of players) assert.deepEqual(await peer.expect(67), Buffer.of(255, 0));
    current.send(65);
    assert.deepEqual(await current.expect(74), earned);
    assert.deepEqual(await requestRankings(current, 10), rankings);
  } finally {
    for (const stream of streams) stream.destroy();
  }
});

async function lobbyTransportPair(t, internalName, js5GameId) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-' + internalName + '-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName, js5GameId, gamecrc: 1, assetRoot: '/assets/' + internalName};
  await fs.mkdir(path.join(directory, game.assetRoot), {recursive: true});
  await fs.writeFile(path.join(directory, game.assetRoot, '255-255.bin'), Buffer.alloc(5));
  const options = {catalog: new Map([[game.internalName, game]]), assets: directory,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey};
  const runtime = createOnlineServer(options);
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = 'http://127.0.0.1:' + runtime.server.address().port;
  const web = createWebSocketStream(await open(url, game.internalName));
  const tcpPlayer = net.createConnection(listener.address().port, '127.0.0.1');
  return {web, tcpPlayer, url, directory, game, runtime, options};
}

const kickaboutPack = process.env.KICKABOUT_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/kickabout.jar');
const hasKickaboutEngine = existsSync(kickaboutPack) && existsSync(path.join(
  process.env.JAVA_TOOLS_DIR || path.resolve(import.meta.dirname, '../../../../java-tools'), 'src/core/jvm.js'));

test('Kickabout sends a starter club, saves preferences and shares rooms between TCP and WebSockets', {timeout: 40000}, async t => {
  const {web, tcpPlayer, url, directory, game} = await lobbyTransportPair(t, 'kickabout', 69);
  const connect = (stream, preamble, id) => loginClient(stream, preamble, id,
    {3: -1, 10: -1, 11: -1, 13: -1, 14: 0, 15: 0, 64: -2, 65: -2, 66: 0, 68: -1, 69: -2, 70: -2, 74: -1},
    {4: -1, 9: 0, 10: 0, 11: -1, 50: 0, 57: 4, 65: 3, 69: 4, 73: 1, 74: 2, 75: 1, 81: -2});
  try {
    const host = await connect(web, [14, 0], 1n);
    const guest = await connect(tcpPlayer, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0], 2n);
    const club = await host.expect(70), second = await guest.expect(70);
    assert.equal(club.length, 200);
    assert.equal(club.readBigUInt64BE(), 1n);
    assert.equal(second.readBigUInt64BE(), 2n);
    assert.equal(club.readUInt32BE(13), 500);
    assert.equal(club.readUInt16BE(44), 15);
    host.send(4, Buffer.of(2));
    assert.deepEqual(await host.expect(3), Buffer.of(0, 1, 0, 0, 0, 0));
    host.send(65, Buffer.of(33, 99, 5), [1, 2]);
    host.send(69, Buffer.of(0, 0, 0, 17));
    const order = [1, 0, 3, 2, 4, 5, 6, 7, 8];
    const edited = kickaboutClub('A', {music: 33, sound: 99, hints: 17, options: 5,
      kit: 2, primary: 4, secondary: 22, money: 0, pitches: 0x131, pitch: 0x11, order});
    host.send(81, Buffer.of(5, 1, 4, 2, 1, 5, 4, 1, 6, 22, 1, 7, 1, 1, 1, 9, ...order), [2, 4, 12]);
    // A bad edit must roll back earlier edits in the same packet.
    for (const invalid of [[4, 3], [5, 32], [7, 1, 1], [7, 1, 2], [8, 2, 1], [9, ...Array(9).fill(0)], [9, 0]]) {
      host.send(81, Buffer.of(2, 1, 5, 19, 1, ...invalid));
      assert.deepEqual(await host.expect(70), edited);
    }
    host.send(81, Buffer.of(1, 1, 8, 2, 0));
    edited[43] = 2;
    for (const player of [host, guest]) {
      player.send(9);
      await player.expect(14);
    }
    for (const options of [[2, 0, 0, 0, 1], [4, 0, 1, 0, 0], [16, 0, 0, 1, 0], [8, 2, 0, 1, 0]]) {
      const [size, ...settings] = options;
      host.send(11, Buffer.of(4, size, 132, ...settings));
    }
    const opening = await host.expect(10, packet => packet[0] === 4);
    assert.deepEqual(opening.subarray(3, 10), Buffer.of(8, 4, 152, 2, 0, 1, 0));
    const room = opening.subarray(1, 3);
    await guest.expect(10, packet => packet[0] === 8);
    guest.send(11, Buffer.of(8, ...room));
    assert.deepEqual((await guest.expect(10, packet => packet[0] === 4)).subarray(1, 3), room);
    await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
    const pack = kickaboutPack;
    if (hasKickaboutEngine) {
      host.send(50);
      const phase = n => payload => ((payload.readUInt16BE(4) >> 7) & 7) === n;
      for (const [seat, player] of [host, guest].entries()) {
        const opening = await player.expect(64);
        assert.deepEqual(opening.subarray(0, 7), Buffer.of(0, 0, 2, 3, 0, 1, 2));
        assert.equal(opening[opening.length - 120], seat);
        await player.expect(69, phase(1));
        const ping = await player.expect(74);
        assert.equal(ping.length, 8);
        player.send(57, ping.subarray(0, 4));
        player.send(75, Buffer.of(4));
      }
      for (const player of [host, guest]) {
        await player.expect(69, phase(2));
        player.send(73, Buffer.of(1));
        player.send(73, Buffer.of(2));
      }
      for (const player of [host, guest]) {
        await player.expect(69, phase(3));
        player.send(74, Buffer.of(0, 8));
        player.send(74, Buffer.of(255, 255));
      }
      const kickoff = await host.expect(69, phase(4));
      assert.deepEqual(await guest.expect(69, phase(4)), kickoff);
      const delta = await host.expect(68);
      assert.ok(delta[0] > 0 && delta.readInt32BE(1) !== 0);
      assert.deepEqual(await guest.expect(68), delta);
      const spectatorStream = createWebSocketStream(await open(url, game.internalName));
      try {
        const spectator = await connect(spectatorStream, [14, 0], 3n);
        await spectator.expect(70);
        spectator.send(9);
        await spectator.expect(14);
        spectator.send(11, Buffer.of(10, ...room));
        assert.equal((await spectator.expect(65)).at(-3), 255);
        await spectator.expect(69, phase(4));
        assert.ok((await spectator.expect(68))[0] > 0);
        spectator.send(10);
        await spectator.expect(66);
      } finally {
        spectatorStream.destroy();
      }
      for (const player of [host, guest]) player.send(75, Buffer.of(2));
      for (const player of [host, guest]) {
        await player.expect(69, phase(5));
        player.send(75, Buffer.of(3));
      }
      await startFromRematchRoom(host, 66, 50);
      await host.expect(64);
      await guest.expect(64);
      await host.expect(69, phase(1));
    }
    host.send(10);
    await host.expect(15);
    const reconnect = createWebSocketStream(await open(url, game.internalName));
    let restored;
    try {
      const returning = await connect(reconnect, [14, 0], 1n);
      assert.equal(returning.playerId, host.playerId);
      restored = await returning.expect(70);
      assert.deepEqual(restored, edited);
    } finally { reconnect.destroy(); }
    if (existsSync(pack) && spawnSync('javac', ['-version']).status === 0) {
      const probe = path.join(import.meta.dirname, '../test/KickaboutClubProbe.java');
      const classpath = [directory, pack, path.join(import.meta.dirname, '../../../lib/dekobloko-stubs.jar')].join(path.delimiter);
      const compile = spawnSync('javac', ['--release', '8', '-cp', classpath, '-d', directory, probe]);
      assert.equal(compile.status, 0, String(compile.stderr));
      const profiles = [club, second, kickaboutClub('Hello World'), kickaboutClub('A1B2C3D4E5F6'), restored];
      const native = spawnSync('java', ['-Djava.awt.headless=true', '-cp', classpath, 'KickaboutClubProbe',
        ...profiles.map(data => data.toString('base64'))], {timeout: 5000});
      assert.equal(native.status, 0, String(native.stderr));
    }
  } finally {
    web.destroy();
    tcpPlayer.destroy();
  }
});

test('Kickabout persists transfers and gear from a WebSocket session to a restarted TCP server', {timeout: 10000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-kickabout-shop-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'kickabout', js5GameId: 69, gamecrc: 1, assetRoot: '/assets/kickabout'};
  await fs.mkdir(path.join(directory, game.assetRoot), {recursive: true});
  await fs.writeFile(path.join(directory, game.assetRoot, '255-255.bin'), Buffer.alloc(5));
  const options = {catalog: new Map([[game.internalName, game]]), assets: directory,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey};
  const login = (stream, preamble) => loginClient(stream, preamble, 1n, {0: 0, 70: -2}, {0: 0, 81: -2});
  const browser = createOnlineServer(options);
  let snapshot;
  try {
    browser.server.listen(0, '127.0.0.1');
    await once(browser.server, 'listening');
    const url = 'http://127.0.0.1:' + browser.server.address().port;
    const stream = createWebSocketStream(await open(url, game.internalName));
    const account = await login(stream, [14, 0]);
    await account.expect(70);
    account.send(81, Buffer.of(2, 1, 0, 1, 1, 1, 2, 4, 0, 4), [1, 2, 5]);
    // The following sale must be rolled back when the next action tries to sell that slot again.
    account.send(81, Buffer.of(2, 1, 1, 4, 1, 1, 4));
    snapshot = await account.expect(70);
    assert.equal(snapshot.readUInt16BE(44), 31);
    assert.equal(snapshot.readUInt32BE(13), 400);
    assert.equal(snapshot[46 + 4 * 13 + 10], 5);
    assert.equal(snapshot[46 + 5 * 13 + 9 + 2 + 4], 0x10);
    stream.destroy();
  } finally { await browser.close(); }
  const native = createOnlineServer(options);
  try {
    const listener = native.createTcpListener(game.internalName);
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const stream = net.createConnection(listener.address().port, '127.0.0.1');
    const account = await login(stream, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0]);
    assert.deepEqual(await account.expect(70), snapshot);
    account.send(81, Buffer.of(1, 1, 1, 4));
    account.send(81, Buffer.of(1, 1, 1, 4));
    const sold = await account.expect(70);
    assert.equal(sold.readUInt16BE(44), 15);
    assert.equal(sold.readUInt32BE(13), 405);
    assert.equal(sold[46 + 4 * 13 + 9 + 2 + 4], 0x10);
    stream.destroy();
  } finally { await native.close(); }
});

test('Kickabout rated filters, cancellation, result, unrated rematch and standings after restart', {timeout: 30000}, async t => {
  const {web, tcpPlayer, game, runtime, options} = await lobbyTransportPair(t, 'kickabout', 69);
  t.after(() => { web.destroy(); tcpPlayer.destroy(); });
  const mode = value => payload => payload[0] === value;
  const phase = n => payload => ((payload.readUInt16BE(4) >> 7) & 7) === n;
  const connect = async (stream, id) => {
    const client = await loginClient(stream, [14, 0], id,
      {...packets.SERVER_PACKET_LENGTHS, 64: -2, 65: -2, 66: 0, 68: -1, 69: -2, 70: -2, 74: -1},
      {...packets.CLIENT_PACKET_LENGTHS, 73: 1, 74: 2, 75: 1});
    await client.expect(70);
    client.send(9);
    await client.expect(14);
    return client;
  };
  const host = await connect(web, 1n), guest = await connect(tcpPlayer, 2n);
  const clients = [host, guest];
  for (const player of clients) {
    assert.deepEqual(await player.expect(10, mode(22)), Buffer.of(22, 5, 220, 0));
    player.send(11, Buffer.of(0));
    await player.expect(10, mode(2));
  }
  async function search(player, criterion, clock) {
    const filters = [1, criterion, 2, clock, 0];
    player.send(11, Buffer.of(2, ...filters));
    assert.deepEqual(await player.expect(10, mode(3)), Buffer.of(3, ...filters));
  }
  await search(host, 1, 2);
  // League, average stats and different clocks cannot match this search.
  for (const [criterion, clock] of [[2, 2], [3, 2], [1, 4]]) {
    await search(guest, criterion, clock);
    guest.send(11, Buffer.of(3));
    assert.deepEqual(await guest.expect(10, p => p[0] === 2 || p[0] === 4), Buffer.of(2));
  }
  await search(guest, 0, 0);
  for (const player of clients) {
    const room = await player.expect(10, mode(4));
    assert.equal(room[5] & 32, 32);
    assert.deepEqual(room.subarray(6, 10), Buffer.of(1, 0, 0, 0));
  }
  if (!hasKickaboutEngine) {
    for (const player of clients) await player.expect(11);
    assert.deepEqual(await requestRankings(host, 10), []);
    return;
  }
  for (const player of clients) {
    assert.deepEqual((await player.expect(64)).subarray(0, 7), Buffer.of(1, 0, 1, 3, 0, 0, 2));
    assert.equal((await player.expect(69, phase(1))).readUInt16BE(), 1500);
    player.send(75, Buffer.of(4));
  }
  for (const player of clients) {
    await player.expect(69, phase(2));
    player.send(73, Buffer.of(2));
  }
  for (const player of clients) {
    await player.expect(69, phase(3));
    player.send(74, Buffer.of(255, 255));
  }
  for (const player of clients) await player.expect(69, phase(4));
  guest.send(75, Buffer.of(1));
  guest.send(75, Buffer.of(1));
  for (const [seat, player] of clients.entries()) {
    assert.deepEqual(await player.expect(10, mode(22)), Buffer.of(22, 5, seat ? 204 : 236, 1));
    const result = await player.expect(69, phase(5));
    assert.equal(result.readUInt16BE(), 1516);
    // Winner is home. Only the home player belongs in the "won" column.
    const resultOffset = Math.ceil((2 * 19 + 3 + 2 + 34 + 30 + 32) / 8) + 8 * 13;
    assert.equal(result[resultOffset] >>> 4, 0b0111);
    if (seat === 1) assert.equal(result[resultOffset] & 4, 0);
  }
  const standings = [{name: null, wins: 1, draws: 0, losses: 0, rating: 1516},
    {name: 'B', wins: 0, draws: 0, losses: 1, rating: 1484}];
  assert.deepEqual(await requestRankings(host, 10), standings);
  for (const player of clients) player.send(75, Buffer.of(3));
  await startFromRematchRoom(host, 66, 50);
  for (const player of clients) assert.equal((await player.expect(64))[0], 0);
  await runtime.close();
  const restarted = createOnlineServer(options);
  t.after(() => restarted.close());
  const listener = restarted.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const stream = net.createConnection(listener.address().port, '127.0.0.1');
  t.after(() => stream.destroy());
  const returning = await connect(stream, 1n);
  assert.deepEqual(await returning.expect(10, mode(22)), Buffer.of(22, 5, 236, 1));
  assert.deepEqual(await requestRankings(returning, 10), standings);
});

test('Void Hunters shares its three room types between TCP and WebSockets', {timeout: 10000}, async t => {
  const {web, tcpPlayer, game} = await lobbyTransportPair(t, 'voidhunters', 92);
  const enter = async (stream, preamble, id) => {
    const client = await loginClient(stream, preamble, id, {10: -1, 11: -1, 13: -1, 14: 0, 15: 0},
      {9: 0, 10: 0, 11: -1, 12: -1, 57: 0, 69: 1, 71: 0});
    client.send(71);
    client.send(69, Buffer.of(1), [1]);
    client.send(9);
    await client.expect(14);
    assert.equal((await client.expect(10, packet => packet[0] === 23)).readBigUInt64BE(1), client.playerId);
    return client;
  };
  try {
    const host = await enter(web, [14, 0], 1n);
    const guest = await enter(tcpPlayer, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0], 2n);
    for (const [capacity, type] of [[5, 0], [8, 1], [6, 2], [2, 3], [8, 0]]) {
      host.send(11, Buffer.of(4, capacity, 132, type));
    }
    const opening = await host.expect(10, packet => packet[0] === 4);
    const room = opening.subarray(1, 3);
    assert.deepEqual(opening.subarray(3, 7), Buffer.of(8, 4, 152, 0));
    const nextRow = () => guest.expect(10, packet => packet[0] === 8 && packet.subarray(1, 3).equals(room));
    assert.deepEqual((await nextRow()).subarray(3, 8), Buffer.of(1, 8, 4, 152, 0));
    for (const [capacity, type, expected] of [[6, 1, 1], [6, 2, 1], [4, 2, 2]]) {
      host.send(11, Buffer.of(5, capacity, 132, type));
      assert.deepEqual((await nextRow()).subarray(4, 8), Buffer.of(capacity, 4, 152, expected));
    }
    guest.send(11, Buffer.of(8, ...room));
    assert.deepEqual((await guest.expect(10, packet => packet[0] === 4)).subarray(1, 3), room);
    await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
    const message = Buffer.from('Hello pilots');
    guest.send(12, Buffer.concat([Buffer.of(1, message.length), huffman.encode(message)]));
    const chat = await host.expect(11);
    assert.equal(chat[0], 1);
    assert.equal(chat.readBigUInt64BE(2), guest.playerId);
    guest.send(10);
    await guest.expect(15);
    assert.equal((await host.expect(10, packet => packet[0] === 19)).readBigUInt64BE(1), guest.playerId);
  } finally {
    web.destroy();
    tcpPlayer.destroy();
  }
});

test('Steel Sentinels accepts its design packet and enters an unrated room', {timeout: 10000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-steelsentinels-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'steelsentinels', js5GameId: 71, gamecrc: 1, assetRoot: '/assets/steelsentinels'};
  const assetDirectory = path.join(directory, game.assetRoot);
  await fs.mkdir(assetDirectory, {recursive: true});
  await fs.writeFile(path.join(assetDirectory, '255-255.bin'), Buffer.alloc(5));
  const url = await start(t, new Map([[game.internalName, game]]), directory, path.join(directory, 'state'));
  const stream = createWebSocketStream(await open(url, game.internalName));
  try {
    const player = await loginClient(stream, [14, 0], 1n, {0: 0, 10: -1, 14: 0}, {11: -1, 63: -1});
    for (const opcode of [65, 68, 70]) player.send(opcode);
    player.send(63, Buffer.of(4, 1, 2, 3, 4), [1, 3]);
    player.send(9);
    await player.expect(14);
    const mode = value => packet => packet[0] === value;
    assert.equal((await player.expect(10, mode(23))).readBigUInt64BE(1), player.playerId);
    player.send(11, Buffer.of(4, 12, 132, 1, 2, 5));
    const room = await player.expect(10, mode(4));
    assert.deepEqual(room.subarray(3, 9), Buffer.of(12, 4, 152, 1, 2, 5));
    assert.equal(room.readBigUInt64BE(15), player.playerId);
    player.send(0);
    await player.expect(0);
  } finally {
    stream.destroy();
  }
});

test('Chess players share moves, clocks and spectator replay across TCP and WebSockets', {timeout: 10000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-chess-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'chess', js5GameId: 14, gamecrc: 1, assetRoot: '/assets/chess'};
  const assetDirectory = path.join(directory, game.assetRoot);
  await fs.mkdir(assetDirectory, {recursive: true});
  await fs.writeFile(path.join(assetDirectory, '255-255.bin'), Buffer.alloc(5));
  const runtime = createOnlineServer({catalog: new Map([['chess', game]]), assets: directory,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener('chess');
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const hostStream = createWebSocketStream(await open(url, 'chess'));
  const spectatorStream = createWebSocketStream(await open(url, 'chess'));
  const guestSocket = net.createConnection(listener.address().port, '127.0.0.1');
  const serverLengths = {0: 0, 10: -1, 13: -1, 14: 0, 15: 0, 57: -2, 58: -2, 59: 0, 60: 7, 61: 5, 62: 1, 63: 1};
  const connectChess = (stream, id, preamble = [14, 0]) => loginClient(stream, preamble, id, serverLengths, {11: -1});
  const atMode = mode => packet => packet[0] === mode;
  const encodeMove = (token, from, to) => Buffer.of(token, 0, from, 0, to, 0);
  try {
    const host = await connectChess(hostStream, 1n);
    const guest = await connectChess(guestSocket, 2n, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0]);
    const spectator = await connectChess(spectatorStream, 3n);
    for (const player of [host, guest, spectator]) {
      player.send(9);
      await player.expect(14);
      assert.equal((await player.expect(10, atMode(23))).readBigUInt64BE(1), player.playerId);
    }
    host.send(11, Buffer.of(4, 2, 128, 6));
    const room = await host.expect(10, atMode(4));
    assert.deepEqual(room.subarray(3, 7), Buffer.of(2, 0, 152, 6));
    assert.equal(room.readBigUInt64BE(13), host.playerId);
    const roomId = room.readUInt16BE(1);
    const action = opcode => Buffer.of(opcode, roomId >>> 8, roomId & 255);
    guest.send(11, action(8));
    guest.send(0);
    await guest.expect(0);
    const invite = Buffer.alloc(9, 6);
    invite.writeBigUInt64BE(guest.playerId, 1);
    host.send(11, invite);
    assert.equal((await guest.expect(10, atMode(11))).readUInt16BE(1), roomId);
    guest.send(11, action(8));
    await guest.expect(10, atMode(4));
    await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
    host.send(57);
    for (const [seat, player] of [host, guest].entries()) {
      const start = await player.expect(57);
      assert.deepEqual(start.subarray(0, 4), Buffer.of(6, 0, 2, seat));
      assert.deepEqual(start.subarray(-2), Buffer.of(0, 0));
      assert.equal((await player.expect(60)).readUInt32BE(3), 15400);
    }
    guest.send(58, encodeMove(0, 52, 36)); // Black cannot open.
    host.send(58, encodeMove(255, 12, 28)); // Stale turn token.
    host.send(58, encodeMove(0, 12, 36)); // Illegal pawn move.
    host.send(58, encodeMove(0, 12, 28)); // e2–e4
    assert.deepEqual(await guest.expect(61), Buffer.of(0, 12, 0, 28, 0));
    const clock = await guest.expect(60);
    assert.deepEqual(clock.subarray(0, 3), Buffer.of(0, 1, 1));
    spectator.send(11, action(10));
    const snapshot = await spectator.expect(58);
    assert.deepEqual(snapshot.subarray(0, 4), Buffer.of(6, 0, 2, 254));
    assert.deepEqual(snapshot.subarray(-23), Buffer.of(3, 0, 1, ...Buffer.alloc(16), 254, 12, 28, 0));
    await spectator.expect(60, packet => packet.readUInt16BE(0) === 1);
    guest.send(58, encodeMove(1, 52, 36)); // e7–e5
    for (const player of [host, spectator]) {
      await player.expect(61, packet => packet[1] === 52);
    }
    host.send(60);
    assert.deepEqual(await guest.expect(63), Buffer.of(1));
    guest.send(60);
    assert.deepEqual(await host.expect(62), Buffer.of(255));
    assert.deepEqual(await spectator.expect(62), Buffer.of(255));
    spectator.send(11, Buffer.of(10, 0, 0));
    assert.deepEqual(await spectator.expect(59), Buffer.alloc(0));
    host.send(57);
    for (const player of [host, guest]) assert.deepEqual((await player.expect(57)).subarray(-2), Buffer.of(1, 0));
    const foolsMate = [[guest, 13, 21], [host, 52, 36], [guest, 14, 30], [host, 59, 31]];
    for (const [token, [player, from, to]] of foolsMate.entries()) {
      const move = encodeMove(token, from, to);
      player.send(58, move);
      await player.expect(61, packet => packet.equals(move.subarray(1)));
    }
    assert.deepEqual(await guest.expect(62), Buffer.of(0));
    guest.send(11, action(9));
    await host.expect(10, atMode(19));
    host.send(11, action(5)); // Invalid options are ignored.
    host.send(11, Buffer.of(5, 2, 132, 6));
    await host.expect(10, packet => packet[0] === 8 && packet[5] === 4);
    guest.send(11, action(8));
    await guest.expect(10, atMode(4));
    host.send(11, action(9));
    await host.expect(10, atMode(0));
    assert.deepEqual(await host.expect(59), Buffer.alloc(0));
  } finally {
    hostStream.destroy();
    guestSocket.destroy();
    spectatorStream.destroy();
  }
});

test('TetraLink serves legal drops, spectators, results and rematches across transports', {timeout: 20000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-tetralink-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'tetralink', js5GameId: 17, gamecrc: 1, assetRoot: '/assets/tetralink'};
  const assets = path.join(directory, game.assetRoot);
  await fs.mkdir(assets, {recursive: true});
  await fs.writeFile(path.join(assets, '255-255.bin'), Buffer.alloc(5));
  const runtime = createOnlineServer({catalog: new Map([['tetralink', game]]), assets: directory,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener('tetralink');
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const hostStream = createWebSocketStream(await open(url, 'tetralink'));
  const spectatorStream = createWebSocketStream(await open(url, 'tetralink'));
  const guestSocket = net.createConnection(listener.address().port, '127.0.0.1');
  const serverLengths = {0: 0, 10: -1, 13: -1, 14: 0, 15: 0, 57: -2, 58: -2, 59: 0, 60: 4, 61: 2, 62: 1, 63: 1, 65: 1};
  const logIn = (stream, id) => loginClient(stream, [14, 0], BigInt(id), serverLengths, {11: -1});
  const mode = value => packet => packet[0] === value;
  try {
    const host = await logIn(hostStream, 1);
    const guest = await logIn(guestSocket, 2);
    const spectator = await logIn(spectatorStream, 3);
    for (const player of [host, guest, spectator]) {
      player.send(9);
      await player.expect(14);
    }
    host.send(11, Buffer.of(4, 2, 132, 6));
    const id = (await host.expect(10, mode(4))).readUInt16BE(1);
    guest.send(11, Buffer.of(8, id >>> 8, id & 255));
    await guest.expect(10, mode(4));
    await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
    host.send(57);
    const start = Buffer.of(6, 0, 0, 65, 0, 0, 66, 0, 0);
    for (const player of [host, guest]) {
      assert.deepEqual(await player.expect(57), start);
      assert.deepEqual(await player.expect(60), Buffer.of(0, 0, 2, 38));
    }

    guest.send(58, Buffer.of(0, 1)); // Wrong player.
    host.send(58, Buffer.of(11, 0)); // Stale turn.
    host.send(58, Buffer.of(0, 8)); // Floating piece.
    const positions = [0, 1, 9, 2, 4, 10, 18, 3, 12, 11, 20, 19, 27];
    for (const [turn, position] of positions.entries()) {
      const seat = turn % 2;
      const mover = seat ? guest : host;
      mover.send(58, Buffer.of(turn, position));
      for (const player of [host, guest]) {
        assert.deepEqual(await player.expect(61), Buffer.of(seat, position));
        if (turn + 1 < positions.length) {
          assert.deepEqual(await player.expect(60), Buffer.of(1 - seat, turn + 1, 2, 38));
        }
      }
      if (turn === 1) {
        spectator.send(11, Buffer.of(10, id >>> 8, id & 255));
        const replay = await spectator.expect(58);
        assert.deepEqual(replay, Buffer.concat([start.subarray(0, -1), Buffer.of(2, 1, 2), Buffer.alloc(10)]));
        const turnState = await spectator.expect(60);
        assert.deepEqual(turnState.subarray(0, 2), Buffer.of(0, 2));
        assert.ok(turnState.readUInt16BE(2) <= 550);
      }
    }
    for (const player of [host, guest, spectator]) assert.deepEqual(await player.expect(62), Buffer.of(0));
    host.send(61);
    assert.deepEqual(await guest.expect(65), Buffer.of(1));
    guest.send(61);
    await startFromRematchRoom(host, 59, 57);
    assert.deepEqual(await host.expect(57), start);
    assert.deepEqual(await host.expect(60), Buffer.of(1, 0, 2, 38));
    host.send(59);
    assert.deepEqual(await guest.expect(63), Buffer.of(1));
    guest.send(59);
    assert.deepEqual(await host.expect(62), Buffer.of(255));
    host.send(61);
    guest.send(61);
    await startFromRematchRoom(host, 59, 57);
    await host.expect(57);
    assert.deepEqual(await host.expect(60), Buffer.of(0, 0, 2, 38));
    assert.deepEqual(await host.expect(60), Buffer.of(0, 0, 0, 50));
    assert.deepEqual(await host.expect(62), Buffer.of(1));
  } finally {
    hostStream.destroy();
    guestSocket.destroy();
    spectatorStream.destroy();
  }
});

test('Brick-a-Brac board checksums match native Java collisions, progress and power-ups', {
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, () => {
  const assets = process.env.FUNORB_PUBLIC_DIR;
  const game = loadCatalogGames(path.join(assets, 'game-catalog.json')).get('brickabrac');
  const levels = loadBrickABracLevels(path.join(assets, game.assetRoot));
  // Captured from MultiplayerMatch.advanceBoard and PlayerBoard.computeBoardChecksum.
  const cases = [
    {seed: 0, seats: 2, seat: 0, cleared: 21, checks: {5: 3841383270, 165: 2691726961, 385: 98515189, 1500: 4055182307}},
    {seed: 25, seats: 3, seat: 2, cleared: 16, checks: {5: 231074952, 155: 1526606622, 660: 1743326691, 1500: 2491414839}},
  ];
  for (const {seed, seats, seat, cleared, checks} of cases) {
    const board = createBrickABracBoards(levels, seed, seats)[seat];
    for (let tick = 1; tick <= 1500; tick++) {
      if ([170, 390, 651].includes(tick)) board.schedulePower(3 + (seed + seat + tick) % 16, tick - 1);
      const direction = (Math.trunc(tick / 7) + seat) % 4;
      board.advance(direction | (tick >= 139 ? 4 : 0));
      if (tick % 5 === 0) {
        const checksum = board.maskedChecksum();
        if (Object.hasOwn(checks, tick)) assert.equal(checksum, checks[tick]);
      }
    }
    assert.equal(board.position(), cleared);
  }
});

test('Pool matches the native seeded racks and opening packet decoder', () => {
  // The reference hashes concatenate Ball.writeState and Pocket.write
  // for every local break seed plus two larger wire seeds.
  const hashes = [
    '8d9d8b4966db615a271910b1cbbf567489c8226d2135d91efb93152baa000df3',
    'd49abf7a13f5891aaa18f6d0abb3a119bf981c93c435d408c386476a880e70a4',
    '8d9d8b4966db615a271910b1cbbf567489c8226d2135d91efb93152baa000df3',
  ];
  const seeds = [...Array.from({length: 512}, (_, seed) => seed), 1658, 32767];
  for (const [game, expected] of hashes.entries()) {
    const hash = createHash('sha256');
    for (const seed of seeds) hash.update(encodePoolTable(createPoolRack(game, seed)));
    assert.equal(hash.digest('hex'), expected);
  }
  const openings = [
    [{names: ['Alice', 'Bob'], options: [1, 0, 4, 0], seat: 0, turn: 1, seed: 25},
      '0248000200416c6963650000426f620000000001000000000019011fffffffffffffffffff000019', 0x3aeefc824e218686n],
    [{names: ['Alice', 'Bob'], options: [5, 1, 5, 1], seat: -1, turn: 1, seed: 511, rated: true},
      'fa93c00200416c6963650000426f6200000000010000000001ff011fffffffffffffffff0001ff', 0x18b8cfefcd8f5a50n],
    [{names: ['Alice', 'Bob', 'Carol'], options: [3, 2, 2, 1], seat: 2, turn: 0, seed: 32767},
      '2725000300416c6963650000426f6200004361726f6c0000000001000000007fff001fffffffffffffffff3330007fff', 0xf0096664d99e7b13n],
  ];
  for (const [opening, expected, checksum] of openings) {
    assert.equal(buildPoolOpening(opening).toString('hex'), expected);
    const [, game, , guide] = opening.options;
    assert.equal(poolShotChecksum(createPoolRack(game, opening.seed), guide === 0), checksum);
  }
});

test('Pool cue impulses match the native fixed-point linear and angular velocities', () => {
  // PoolGameModel.startShot output for straight, angled and off-center shots.
  const cases = [
    [[1024, 512, 4096, 0, 0], [-2995367, 0, 0, 0, 0, 0]],
    [[0, 512, 2048, 0, 0], [1497683, 0, 0, 0, 0, 0]],
    [[897, 640, 2100, -23, 64], [-1312482, 538895, 0, -1915, -4665, -2490]],
    [[1536, 768, 4096, 96, 0], [0, -2118034, 0, 9712, 0, 15511]],
    [[321, 314, 1, -24, -45], [331, 500, 0, 2, -2, -2]],
    [[2047, 400, 1234, 0, -96], [849655, -2612, 0, -7, -2221, 0]],
    [[512, 256, 4096, 5, 6], [0, 2117984, 0, 14343, 0, 805]],
    [[0, 0, 4096, 0, 0], [0, 0, 0, 0, 0, 0]],
  ];
  for (const [[angle, elevation, power, offsetX, offsetY], expected] of cases) {
    const {vx, vy, vz, wx, wy, wz} = poolCueImpulse({angle, elevation, power, offsetX, offsetY});
    assert.deepEqual([vx, vy, vz, wx, wy, wz], expected);
  }
  assert.throws(() => poolCueImpulse({angle: 100, elevation: 512, power: 4096, offsetX: 96, offsetY: 1}), RangeError);
});

test('Pool complete shots match Java table checksums, cushions and pots', () => {
  const cases = [
    {game: 0, seed: 25, shot: [1024, 512, 4096, 0, 0], frames: 320, first: 1, crc: 0xbd4030269aa45832n, pots: []},
    {game: 1, seed: 511, shot: [1024, 500, 4096, 20, 50], frames: 286, first: 1, crc: 0xcc2623bded3c1280n, pots: []},
    {game: 2, seed: 1658, shot: [1032, 525, 3800, -40, -35], frames: 321, first: 1, crc: 0xd718ef3b80a52ebfn, pots: []},
    {game: 1, seed: 272, shot: [262, 586, 3533, -51, 37], frames: 6, first: -1,
      crc: 0x29c04779daf2ac8fn, pots: [{ball: 0, pocket: 2}], cushions: 3},
    {game: 0, seed: 7, shot: [1536, 512, 1800, 0, 0], frames: 14, first: -1, crc: 0xd1187b0f41b078c9n,
      pots: [{ball: 0, pocket: 0}], placement: {x: 18874368, y: 15990784}},
  ];
  for (const {game, seed, shot, frames, first, crc, pots, cushions, placement} of cases) {
    const [angle, elevation, power, offsetX, offsetY] = shot;
    const result = simulatePoolShot(createPoolRack(game, seed), {angle, elevation, power, offsetX, offsetY}, {placement});
    assert.equal(result.frames, frames);
    assert.equal(result.firstContact, first);
    assert.equal(poolShotChecksum(result.table, true), crc);
    assert.deepEqual(result.potted, pots);
    if (cushions !== undefined) assert.equal(result.table.balls[0].cushions, cushions);
  }
});

async function openPoolTest(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-pool-online-'));
  let runtime, listener, url;
  t.after(async () => {
    await runtime?.close();
    await fs.rm(directory, {recursive: true, force: true});
  });
  const game = {internalName: 'pool', js5GameId: 61, gamecrc: 1, assetRoot: '/pool'};
  const assetDirectory = path.join(directory, 'pool');
  await fs.mkdir(assetDirectory);
  await fs.writeFile(path.join(assetDirectory, '255-255.bin'), Buffer.alloc(5));
  async function listen() {
    runtime = createOnlineServer({catalog: new Map([['pool', game]]), assets: directory,
      stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
    listener = runtime.createTcpListener('pool');
    listener.listen(0, '127.0.0.1');
    runtime.server.listen(0, '127.0.0.1');
    await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
    url = `http://127.0.0.1:${runtime.server.address().port}`;
  }
  await listen();
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 64: -2, 65: -2, 66: 0, 67: 7, 68: 9,
    69: 1, 71: 1, 72: 1, 75: 5, 76: 8, 77: 1, 78: 8, 79: 0};
  const clientLengths = {...packets.CLIENT_PACKET_LENGTHS, 64: 0, 65: 9, 67: 0, 68: 0, 69: 8, 70: 8, 71: 1, 72: 8, 73: 0};
  async function join(id, native = false) {
    const stream = native ? net.createConnection(listener.address().port, '127.0.0.1')
      : createWebSocketStream(await open(url, 'pool'));
    t.after(() => stream.destroy());
    const client = await loginClient(stream, [14, 0], id, serverLengths, clientLengths);
    client.send(9);
    await client.expect(14);
    return {...client, disconnect: () => stream.destroy()};
  }
  return {join, async restart() {
    await runtime.close();
    await listen();
  }};
}

const poolLobbyMode = mode => payload => payload[0] === mode;
const poolRating = (points, games) => Buffer.of(22, points >>> 8, points & 255, games);

async function openRatedPoolQueue(player) {
  assert.deepEqual(await player.expect(10, poolLobbyMode(22)), poolRating(1500, 0));
  player.send(11, Buffer.of(0));
  assert.deepEqual(await player.expect(10, poolLobbyMode(2)), Buffer.of(2));
}

async function searchRatedPool(player, capacity, ...packedOptions) {
  const filters = [1 << (capacity - 2), 0, 2, ...packedOptions];
  player.send(11, Buffer.of(2, ...filters));
  assert.deepEqual(await player.expect(10, payload => payload[0] === 3 || payload[0] === 4), Buffer.of(3, ...filters));
}

test('Pool rated matchmaking honors packed options, persists results and starts an unrated rematch', {timeout: 15000}, async t => {
  const {join, restart} = await openPoolTest(t);
  const players = [await join(1n), await join(2n, true)];
  const [host, guest] = players;
  for (const player of players) await openRatedPoolQueue(player);
  assert.deepEqual(await requestRankings(host, 10), []);

  // Clock 5, Nine-ball, theme 0 or 1, and aim guide 1. The last option
  // crosses a byte boundary in the stock client's packed filters.
  await searchRatedPool(host, 2, 0xa0, 0x06, 0x01);
  await searchRatedPool(guest, 2, 0xa0, 0x04, 0x01);
  guest.send(11, Buffer.of(3));
  assert.deepEqual(await guest.expect(10, packet => packet[0] === 2 || packet[0] === 4), Buffer.of(2));
  await searchRatedPool(guest, 2, 0xa0, 0x02, 0x01);
  for (const [seat, player] of players.entries()) {
    const room = await player.expect(10, poolLobbyMode(4));
    assert.equal(room[5] & 176, 48);
    assert.deepEqual(room.subarray(6, 10), Buffer.of(5, 1, 0, 1));
    const opening = await player.expect(65);
    assert.equal(opening[0] >>> 4, seat);
    assert.equal(opening[2] & 128, 128);
    player.send(73);
  }
  const turn = await host.expect(67);
  await guest.expect(67);
  const strike = {angle: 512, elevation: 512, power: 1, offsetX: 0, offsetY: 0};
  const result = simulatePoolShot(createPoolRack(1, turn.readUInt16BE(4)), strike);
  const shot = Buffer.of(0, 2, 0, 2, 0, 0, 1, 0, 0);
  const checksum = new packets.PacketBuilder().u64(poolShotChecksum(result.table, false)).finish();
  host.send(65, shot);
  for (const player of players) {
    assert.deepEqual(await player.expect(68), shot);
    player.send(69, checksum);
  }
  for (const player of players) {
    assert.equal((await player.expect(75)).readUIntBE(2, 3), 4112);
    assert.deepEqual((await player.expect(67)).subarray(2, 4), Buffer.of(1, 1));
  }
  guest.send(67);
  guest.send(67);
  for (const [seat, player] of players.entries()) {
    assert.deepEqual(await player.expect(10, poolLobbyMode(22)), poolRating(seat ? 1484 : 1516, 1));
    assert.deepEqual(await player.expect(69), Buffer.of(0));
  }
  const rankings = [{name: null, wins: 1, draws: 0, losses: 0, rating: 1516},
    {name: 'B', wins: 0, draws: 0, losses: 1, rating: 1484}];
  assert.deepEqual(await requestRankings(host, 10), rankings);
  for (const player of players) player.send(68);
  await startFromRematchRoom(host, 66, 64);
  for (const player of players) assert.equal((await player.expect(65))[2] & 128, 0);
  host.send(67);
  assert.deepEqual(await guest.expect(69), Buffer.of(1));
  assert.deepEqual(await requestRankings(host, 10), rankings);

  await restart();
  const reconnected = await join(1n, true);
  assert.deepEqual(await reconnected.expect(10, poolLobbyMode(22)), poolRating(1516, 1));
  assert.deepEqual(await requestRankings(reconnected, 10), rankings);
});

test('Pool rates the Eight-ball team result after both opposing seats forfeit', {timeout: 15000}, async t => {
  const {join} = await openPoolTest(t);
  const players = [await join(1n), await join(2n, true), await join(3n), await join(4n, true)];
  for (const player of players) await openRatedPoolQueue(player);
  for (const player of players.slice(0, 3)) await searchRatedPool(player, 3, 0x41, 0x82, 0);
  for (const player of players.slice(0, 3)) {
    player.send(11, Buffer.of(3));
    assert.deepEqual(await player.expect(10, payload => payload[0] === 2 || payload[0] === 4), Buffer.of(2));
  }
  for (const player of players) await searchRatedPool(player, 4, 0x41, 0x82, 0);
  for (const [seat, player] of players.entries()) {
    const opening = await player.expect(65);
    assert.equal(opening[0] >>> 4, seat);
    assert.equal(opening[2] & 128, 128);
    player.send(73);
  }
  await players[0].expect(67);
  players[2].disconnect();
  assert.deepEqual(await players[0].expect(71), Buffer.of(4));
  players[3].send(67);
  for (const index of [0, 1, 3]) {
    assert.deepEqual(await players[index].expect(10, poolLobbyMode(22)), poolRating(index < 2 ? 1516 : 1484, 1));
    assert.deepEqual(await players[index].expect(69), Buffer.of(0));
  }
  const rows = await requestRankings(players[0], 10);
  assert.deepEqual(rows, [
    {name: null, wins: 1, draws: 0, losses: 0, rating: 1516},
    {name: 'B', wins: 1, draws: 0, losses: 0, rating: 1516},
    {name: 'C', wins: 0, draws: 0, losses: 1, rating: 1484},
    {name: 'D', wins: 0, draws: 0, losses: 1, rating: 1484},
  ]);
});

test('Pool Nine-ball validates shots across TCP and WebSockets and synchronizes spectators', {timeout: 15000}, async t => {
  const {join} = await openPoolTest(t);
  const host = await join(1n);
  const guest = await join(2n, true);
  const spectator = await join(3n);
  const mode = value => payload => payload[0] === value;
  host.send(11, Buffer.of(4, 2, 132, 0, 1, 1, 0));
  const id = (await host.expect(10, mode(4))).readUInt16BE(1);
  guest.send(11, Buffer.of(8, id >>> 8, id & 255));
  await guest.expect(10, mode(4));
  await host.expect(10, payload => payload[0] === 18 && payload.readBigUInt64BE(1) === guest.playerId);
  host.send(64);
  const opening = await host.expect(65);
  assert.equal(opening[0] >>> 4, 0);
  assert.equal((await guest.expect(65))[0] >>> 4, 1);
  const seed = opening.readUInt16BE(opening.length - 2);
  host.send(73);
  guest.send(73);
  for (const client of [host, guest]) {
    await client.expect(79);
    assert.deepEqual(await client.expect(67), new packets.PacketBuilder().u16(3000).u8(0).u8(0).u16(seed).u8(0).finish());
  }
  const shot = new packets.PacketBuilder().u8(0).u16(512).u16(512).u16(4096).u8(0).u8(0).finish();
  guest.send(65, shot); // A strike by the inactive seat cannot advance the table.
  host.send(65, shot, [1, 4]);
  for (const client of [host, guest]) assert.deepEqual(await client.expect(68), shot);
  spectator.send(11, Buffer.of(10, id >>> 8, id & 255));
  const result = simulatePoolShot(createPoolRack(1, seed), {angle: 512, elevation: 512, power: 4096, offsetX: 0, offsetY: 0});
  assert.equal(result.firstContact, -1);
  const checksum = new packets.PacketBuilder().u64(poolShotChecksum(result.table, true)).finish();
  guest.send(69, checksum);
  host.send(69, checksum, [1, 5]);
  for (const client of [host, guest]) {
    const end = await client.expect(75);
    assert.equal(end.readUIntBE(2, 3), 4112);
    const next = await client.expect(67);
    assert.deepEqual(next.subarray(2), Buffer.of(1, 1, 255, 255, 0));
  }
  assert.equal((await spectator.expect(64))[0] >>> 4, 15);
  assert.deepEqual((await spectator.expect(67)).subarray(2), Buffer.of(1, 1, 255, 255, 0));
  const placement = {x: 288 * 65536, y: 244 * 65536};
  guest.send(72, new packets.PacketBuilder().u32(placement.x).u32(placement.y).finish());
  for (const client of [host, spectator]) {
    const position = await client.expect(78);
    assert.equal(position.readUInt32BE(0), placement.x);
    assert.equal(position.readUInt32BE(4), placement.y);
  }

  const scratch = new packets.PacketBuilder().u8(1).u16(1536).u16(512).u16(1800).u8(0).u8(0).finish();
  guest.send(65, scratch);
  for (const client of [host, guest, spectator]) assert.deepEqual(await client.expect(68), scratch);
  const scratched = simulatePoolShot(result.table, {angle: 1536, elevation: 512, power: 1800, offsetX: 0, offsetY: 0},
    {placement});
  assert.deepEqual(scratched.potted, [{ball: 0, pocket: 0}]);
  const scratchChecksum = new packets.PacketBuilder().u64(poolShotChecksum(scratched.table, true)).finish();
  host.send(69, scratchChecksum);
  guest.send(69, scratchChecksum);
  for (const client of [host, guest]) {
    assert.equal((await client.expect(75)).readUIntBE(2, 3), 5136);
    assert.deepEqual((await client.expect(67)).subarray(2), Buffer.of(2, 0, 255, 255, 0));
  }
  spectator.send(69, scratchChecksum);
  assert.equal((await spectator.expect(75)).readUIntBE(2, 3), 5136);
  assert.deepEqual((await spectator.expect(67)).subarray(2), Buffer.of(2, 0, 255, 255, 0));
  guest.send(67);
  for (const client of [host, guest, spectator]) assert.deepEqual(await client.expect(69), Buffer.of(0));
  host.send(68);
  assert.deepEqual(await guest.expect(72), Buffer.of(1));
  guest.send(68);
  await startFromRematchRoom(host, 66, 64);
  const rematch = await host.expect(65);
  // The breaker is the seat byte in the final shot record.
  assert.equal(rematch[rematch.length - 13] & 7, 1);
  await guest.expect(65);
  host.send(73);
  guest.send(73);
  for (const client of [host, guest]) await client.expect(67);
  guest.send(65, shot);
  assert.deepEqual(await host.expect(68), shot);
  host.send(69, Buffer.alloc(8)); // A false table checksum cannot resolve the shot.
  for (const client of [host, guest]) assert.deepEqual(await client.expect(69), Buffer.of(1));
});

test('Pool Eight-ball matches Java fouls, group assignments, black-ball results and snooker timeouts', () => {
  // Flags and group changes from EightBallRules.evaluateShot.
  const cases = [
    {onBreak: true, first: 1, flags: 2052},
    {onBreak: true, first: 1, cushions: 1, flags: 0},
    {first: 1, flags: 0},
    {onBreak: true, first: -1, cushions: 1, flags: 4100},
    {first: 1, pots: [0], flags: 5156},
    {first: 1, pots: [1], flags: 8194, assigned: 0},
    {first: 1, pots: [9], flags: 8194, assigned: 1},
    {first: 1, pots: [1, 9], flags: 8706},
    {first: 1, group: 0, pots: [1], flags: 2},
    {first: 1, group: 0, pots: [9], flags: 4100},
    {first: 1, pots: [8], flags: 256},
    {first: 8, group: 2, pots: [8], flags: 128},
    {first: 8, group: 2, pots: [8, 0], flags: 256},
  ];
  for (const {onBreak, first, cushions, pots = [], group = -1, flags, assigned} of cases) {
    const table = createPoolRack(0, 25);
    for (const ball of pots) table.balls[ball].inPlay = false;
    table.balls[0].cushions = cushions;
    const outcome = resolveEightBallShot(group, group === 0 ? 1 : -1, onBreak,
      {table, firstContact: first, potted: pots.map(ball => ({ball, pocket: 0}))});
    assert.equal(outcome.flags, flags);
    assert.equal(outcome.group, assigned);
  }
  const table = createPoolRack(0, 25);
  for (const [mode, flags] of [4100, 4132, 4116, 4164].entries()) {
    assert.equal(resolveEightBallTimeout(table, mode, -1), flags);
  }
  const cue = table.balls[0];
  for (const [index, ball] of table.balls.entries()) ball.inPlay = [0, 1, 8, 9].includes(index);
  Object.assign(table.balls[1], {x: cue.x - 40 * 65536, y: cue.y});
  Object.assign(table.balls[9], {x: cue.x - 80 * 65536, y: cue.y});
  Object.assign(table.balls[8], {x: cue.x - 60 * 65536, y: cue.y + 35 * 65536});
  assert.equal(isEightBallSnookered(table, 0), false);
  assert.equal(isEightBallSnookered(table, 1), true);
  assert.equal(resolveEightBallTimeout(table, 0, 1), 69668);
  table.balls[9].inPlay = false;
  assert.equal(eightBallTargetGroup(table, 1), 2);
  assert.equal(isEightBallSnookered(table, 1), false);
});

test('Pool Eight-ball rotates teams and preserves an extra visit across a re-rack', {timeout: 15000}, async t => {
  const {join} = await openPoolTest(t);
  const seats = [await join(1n, true), await join(2n), await join(3n), await join(4n, true)];
  const [host, partner, opponent, otherOpponent] = seats;
  const viewer = await join(5n);
  host.send(11, Buffer.of(4, 4, 132, 0, 0, 1, 0));
  const room = (await host.expect(10, packet => packet[0] === 4)).readUInt16BE(1);
  const roomCommand = mode => Buffer.of(mode, room >>> 8, room & 255);
  for (const member of seats.slice(1)) {
    member.send(11, roomCommand(8));
    await member.expect(10, packet => packet[0] === 4);
    await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === member.playerId);
  }
  host.send(64);
  for (const [seat, member] of seats.entries()) {
    const opening = await member.expect(65);
    assert.equal(opening[0] >>> 4, seat);
    assert.equal(opening[1] & 128, 0);
    member.send(73);
  }
  let turn;
  for (const member of seats) {
    await member.expect(79);
    turn = await member.expect(67);
    assert.deepEqual(turn.subarray(2, 4), Buffer.of(0, 0));
  }
  let table = createPoolRack(0, turn.readUInt16BE(4));
  const miss = {angle: 512, elevation: 512, power: 1, offsetX: 0, offsetY: 0};
  async function shoot(number, shooter, strike, placement) {
    const shot = new packets.PacketBuilder().u8(number).u16(strike.angle).u16(strike.elevation)
      .u16(strike.power).u8(strike.offsetX).u8(strike.offsetY).finish();
    const result = simulatePoolShot(table, strike, {placement});
    const checksum = new packets.PacketBuilder().u64(poolShotChecksum(result.table, true)).finish();
    shooter.send(65, shot);
    if (number === 1) {
      assert.deepEqual(await viewer.expect(68), shot);
    }
    for (const member of seats) {
      assert.deepEqual(await member.expect(68), shot);
      member.send(69, checksum);
    }
    if (number === 1) viewer.send(69, checksum);
    table = result.table;
  }
  await shoot(0, host, miss);
  for (const member of seats) {
    assert.equal((await member.expect(75)).readUIntBE(2, 3), 6148);
    turn = await member.expect(67);
    assert.deepEqual(turn.subarray(2, 4), Buffer.of(1, 2));
    await member.expect(78);
  }
  table = createPoolRack(0, turn.readUInt16BE(4));
  viewer.send(11, roomCommand(10));
  assert.equal((await viewer.expect(64))[0] >>> 4, 15);
  assert.deepEqual((await viewer.expect(67)).subarray(2, 4), Buffer.of(1, 2));
  await viewer.expect(78);

  const placement = {x: 434 * 65536, y: 222 * 65536};
  const position = new packets.PacketBuilder().u32(placement.x).u32(placement.y).finish();
  opponent.send(72, position);
  assert.deepEqual(await host.expect(78), position);
  assert.deepEqual(await viewer.expect(78), position);
  await shoot(1, opponent, {angle: 1101, elevation: 610, power: 2468, offsetX: 24, offsetY: 6}, placement);
  for (const member of seats) {
    assert.equal((await member.expect(75)).readUIntBE(2, 3), 0);
    assert.deepEqual((await member.expect(67)).subarray(2), Buffer.of(2, 2, 255, 255, 0));
  }
  assert.equal((await viewer.expect(64))[0] >>> 4, 15);
  assert.deepEqual((await viewer.expect(67)).subarray(2, 4), Buffer.of(2, 2));

  await shoot(2, opponent, miss);
  for (const member of seats) {
    assert.equal((await member.expect(75)).readUIntBE(2, 3), 4100);
    assert.deepEqual((await member.expect(67)).subarray(2, 4), Buffer.of(3, 1));
  }
  opponent.send(67);
  assert.deepEqual(await partner.expect(71), Buffer.of(4));
  otherOpponent.send(67);
  assert.deepEqual(await partner.expect(71), Buffer.of(12));
  assert.deepEqual(await partner.expect(69), Buffer.of(0));
});

test('Pool Eight-ball sends mixed-pot group decisions to peers and late spectators', {timeout: 15000}, async t => {
  const {join} = await openPoolTest(t);
  const [host, guest, spectator, late] = [await join(1n), await join(2n, true), await join(3n), await join(4n, true)];
  host.send(11, Buffer.of(4, 2, 132, 0, 0, 1, 0));
  const room = (await host.expect(10, packet => packet[0] === 4)).readUInt16BE(1);
  const roomCommand = mode => Buffer.of(mode, room >>> 8, room & 255);
  guest.send(11, roomCommand(8));
  await guest.expect(10, packet => packet[0] === 4);
  await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
  host.send(64);
  for (const member of [host, guest]) {
    await member.expect(65);
    member.send(73);
  }
  const start = await host.expect(67);
  await guest.expect(67);
  spectator.send(11, roomCommand(10));
  await spectator.expect(64);
  await spectator.expect(67);

  const table = createPoolRack(0, start.readUInt16BE(4));
  let mixed;
  for (const [y, angle] of [[76, 960], [77, 961]]) {
    const placement = {x: 437 * 65536, y: y * 65536};
    const strike = {angle, elevation: 514, power: 4023, offsetX: 21, offsetY: 56};
    const result = simulatePoolShot(table, strike, {placement});
    if (resolveEightBallShot(-1, -1, true, result).flags === 8706) {
      mixed = {placement, strike, result};
      break;
    }
  }
  assert.ok(mixed, 'Expected one solids and stripes break for the server rack');
  const {placement, strike, result} = mixed;
  host.send(72, new packets.PacketBuilder().u32(placement.x).u32(placement.y).finish());
  const shot = new packets.PacketBuilder().u8(0).u16(strike.angle).u16(strike.elevation)
    .u16(strike.power).u8(strike.offsetX).u8(strike.offsetY).finish();
  host.send(65, shot);
  const checksum = new packets.PacketBuilder().u64(poolShotChecksum(result.table, true)).finish();
  for (const member of [host, guest, spectator]) assert.deepEqual(await member.expect(68), shot);
  host.send(69, checksum);
  guest.send(69, checksum);
  for (const member of [host, guest]) assert.equal((await member.expect(75)).readUIntBE(2, 3), 8706);
  late.send(11, roomCommand(10));
  host.send(71, Buffer.of(3));
  host.send(71, Buffer.of(2));
  assert.deepEqual(await guest.expect(77), Buffer.of(2));
  for (const member of [host, guest]) {
    assert.deepEqual((await member.expect(67)).subarray(2, 4), Buffer.of(1, 0));
  }
  spectator.send(69, checksum);
  assert.equal((await spectator.expect(75)).readUIntBE(2, 3), 8706);
  assert.deepEqual(await spectator.expect(77), Buffer.of(2));
  assert.deepEqual((await spectator.expect(67)).subarray(2, 4), Buffer.of(1, 0));
  const snapshot = await late.expect(64);
  const shotOffset = 4 + 2 * 3 + 4;
  assert.equal(snapshot.readUInt32BE(shotOffset), 1);
  assert.equal(snapshot[shotOffset + 7] & 15, 1);
  assert.equal(snapshot[shotOffset + 16] >>> 7, 1);
});

test('Pool Killer shot resolution matches Java life counts, re-rack flags and timeouts', () => {
  // KillerRules.evaluateShot and timeoutResolution exercised with the same
  // recorded contacts and pots, including the last life and the black ball.
  const cases = [
    {onBreak: true, first: 1, pots: [], flags: 2, expected: [3, 3, 3]},
    {onBreak: true, first: -1, pots: [], flags: 6176, expected: [2, 3, 3]},
    {onBreak: true, first: -1, pots: [0], flags: 7200, expected: [2, 3, 3]},
    {first: -1, pots: [], flags: 4096, expected: [1, 3, 3]},
    {first: 1, pots: [3, 0], flags: 5152, expected: [2, 3, 3]},
    {first: 1, pots: [8], flags: 4096, expected: [4, 3, 3]},
    {first: 1, pots: [1], cleared: true, flags: 6176, expected: [3, 3, 3]},
    {first: 1, pots: [], lives: [1, 1, 0], flags: 4352, expected: [0, 1, 0]},
    {first: 1, pots: [0, 1], cleared: true, lives: [1, 1, 0], flags: 5408, expected: [0, 1, 0]},
  ];
  for (const {onBreak, first, pots, cleared, lives = [3, 3, 3], flags, expected} of cases) {
    const table = createPoolRack(2, 25);
    for (const [index, ball] of table.balls.entries()) {
      if (pots.includes(index) || (cleared && index)) ball.inPlay = false;
    }
    assert.equal(resolveKillerShot(lives, 0, onBreak, {table, firstContact: first,
      potted: pots.map(ball => ({ball, pocket: 0}))}), flags);
    assert.deepEqual(lives, expected);
  }
  for (const [mode, flags] of [[0, 4096], [1, 6176]]) {
    const lives = [3, 3, 3];
    assert.equal(resolvePoolTimeout(mode, lives, 0, mode === 1), flags);
    assert.deepEqual(lives, [2, 3, 3]);
  }
});

test('Pool Killer rates two natural eliminations and sends the current lives to a late spectator', {timeout: 15000}, async t => {
  const {join} = await openPoolTest(t);
  const clients = [await join(1n), await join(2n, true), await join(3n)];
  const [host] = clients;
  const spectator = await join(4n, true);
  for (const member of clients) await openRatedPoolQueue(member);
  for (const member of clients) await searchRatedPool(member, 3, 0x01, 0xc1, 0);
  const room = (await host.expect(10, poolLobbyMode(4))).readUInt16BE(1);
  // Three single-letter names follow the header, then the 20-byte shot.
  const livesOffset = 4 + 3 * 3 + 20;
  let theme;
  for (const [seat, member] of clients.entries()) {
    const opening = await member.expect(65);
    theme ??= (opening[1] >>> 4) & 7;
    assert.equal(opening[0] >>> 4, seat);
    assert.equal(opening[2] & 128, 128);
    assert.deepEqual(opening.subarray(livesOffset, livesOffset + 2), Buffer.of(0x33, 0x30));
    assert.equal((opening[1] >>> 4) & 7, theme);
    member.send(73);
  }
  let seed;
  for (const member of clients) {
    await member.expect(79);
    seed = (await member.expect(67)).readUInt16BE(4);
  }
  const shooters = [0, 1, 2, 0, 1, 2, 0, 1];
  const strike = {angle: 512, elevation: 512, power: 500, offsetX: 0, offsetY: 0};
  for (const [number, seat] of shooters.entries()) {
    const shot = new packets.PacketBuilder().u8(number).u16(strike.angle).u16(strike.elevation)
      .u16(strike.power).u8(0).u8(0).finish();
    clients[seat].send(65, shot);
    const viewers = number === 0 ? clients : [...clients, spectator];
    for (const viewer of viewers) assert.deepEqual(await viewer.expect(68), shot);
    if (number === 0) spectator.send(11, Buffer.of(10, room >>> 8, room & 255));
    const result = simulatePoolShot(createPoolRack(2, seed), strike);
    assert.equal(result.firstContact, -1);
    const checksum = new packets.PacketBuilder().u64(poolShotChecksum(result.table, true)).finish();
    for (const viewer of viewers.toReversed()) viewer.send(69, checksum);
    const last = number === shooters.length - 1;
    for (const member of clients.slice(last ? 1 : 0)) {
      assert.equal((await member.expect(75)).readUIntBE(2, 3), last ? 6432 : 6176);
      if (last) continue;
      const next = await member.expect(67);
      assert.equal(next[2], number + 1);
      assert.equal(next[3], shooters[number + 1]);
      seed = next.readUInt16BE(4);
      const cue = createPoolRack(2, seed).balls[0];
      assert.deepEqual(await member.expect(78), new packets.PacketBuilder().u32(cue.x).u32(cue.y).finish());
    }
    if (number === 0) {
      const snapshot = await spectator.expect(64);
      assert.deepEqual(snapshot.subarray(livesOffset, livesOffset + 2), Buffer.of(0x23, 0x30));
      assert.equal((snapshot[1] >>> 4) & 7, theme);
    } else if (!last) {
      assert.equal((await spectator.expect(75)).readUIntBE(2, 3), 6176);
    }
    if (!last) {
      assert.equal((await spectator.expect(67))[3], shooters[number + 1]);
      await spectator.expect(78);
    }
  }
  for (const viewer of [...clients, spectator]) assert.deepEqual(await viewer.expect(69), Buffer.of(2));
  assert.deepEqual(await requestRankings(host, 10), [
    {name: null, wins: 0, draws: 0, losses: 1, rating: 1484},
    {name: 'C', wins: 1, draws: 0, losses: 0, rating: 1516},
    {name: 'B', wins: 0, draws: 0, losses: 1, rating: 1500},
  ]);
  for (const member of clients) member.send(68);
  await startFromRematchRoom(host, 66, 64);
  for (const member of clients) {
    const opening = await member.expect(65);
    assert.equal(opening[2] & 128, 0);
    assert.deepEqual(opening.subarray(livesOffset, livesOffset + 2), Buffer.of(0x33, 0x30));
  }
});

test('Pool Killer serves eight seats and rotates past disconnected and resigned players', {timeout: 15000}, async t => {
  const {join} = await openPoolTest(t);
  const clients = [];
  for (let seat = 0; seat < 8; seat++) clients.push(await join(BigInt(seat + 1), seat % 2 === 0));
  const [host, second, third] = clients;
  host.send(11, Buffer.of(4, 8, 132, 0, 2, 1, 0));
  const room = (await host.expect(10, packet => packet[0] === 4)).readUInt16BE(1);
  for (const member of clients.slice(1)) {
    member.send(11, Buffer.of(8, room >>> 8, room & 255));
    await member.expect(10, packet => packet[0] === 4);
    await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === member.playerId);
  }
  host.send(64);
  const livesOffset = 4 + 8 * 3 + 20;
  for (const [seat, member] of clients.entries()) {
    const opening = await member.expect(65);
    assert.equal(opening[0] >>> 4, seat);
    assert.equal(opening[3], 8);
    assert.deepEqual(opening.subarray(livesOffset, livesOffset + 4), Buffer.alloc(4, 0x33));
  }
  host.disconnect();
  assert.deepEqual(await third.expect(71), Buffer.of(1));
  for (const member of clients.slice(1)) member.send(73);
  await third.expect(79);
  assert.deepEqual((await third.expect(67)).subarray(2, 4), Buffer.of(0, 1));

  second.disconnect();
  assert.deepEqual(await third.expect(71), Buffer.of(3));
  const turn = await third.expect(67);
  assert.deepEqual(turn.subarray(2, 4), Buffer.of(0, 2));
  const eighth = clients[7];
  eighth.send(67);
  assert.deepEqual(await third.expect(71), Buffer.of(0x83));

  const strike = {angle: 512, elevation: 512, power: 500, offsetX: 0, offsetY: 0};
  const shot = new packets.PacketBuilder().u8(0).u16(strike.angle).u16(strike.elevation)
    .u16(strike.power).u8(0).u8(0).finish();
  const table = createPoolRack(2, turn.readUInt16BE(4));
  const result = simulatePoolShot(table, strike);
  const checksum = new packets.PacketBuilder().u64(poolShotChecksum(result.table, true)).finish();
  third.send(65, shot);
  const active = clients.slice(2, 7);
  for (const member of active) {
    assert.deepEqual(await member.expect(68), shot);
    member.send(69, checksum);
  }
  assert.equal((await third.expect(75)).readUIntBE(2, 3), 6176);
  assert.deepEqual((await third.expect(67)).subarray(2, 4), Buffer.of(1, 3));
});

test('Brick-a-Brac shares a seeded match, controls, spectator replay and forfeits over TCP and WebSockets', {
  timeout: 10000,
}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-brickabrac-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const publicDir = process.env.FUNORB_PUBLIC_DIR;
  const game = publicDir ? loadCatalogGames(path.join(publicDir, 'game-catalog.json')).get('brickabrac')
    : {internalName: 'brickabrac', js5GameId: 65, gamecrc: 1, assetRoot: '/assets/brickabrac'};
  const assets = path.join(publicDir ?? directory, game.assetRoot);
  if (!publicDir) {
    await fs.mkdir(assets, {recursive: true});
    await fs.writeFile(path.join(assets, '255-255.bin'), Buffer.alloc(5));
  }
  const levels = loadBrickABracLevels(assets);
  if (publicDir) assert.equal(levels.length, 45);
  const runtime = createOnlineServer({catalog: new Map([['brickabrac', game]]), assets: publicDir ?? directory,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener('brickabrac');
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const hostStream = createWebSocketStream(await open(url, 'brickabrac'));
  const spectatorStream = createWebSocketStream(await open(url, 'brickabrac'));
  const guestSocket = net.createConnection(listener.address().port, '127.0.0.1');
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 64: -2, 65: -2, 66: 0, 67: -1,
    69: 4, 73: 5, 74: 9, 75: 2, 76: 6, 77: 4, 78: 5};
  const logIn = (stream, id) => loginClient(stream, [14, 0], BigInt(id), serverLengths, {11: -1});
  const mode = value => packet => packet[0] === value;
  try {
    const host = await logIn(hostStream, 1);
    const guest = await logIn(guestSocket, 2);
    const spectator = await logIn(spectatorStream, 3);
    for (const player of [host, guest, spectator]) {
      player.send(9);
      await player.expect(14);
    }
    host.send(11, Buffer.of(4, 3, 128, 1));
    const room = await host.expect(10, mode(4));
    const id = room.readUInt16BE(1);
    const roomAction = action => Buffer.of(action, id >>> 8, id & 255);
    assert.deepEqual(room.subarray(3, 7), Buffer.of(3, 0, 24, 1));
    guest.send(11, roomAction(8));
    assert.deepEqual(await guest.expect(10, mode(12)), roomAction(12));
    const invite = Buffer.alloc(9, 6);
    invite.writeBigUInt64BE(guest.playerId, 1);
    host.send(11, invite);
    assert.equal((await guest.expect(10, mode(4))).readUInt16BE(1), id);
    host.send(64);
    const start = await host.expect(64);
    assert.deepEqual(start.subarray(0, 9), Buffer.of(0, 2, 0, 0, 65, 0, 0, 66, 0));
    assert.deepEqual(start.subarray(-2), Buffer.of(3, 0));
    const forSeat = seat => Buffer.concat([start.subarray(0, 2), Buffer.of(seat), start.subarray(3)]);
    assert.deepEqual(await guest.expect(64), forSeat(1));

    const checkedBatch = Buffer.of(0x24, 0x80, 0x11, 0x22, 0x33, 0x44);
    if (levels) {
      const [opening] = createBrickABracBoards(levels, start.readUInt32BE(start.length - 6), 2);
      for (const mask of [1, 1, 1, 0, 0]) opening.advance(mask);
      checkedBatch.writeUInt32BE(opening.maskedChecksum(), 2);
    }
    const batch = Buffer.of(0x01, 0x20);
    const hostInput = Buffer.concat([Buffer.of(0, 0, 0), checkedBatch]);
    const guestInput = Buffer.concat([Buffer.of(1, 0, 0), batch]);
    host.send(69, checkedBatch, [2, 5]);
    assert.deepEqual(await host.expect(75), Buffer.alloc(2));
    assert.deepEqual(await guest.expect(74), hostInput);
    guest.send(68, batch);
    assert.deepEqual(await guest.expect(75), Buffer.alloc(2));
    assert.deepEqual(await host.expect(73), guestInput);
    spectator.send(11, roomAction(10));
    assert.deepEqual(await spectator.expect(65), forSeat(255));
    assert.deepEqual(await spectator.expect(74), hostInput);
    assert.deepEqual(await spectator.expect(73), guestInput);

    // The catalog fixture has the signed levels. A forged first checksum
    // forces the sender out, even after an unchecked input frame.
    if (levels) {
      const [, opening] = createBrickABracBoards(levels, start.readUInt32BE(start.length - 6), 2);
      for (const mask of [0, 0, 2, 2, 0, 0, 0, 0, 0, 0]) opening.advance(mask);
      const forged = Buffer.alloc(6);
      forged.writeUInt32BE((opening.maskedChecksum() ^ 1) >>> 0, 2);
      guest.send(69, forged);
    } else {
      guest.send(66);
    }
    assert.deepEqual(await guest.expect(66), Buffer.alloc(0));
    for (const player of [host, spectator]) {
      assert.deepEqual(await player.expect(69), Buffer.of(1, 0, 0, 0));
      assert.deepEqual(await player.expect(78), Buffer.of(0, 0, 0, 0, 1));
      assert.deepEqual(await player.expect(67), Buffer.of(0, 1));
    }
    host.send(66);
    await host.expect(66);
    await spectator.expect(66);
    host.send(11, Buffer.of(5, 3, 132, 3));
    await host.expect(10, packet => packet[0] === 20 && packet[4] === 3);
    host.send(64);
    for (const player of [host, guest]) assert.deepEqual((await player.expect(64)).subarray(-2), Buffer.of(255, 0));
  } finally {
    hostStream.destroy();
    guestSocket.destroy();
    spectatorStream.destroy();
  }
});

test('Brick-a-Brac rates a three-player match, routes powers and starts an unrated rematch', {
  timeout: 10000,
}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-brickabrac-finish-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'brickabrac', js5GameId: 65, gamecrc: 1, assetRoot: '/assets/brickabrac'};
  const assets = path.join(directory, game.assetRoot);
  await fs.mkdir(assets, {recursive: true});
  const packet = () => new packets.PacketBuilder();
  const index = packet().u8(6).u32(1).u8(1).u16(3).u16(0).u16(1).u16(1)
    .u32(0).u32(0x2184e15a).u32(0x418a73d2).raw(Buffer.alloc(24))
    .u16(1).u16(1).u16(1).raw(Buffer.alloc(18)).finish();
  const brick = Buffer.of(0x11, 0x88, 0, 0x78, 0, 9, 255, 2); // Wipe-out bricks at (136, 376).
  const level = packet().u32(5).u32(1).u32(2).raw(brick).raw(brick)
    .u32(0).u32(0).u32(0).u16(0).finish();
  const metadata = packet().u16(1).raw(Buffer.alloc(13)).finish();
  const groups = {'255-255': Buffer.alloc(0), '255-11': index, '11-0': level, '11-1': metadata, '11-2': Buffer.alloc(2)};
  await Promise.all(Object.entries(groups).map(([name, body]) =>
    fs.writeFile(path.join(assets, name + '.bin'), packet().u8(0).u32(body.length).raw(body).finish())));

  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const catalog = new Map([['brickabrac', game]]);
  const stateDirectory = path.join(directory, 'state');
  const runtime = createOnlineServer({catalog, assets: directory, stateDirectory, origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener('brickabrac');
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const stream = createWebSocketStream(await open(url, 'brickabrac'));
  const thirdStream = createWebSocketStream(await open(url, 'brickabrac'));
  const native = net.createConnection(listener.address().port, '127.0.0.1');
  const lengths = {...packets.SERVER_PACKET_LENGTHS, 6: -2, 64: -2, 66: 0, 67: -1, 69: 4, 70: 1,
    73: 5, 74: 9, 75: 2, 76: 6, 77: 4, 78: 5};
  const mode = value => payload => payload[0] === value;
  const rating = (points, games) => packet().u8(22).u16(points).varint7(games).finish();
  const search = async (player, sizes, spectators, options) => {
    player.send(11, Buffer.of(2, sizes, 0, spectators, options));
    const reply = await player.expect(10, p => p[0] === 3 || p[0] === 4);
    assert.deepEqual(reply, Buffer.of(3, sizes, 0, spectators, options));
  };
  const cancel = async player => {
    player.send(11, Buffer.of(3));
    assert.deepEqual(await player.expect(10, p => p[0] === 2 || p[0] === 4), Buffer.of(2));
  };
  const rankings = [
    {name: null, wins: 1, draws: 0, losses: 0, rating: 1516},
    {name: 'B', wins: 0, draws: 0, losses: 1, rating: 1500},
    {name: 'C', wins: 0, draws: 0, losses: 1, rating: 1484},
  ];
  try {
    const host = await loginClient(stream, [14, 0], 1n, lengths, {11: -1});
    const peer = await loginClient(native, [14, 0], 2n, lengths, {11: -1});
    const third = await loginClient(thirdStream, [14, 0], 3n, lengths, {11: -1});
    const players = [host, peer, third];
    for (const player of players) {
      player.send(9);
      await player.expect(14);
      assert.deepEqual(await player.expect(10, mode(22)), rating(1500, 0));
      player.send(11, Buffer.of(0));
      assert.deepEqual(await player.expect(10, mode(2)), Buffer.of(2));
    }
    await search(host, 2, 2, 1); // Three players, spectators, one level.
    await search(peer, 3, 1, 1);
    await search(third, 2, 2, 2);
    await cancel(peer);
    await search(peer, 2, 2, 1);
    await cancel(third);
    await search(third, 1, 2, 3);
    await cancel(third);
    await search(third, 2, 2, 3);
    for (const player of players) {
      const room = await player.expect(10, mode(4));
      assert.equal(room[3], 3);
      assert.equal(room[5] & 176, 48);
      assert.equal(room[6], 0);
    }
    const start = await host.expect(64);
    assert.deepEqual(start.subarray(0, 3), Buffer.of(1, 3, 0));
    assert.deepEqual((await peer.expect(64)).subarray(0, 3), Buffer.of(1, 3, 1));
    assert.deepEqual((await third.expect(64)).subarray(0, 3), Buffer.of(1, 3, 2));
    const seed = start.readUInt32BE(start.length - 6);
    const rng = new crypto.IsaacCipher([seed]);
    const serve = new crypto.IsaacCipher([rng.next()]);
    const angle = (serve.next() & 2047) - 1024;
    const steps = Math.round(88 * angle / (3072 * 8));
    const board = createBrickABracBoards(loadBrickABracLevels(assets), seed, 3, 1)[0];
    for (let batchStart = 1; batchStart <= 200 && !board.complete(); batchStart += 5) {
      let word = 0;
      for (let i = 0; i < 5; i++) {
        const tick = batchStart + i;
        const control = tick < 152 ? 0
          : tick < 152 + Math.abs(steps) ? (steps > 0 ? 1 : 2) : 4;
        board.advance(control);
        word = (word << 3) | control;
      }
      now += 100;
      host.send(69, packet().u16(word << 1).u32(board.maskedChecksum()).finish());
      const progress = await host.expect(75);
      assert.equal(progress.readUInt16BE(), board.position());
    }
    assert.equal(board.complete(), true);
    assert.equal(board.position(), 2);
    for (const player of [peer, third]) {
      assert.deepEqual(await player.expect(76), Buffer.of(1, 9, 0, 0, 0, 60));
      assert.deepEqual(await player.expect(76), Buffer.of(2, 9, 0, 0, 0, 60));
    }
    for (const [seat, player] of players.entries()) {
      assert.deepEqual(await player.expect(10, mode(22)), rating(1516 - seat * 16, 1));
      assert.deepEqual(await player.expect(78), Buffer.of(0, 0, 0, 16, 1));
      assert.deepEqual(await player.expect(78), Buffer.of(1, 0, 0, 0, 2));
      assert.deepEqual(await player.expect(78), Buffer.of(2, 255, 255, 240, 3));
      assert.deepEqual(await player.expect(67), Buffer.of(0, 1, 2));
    }
    assert.deepEqual(await requestRankings(host, 10), rankings);
    host.send(67);
    assert.deepEqual(await peer.expect(70), Buffer.of(1));
    host.send(67);
    assert.deepEqual(await peer.expect(70), Buffer.of(0));
    host.send(67);
    assert.deepEqual(await peer.expect(70), Buffer.of(1));
    peer.send(67);
    assert.deepEqual(await third.expect(70), Buffer.of(1));
    assert.deepEqual(await third.expect(70), Buffer.of(0));
    assert.deepEqual(await third.expect(70), Buffer.of(1));
    assert.deepEqual(await third.expect(70), Buffer.of(3));
    third.send(67);
    await startFromRematchRoom(host, 66, 64);
    const rematch = await host.expect(64);
    assert.equal(rematch[0], 0);
    const peerRematch = await peer.expect(64);
    assert.deepEqual(peerRematch.subarray(3), rematch.subarray(3));
    assert.deepEqual((await third.expect(64)).subarray(3), rematch.subarray(3));
    const [reset] = createBrickABracBoards(loadBrickABracLevels(assets), rematch.readUInt32BE(rematch.length - 6), 3, 1);
    for (let tick = 0; tick < 5; tick++) reset.advance(0);
    host.send(69, packet().u16(0).u32(reset.maskedChecksum()).finish());
    assert.deepEqual(await host.expect(75), Buffer.alloc(2));
    host.send(66);
    await host.expect(66);
    peer.send(66);
    await peer.expect(66);
    assert.deepEqual(await third.expect(67), Buffer.of(2, 1, 0));
  } finally {
    stream.destroy();
    thirdStream.destroy();
    native.destroy();
  }
  await runtime.close();
  const restarted = await start(t, catalog, directory, stateDirectory);
  const reconnected = createWebSocketStream(await open(restarted, 'brickabrac'));
  try {
    const player = await loginClient(reconnected, [14, 0], 1n, lengths, {11: -1});
    assert.deepEqual(await requestRankings(player, 10), rankings);
    player.send(9);
    await player.expect(14);
    assert.deepEqual(await player.expect(10, mode(22)), rating(1516, 1));
  } finally {
    reconnected.destroy();
  }
});

test('Brick-a-Brac keeps a five-player rated game live after its first seat disconnects', {
  timeout: 10000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const assets = process.env.FUNORB_PUBLIC_DIR;
  const game = loadCatalogGames(path.join(assets, 'game-catalog.json')).get('brickabrac');
  const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-brickabrac-rated-'));
  t.after(() => fs.rm(stateDirectory, {recursive: true, force: true}));
  const url = await start(t, new Map([['brickabrac', game]]), assets, stateDirectory);
  const streams = [];
  const lengths = {...packets.SERVER_PACKET_LENGTHS, 6: -2, 64: -2, 66: 0, 67: -1, 69: 4, 78: 5};
  try {
    const players = [];
    for (let seat = 0; seat < 5; seat++) {
      const stream = createWebSocketStream(await open(url, 'brickabrac'));
      streams.push(stream);
      const player = await loginClient(stream, [14, 0], BigInt(seat + 1), lengths, {11: -1});
      players.push(player);
      player.send(9);
      await player.expect(14);
      player.send(11, Buffer.of(0));
      await player.expect(10, packet => packet[0] === 2);
      player.send(11, Buffer.of(2, 8, 0, 1, 8));
      assert.deepEqual(await player.expect(10, packet => packet[0] === 3), Buffer.of(3, 8, 0, 1, 8));
    }
    for (const [seat, player] of players.entries()) {
      const packet = await player.expect(64);
      assert.deepEqual(packet.subarray(0, 3), Buffer.of(1, 5, seat));
      assert.deepEqual(packet.subarray(-2), Buffer.of(255, 0));
    }
    const winner = players[4];
    for (let seat = 0; seat < 4; seat++) {
      streams[seat].destroy();
      const result = await winner.expect(69);
      assert.equal(result[0], seat);
    }
    assert.deepEqual(await winner.expect(78), Buffer.of(4, 0, 0, 16, 1));
    assert.deepEqual(await winner.expect(67), Buffer.of(4, 3, 2, 1, 0));
    const rows = await requestRankings(winner, 10);
    assert.deepEqual(rows.map(({rating, wins, losses}) => [rating, wins, losses]),
      [[1516, 1, 0], [1508, 0, 1], [1500, 0, 1], [1492, 0, 1], [1484, 0, 1]]);
  } finally {
    for (const stream of streams) stream.destroy();
  }
});

test('Virogrid validates jumps and captures and shares board snapshots and results across transports', {
  timeout: 10000,
}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-virogrid-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'virogrid', js5GameId: 77, gamecrc: 1, assetRoot: '/assets/virogrid'};
  const assets = path.join(directory, game.assetRoot);
  await fs.mkdir(assets, {recursive: true});
  await fs.writeFile(path.join(assets, '255-255.bin'), Buffer.alloc(5));
  const runtime = createOnlineServer({catalog: new Map([['virogrid', game]]), assets: directory,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener('virogrid');
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const hostStream = createWebSocketStream(await open(url, 'virogrid'));
  const spectatorStream = createWebSocketStream(await open(url, 'virogrid'));
  const guestSocket = net.createConnection(listener.address().port, '127.0.0.1');
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 57: -2, 58: -2, 59: 0, 60: 4, 61: 5, 62: 2, 65: 1};
  const logIn = (stream, id) => loginClient(stream, [14, 0], BigInt(id), serverLengths, {11: -1});
  const mode = value => packet => packet[0] === value;
  const startPrefix = Buffer.of(2, 0, 0, 0, 65, 0, 0, 66, 0);
  try {
    const host = await logIn(hostStream, 1);
    const guest = await logIn(guestSocket, 2);
    const spectator = await logIn(spectatorStream, 3);
    for (const player of [host, guest, spectator]) {
      player.send(9);
      await player.expect(14);
    }
    host.send(11, Buffer.of(4, 2, 132, 2, 0));
    const room = await host.expect(10, mode(4));
    assert.deepEqual(room.subarray(6, 8), Buffer.of(2, 0));
    const id = room.readUInt16BE(1);
    const roomAction = action => Buffer.of(action, id >>> 8, id & 255);
    guest.send(11, roomAction(8));
    await guest.expect(10, mode(4));
    host.send(57);
    for (const [seat, player] of [host, guest].entries()) {
      assert.deepEqual(await player.expect(57), Buffer.concat([startPrefix, Buffer.of(seat, 0)]));
      assert.deepEqual(await player.expect(60), Buffer.of(0, 0, 11, 234));
    }

    guest.send(58, Buffer.of(0, 0, 5, 0, 6)); // Wrong player.
    host.send(58, Buffer.of(200, 1, 0, 0, 0)); // Stale turn.
    host.send(58, Buffer.of(0, 1, 2, 0, 0)); // L-shaped jumps are invalid.
    host.send(58, Buffer.of(0, 0, 5, 0, 6)); // The source is an enemy cell.
    const moves = [[0, 2, 0, 0], [0, 4, 0, 6], [0, 3, 0, 2], [4, 0, 6, 0],
      [4, 4, 6, 6], [4, 2, 4, 0], [4, 3, 4, 4]];
    for (const [turn, move] of moves.entries()) {
      const seat = turn % 2;
      const current = seat === 0 ? host : guest;
      current.send(58, Buffer.of(turn, ...move));
      for (const player of turn > 2 ? [host, guest, spectator] : [host, guest]) {
        assert.deepEqual(await player.expect(61), Buffer.of(seat, ...move));
        if (turn < moves.length - 1) assert.deepEqual(await player.expect(60), Buffer.of(1 - seat, turn + 1, 11, 234));
      }
      if (turn === 2) {
        spectator.send(11, roomAction(10));
        const cells = Buffer.alloc(49, 255);
        cells.fill(0, 2, 5);
        cells[42] = 1;
        cells[48] = 0;
        assert.deepEqual(await spectator.expect(58), Buffer.concat([startPrefix, Buffer.of(255, 2), cells]));
        assert.deepEqual((await spectator.expect(60)).subarray(0, 2), Buffer.of(1, 3));
      }
    }
    for (const player of [host, guest, spectator]) assert.deepEqual(await player.expect(62), Buffer.of(0, 1));
    host.send(61);
    assert.deepEqual(await guest.expect(65), Buffer.of(1));
    guest.send(61);
    await startFromRematchRoom(host, 59, 57);
    await spectator.expect(59);
    assert.deepEqual(await spectator.expect(58), Buffer.concat([startPrefix, Buffer.of(255, 0)]));
    for (const [seat, player] of [host, guest].entries()) {
      assert.deepEqual(await player.expect(57), Buffer.concat([startPrefix, Buffer.of(seat, 0)]));
      assert.deepEqual(await player.expect(60), Buffer.of(1, 0, 11, 234));
    }
    guest.send(60);
    assert.deepEqual(await host.expect(62), Buffer.of(0, 0));
    host.send(11, roomAction(9));
    await guest.expect(10, mode(0));
    await spectator.expect(59);
    for (const player of [host, guest]) {
      player.send(11, Buffer.of(0));
      await player.expect(10, mode(2));
    }
    host.send(11, Buffer.of(2, 1, 0, 2, 4, 2)); // 60 seconds and 11×11 only.
    await host.expect(10, mode(3));
    guest.send(11, Buffer.of(2, 1, 0, 2, 4, 1)); // 9×9 does not match.
    await guest.expect(10, mode(3));
    guest.send(11, Buffer.of(2, 1, 0, 2, 4, 3));
    const ratedId = (await host.expect(10, mode(4))).readUInt16BE(1);
    for (const player of [host, guest]) {
      assert.deepEqual((await player.expect(57)).subarray(0, 3), Buffer.of(2, 2, 1));
      await player.expect(60);
    }
    spectator.send(11, Buffer.of(10, ratedId >>> 8, ratedId & 255));
    const cells = Buffer.alloc(121, 255);
    cells[0] = cells[120] = 0;
    cells[10] = cells[110] = 1;
    const ratedSnapshot = await spectator.expect(58);
    assert.deepEqual(ratedSnapshot.subarray(-123), Buffer.concat([Buffer.of(255, 2), cells]));
    guest.send(60);
    assert.deepEqual(await host.expect(10, mode(22)), Buffer.of(22, 5, 236, 1));
    assert.deepEqual(await host.expect(62), Buffer.of(0, 0));
    host.send(7, Buffer.of(0, 10));
    const rankings = await host.expect(6);
    assert.deepEqual(rankings.subarray(0, 4), Buffer.of(0, 2, 66, 0));
    assert.equal(rankings.readBigUInt64BE(4) >> 43n, 1n);
    assert.equal(rankings.readUInt16BE(12), 1516);
  } finally {
    hostStream.destroy();
    guestSocket.destroy();
    spectatorStream.destroy();
  }
});

test('Chess and TetraLink rated queues and leaderboards share persistent results', {timeout: 12000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-rated-online-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const stateDirectory = path.join(directory, 'state');
  const catalog = new Map();
  for (const [slug, js5GameId] of [['chess', 14], ['tetralink', 17]]) {
    const game = {internalName: slug, js5GameId, gamecrc: 1, assetRoot: '/assets/' + slug};
    catalog.set(slug, game);
    await fs.mkdir(path.join(directory, game.assetRoot), {recursive: true});
    await fs.writeFile(path.join(directory, game.assetRoot, '255-255.bin'), Buffer.alloc(5));
  }
  const runtime = createOnlineServer({catalog, assets: directory, stateDirectory, origins: [origin], rsaKey});
  t.after(() => runtime.close());
  runtime.server.listen(0, '127.0.0.1');
  await once(runtime.server, 'listening');
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const mode = value => packet => packet[0] === value;
  const rating = (points, games) => Buffer.of(22, points >>> 8, points & 255, games);
  const clientFor = (slug, stream, id) => {
    const chess = slug === 'chess';
    const serverLengths = {0: 0, 6: -2, 10: -1, 13: -1, 14: 0, 15: 0, 57: -2, 58: -2, 59: 0,
      60: chess ? 7 : 4, 61: chess ? 5 : 2, 62: 1, 63: 1, 65: 1};
    return loginClient(stream, [14, 0], BigInt(id), serverLengths, {11: -1});
  };
  const win = {wins: 1, draws: 0, losses: 0, rating: 1516};
  const loss = {wins: 0, draws: 0, losses: 1, rating: 1484};
  async function search(player, spectators, timeMask) {
    player.send(11, Buffer.of(2, 0, 0, spectators, timeMask));
    const reply = await player.expect(10, packet => packet[0] === 3 || packet[0] === 4);
    assert.deepEqual(reply, Buffer.of(3, 0, 0, spectators, timeMask));
  }
  async function cancelSearch(player) {
    player.send(11, Buffer.of(3));
    const reply = await player.expect(10, packet => packet[0] === 2 || packet[0] === 4);
    assert.deepEqual(reply, Buffer.of(2));
  }
  for (const slug of catalog.keys()) {
    const listener = runtime.createTcpListener(slug);
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const hostStream = createWebSocketStream(await open(url, slug));
    const guestSocket = net.createConnection(listener.address().port, '127.0.0.1');
    try {
      const host = await clientFor(slug, hostStream, 1);
      const guest = await clientFor(slug, guestSocket, 2);
      assert.deepEqual(await requestRankings(host, 10), []);
      for (const player of [host, guest]) {
        player.send(9);
        await player.expect(14);
        assert.deepEqual(await player.expect(10, mode(22)), rating(1500, 0));
        player.send(11, Buffer.of(0));
        assert.deepEqual(await player.expect(10, mode(2)), Buffer.of(2));
      }
      await search(host, 1, 64);
      await search(guest, 1, 32);
      await cancelSearch(guest);
      await search(guest, 2, 64);
      await cancelSearch(guest);
      await search(guest, 1, 64);
      for (const player of [host, guest]) {
        const room = await player.expect(10, mode(4));
        assert.equal(room[5] & 176, 32);
        assert.equal(room[6], 6);
        assert.deepEqual((await player.expect(57)).subarray(0, 2), Buffer.of(6, 1));
      }
      guest.send(slug === 'chess' ? 59 : 60);
      for (const [seat, player] of [host, guest].entries()) {
        assert.deepEqual(await player.expect(10, mode(22)), rating(seat ? 1484 : 1516, 1));
        assert.deepEqual(await player.expect(62), Buffer.of(0));
      }
      assert.deepEqual(await requestRankings(host, 10), [{name: null, ...win}, {name: 'B', ...loss}]);
      assert.deepEqual(await requestRankings(guest, 1), [{name: null, ...loss}, {name: 'A', ...win}]);
      if (slug === 'tetralink') {
        host.send(61);
        assert.deepEqual(await guest.expect(65), Buffer.of(1));
        guest.send(61);
        await startFromRematchRoom(host, 59, 57);
        for (const player of [host, guest]) {
          assert.deepEqual((await player.expect(57)).subarray(0, 2), Buffer.of(6, 0));
        }
        host.send(60);
        assert.deepEqual(await guest.expect(62), Buffer.of(1));
      }
    } finally {
      hostStream.destroy();
      guestSocket.destroy();
    }
  }
  await runtime.close();
  const restarted = await start(t, catalog, directory, stateDirectory);
  for (const slug of catalog.keys()) {
    for (const [id, points] of [[1, 1516], [2, 1484]]) {
      const stream = createWebSocketStream(await open(restarted, slug));
      try {
        const player = await clientFor(slug, stream, id);
        assert.deepEqual(await requestRankings(player, 10), id === 1
          ? [{name: null, ...win}, {name: 'B', ...loss}]
          : [{name: null, ...loss}, {name: 'A', ...win}]);
        player.send(9);
        await player.expect(14);
        assert.deepEqual(await player.expect(10, mode(22)), rating(points, 1));
      } finally {
        stream.destroy();
      }
    }
  }
});

test('Dungeon Assault shares construction, recruitment, rankings and raids across transports and restart', {timeout: 10000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-dungeon-assault-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'dungeonassault', js5GameId: 32, gamecrc: 1, assetRoot: '/assets/dungeonassault'};
  const assets = path.join(directory, game.assetRoot);
  await fs.mkdir(assets, {recursive: true});
  await fs.writeFile(path.join(assets, '255-255.bin'), Buffer.alloc(5));
  const catalog = new Map([[game.internalName, game]]);
  const stateDirectory = path.join(directory, 'state');
  const runtime = createOnlineServer({catalog, assets: directory, stateDirectory, origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const native = runtime.createTcpListener(game.internalName);
  native.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(native, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 54: -1, 55: 704, 56: -2, 57: -2, 59: 8, 61: -1,
    62: -2, 66: 2, 67: 9, 68: 3, 70: 0, 72: 0};
  const clientLengths = {...packets.CLIENT_PACKET_LENGTHS, 56: 8, 57: 44, 58: 0, 60: -1, 61: 3, 62: 0, 63: 2, 69: 2, 70: 4, 71: -1, 72: 1};
  const defenderStream = net.createConnection(native.address().port, '127.0.0.1');
  const attackerStream = createWebSocketStream(await open(url, game.internalName));
  t.after(() => { defenderStream.destroy(); attackerStream.destroy(); });
  const defender = await loginClient(defenderStream, [14, 0], 1n, serverLengths, clientLengths);
  const attacker = await loginClient(attackerStream, [14, 0], 2n, serverLengths, clientLengths);
  for (const player of [defender, attacker]) assert.equal((await player.expect(54)).length, 33);
  const firstProfile = await defender.expect(55);
  assert.equal(firstProfile.readInt32BE(9), 2500);
  const starter = await attacker.expect(55);
  assert.equal(starter.readInt32BE(9), 2500);
  assert.equal(starter[25], 0);
  attacker.send(72, Buffer.of(1));
  assert.equal((await attacker.expect(55))[25], 1);

  const passages = [44, 48, 52].map(offset => firstProfile.readInt32BE(offset));
  const route = [DUNGEON_ENTRANCES[0]];
  const visited = new Map([[route[0], null]]);
  for (const tile of route) {
    for (const {next} of getDungeonDoors(passages, tile)) {
      if (visited.has(next)) continue;
      visited.set(next, tile);
      route.push(next);
    }
  }
  assert.equal(visited.size, 49);
  const pathToHoard = [];
  for (let tile = DUNGEON_CENTER; tile !== null; tile = visited.get(tile)) pathToHoard.unshift(tile);
  const editable = Array.from({length: 49}, (_, id) => id).filter(id => id !== DUNGEON_CENTER && !DUNGEON_ENTRANCES.includes(id));
  const changedRoom = editable.findIndex(id => !pathToHoard.includes(id));
  const construction = Buffer.alloc(44);
  construction[changedRoom] = 4;
  defender.send(57, construction, [1, 7]);
  const built = await defender.expect(55);
  assert.equal(built.readInt32BE(9), 2300);
  assert.deepEqual(built.subarray(56 + 5 * changedRoom, 61 + 5 * changedRoom), Buffer.of(4, 0, 0, 1, 4));
  defender.send(57, Buffer.alloc(44, 4));
  assert.deepEqual(await defender.expect(55), built);
  defender.send(58);
  assert.equal((await defender.expect(55))[0], 1);

  attacker.send(56, Buffer.of(255, 255, 3, 255, 255, 255, 255, 255));
  const recruited = await attacker.expect(55);
  assert.equal(recruited.readInt32BE(9), 2400);
  assert.deepEqual(recruited.subarray(288, 294), Buffer.of(3, 2, 1, 2, 1, 0));
  attacker.send(70, Buffer.of(0, 0, 0, 10));
  const ranking = await attacker.expect(56);
  assert.deepEqual(ranking.subarray(0, 10), Buffer.of(0, 0, 1, 0, 0, 0, 1, 0, 65, 0));
  attacker.send(60, Buffer.of(0, 65, 0));
  const target = await attacker.expect(61);
  assert.equal(target.at(-1), 0);
  attacker.send(61, Buffer.of(target[3], target[4], 4));
  const opening = await attacker.expect(62);
  assert.deepEqual(opening.subarray(244, 254), Buffer.of(255, 255, 3, 2, 1, 2, 1, 0, 0, 0));
  assert.equal(opening[280], 4);
  assert.deepEqual(opening.subarray(283), Buffer.of(0, 65, 0));
  for (const tile of pathToHoard) {
    attacker.send(63, Buffer.of(tile, 0));
    const entered = await attacker.expect(59);
    assert.equal(entered[0], tile);
  }
  const hoard = await attacker.expect(67);
  assert.equal(hoard.readUIntBE(0, 3), 2300);
  assert.equal(hoard.readUIntBE(6, 3), 125);
  attacker.send(69, Buffer.of(0, 20));
  const result = await attacker.expect(68);
  const stolen = result[2] ? 0 : 20;
  assert.equal(result.readUInt16BE(0), 20);
  const updatedDefender = await defender.expect(55);
  assert.equal(updatedDefender.readInt32BE(9), 2300 - stolen);
  assert.equal(updatedDefender.readInt32BE(1), 2500 - stolen);
  assert.equal(updatedDefender.readBigUInt64BE(459), 2n); // Recent attacker B in the original profile history.
  attacker.send(62);
  await attacker.expect(72);
  attackerStream.destroy();
  defenderStream.destroy();
  await runtime.close();
  const restarted = await start(t, catalog, directory, stateDirectory);
  const stream = createWebSocketStream(await open(restarted, game.internalName));
  t.after(() => stream.destroy());
  const returning = await loginClient(stream, [14, 0], 2n, serverLengths, clientLengths);
  const persisted = await returning.expect(55);
  assert.equal(persisted.readInt32BE(9), 2525 + stolen);
  assert.equal(persisted.readInt32BE(1), 2500 + stolen);
  assert.equal(persisted.readUIntBE(26, 3), 1);
  assert.equal(persisted.readUIntBE(29, 3), Number(!result[2]));
  assert.equal(persisted[25], 1);
  assert.equal(persisted[288], 3);
});

test('Dungeon Assault replays raider abilities across transports and settles post-raid Revive once', {timeout: 10000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-dungeon-abilities-'));
  const game = {internalName: 'dungeonassault', js5GameId: 32, gamecrc: 1, assetRoot: '/assets/dungeonassault'};
  const assets = path.join(directory, game.assetRoot);
  const stateDirectory = path.join(directory, 'state');
  await fs.mkdir(assets, {recursive: true});
  await fs.writeFile(path.join(assets, '255-255.bin'), Buffer.alloc(5));
  const stateFile = path.join(stateDirectory, game.internalName + '.json');
  const {storage, authenticate} = openCatalogState(stateFile);
  const id = (name, username_raw) => String(authenticate({username: name, username_raw, password: 'hunter2'}).playerId);
  const defenderId = id('A', 1n);
  const attackerId = id('B', 2n);
  const base = {published: true, renown: 70000, treasure: 20000, title: 255, stage: 1, streak: 0, artifacts: 0,
    masteryCollected: Array(6).fill(0), masteryBuilt: Array(6).fill(0), achievements: [],
    passages: [3, 0, 0], rooms: Array(EDITABLE_ROOMS.length).fill(0), roster: Array(8).fill(null)};
  const rooms = [...base.rooms];
  rooms[EDITABLE_ROOMS.indexOf(1)] = 15;
  rooms[EDITABLE_ROOMS.indexOf(2)] = 34;
  const roster = [25, 5, 19, 29, 9, 31, 16, 3].map(type => ({type, stats: DUNGEON_RAIDERS.get(type).stats, upgrades: 0}));
  const profileKey = 'funorb.dungeon-assault.profiles';
  storage.setItem(profileKey, JSON.stringify([[defenderId, {...base, name: 'A', rooms}],
    [attackerId, {...base, name: 'B', roster}]]));
  const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets: directory,
    stateDirectory, origins: [origin], rsaKey});
  t.after(async () => {
    await runtime.close();
    await fs.rm(directory, {recursive: true, force: true});
  });
  const native = runtime.createTcpListener(game.internalName);
  native.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(native, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 54: -1, 55: 704, 56: -2, 59: 8, 61: -1, 62: -2,
    65: -1, 66: 2, 72: 0};
  const clientLengths = {...packets.CLIENT_PACKET_LENGTHS, 60: -1, 61: 3, 62: 0, 63: 2, 64: -1, 65: 0};

  async function startRaid(player, partyMask) {
    player.send(60, Buffer.of(0, 65, 0));
    const target = await player.expect(61);
    player.send(61, Buffer.of(target[3], target[4], partyMask));
    assert.equal((await player.expect(62))[280], 4);
  }
  async function move(player, tile, slot) {
    player.send(63, Buffer.of(tile, slot));
    assert.equal((await player.expect(59))[0], tile);
  }

  const browser = createWebSocketStream(await open(url, game.internalName));
  t.after(() => browser.destroy());
  const webPlayer = await loginClient(browser, [14, 0], 2n, serverLengths, clientLengths);
  await webPlayer.expect(55);
  await startRaid(webPlayer, 15);
  webPlayer.send(64, Buffer.of(0, 1, 1));
  webPlayer.send(64, Buffer.of(0, 1, 2), [1, 2, 3]);
  assert.deepEqual(await webPlayer.expect(65), Buffer.of(0, 1, 2, 15, 1, 1, 1, 1, 3, 34, 10, 6, 5, 10, 1));
  await move(webPlayer, 0, 0);
  webPlayer.send(64, Buffer.of(1, 3));
  assert.deepEqual(await webPlayer.expect(65), Buffer.of(1, 3));
  browser.destroy();

  const stream = net.createConnection(native.address().port, '127.0.0.1');
  t.after(() => stream.destroy());
  const player = await loginClient(stream, [14, 0], 2n, serverLengths, clientLengths);
  await player.expect(55);
  const resumed = await player.expect(62);
  assert.deepEqual(resumed.subarray(12, 22), Buffer.of(15, 1, 1, 1, 1, 34, 10, 6, 5, 10));
  assert.equal(resumed[246 + 3 * 8 + 6], 1); // The fourth raider has Harden.
  await move(player, 1, 2);
  player.send(64, Buffer.of(2));
  assert.deepEqual(await player.expect(65), Buffer.of(2));
  await move(player, 2, 3);
  player.send(64, Buffer.of(3, 13, 1));
  player.send(64, Buffer.of(3, 1, 12));
  assert.deepEqual(await player.expect(65), Buffer.of(3, 1, 12));
  player.send(62);
  await player.expect(55);
  await player.expect(72);

  await startRaid(player, 240);
  await move(player, 0, 1);
  await move(player, 1, 1);
  player.send(64, Buffer.of(1, 2));
  assert.deepEqual(await player.expect(65), Buffer.of(1, 2));
  await move(player, 2, 3);
  player.send(65);
  const loss = await player.expect(55);
  assert.equal(loss[276 + 5 * 6 + 5], 255); // Master of Chaos died when the raid failed.
  assert.equal((await player.expect(66)).readUInt16BE(), 32768);
  player.send(64, Buffer.of(0, 1));
  assert.deepEqual(await player.expect(65), Buffer.of(0, 1));
  const revived = await player.expect(55);
  assert.equal(revived[276 + 5 * 6 + 5], 3);
  assert.equal(revived[276 + 6 * 6 + 5], 255);
  assert.equal(revived.readUIntBE(26, 3), 2);
  assert.equal(revived.readUIntBE(29, 3), 0);
  assert.equal(revived.readInt32BE(1), 66544);
  assert.equal(revived.readInt32BE(5), 70000);
  player.send(62);
  await player.expect(72);
  const stored = JSON.parse(openCatalogState(stateFile).storage.getItem(profileKey));
  assert.equal(stored[1][1].raidLosses, 2);
  assert.equal(stored[0][1].defenseWins, 2);
  assert.equal(stored[0][1].renown, 73456);
  assert.deepEqual(stored[1][1].roster[3].stats, [1, 12, 2, 2]);
  assert.equal(stored[1][1].roster[5].upgrades, 3);
});

test('Dungeon Assault matches the original client for an extended fight and duplicate raider types', () => {
  function encounter(room, type) {
    const rooms = Array(EDITABLE_ROOMS.length).fill(0);
    rooms[EDITABLE_ROOMS.indexOf(1)] = room;
    const stats = DUNGEON_RAIDERS.get(type).stats;
    const party = [0, 1].map(slot => ({type, stats, slot, upgrades: 0, status: 0}));
    const raid = openDungeonRaid('defender', {rooms, passages: [1, 0, 0]}, party);
    assert.ok(moveDungeonRaider(raid, 0, 0));
    assert.ok(moveDungeonRaider(raid, 1, 0));
    return raid;
  }
  const extendedFight = encounter(26, 4);
  extendedFight.party[0].buffs = 7;
  const highRoll = (defence, attack) => attack > 0 && attack >= defence;
  // The original client forced two successful strikes once the fight passed 100 exchanges.
  assert.equal(fightDungeonEncounter(extendedFight, 0, highRoll), 20997);
  assert.equal(extendedFight.room, 1);
  assert.equal(extendedFight.party[0].buffs, 0);

  const cave = encounter(16, 3);
  assert.equal(fightDungeonEncounter(cave, 0, highRoll), 16385);
  assert.deepEqual(cave.party.map(raider => raider.stats[0]), [1, 2]);
});

test('Dungeon Assault persists bounty claims and pairwise raid risk while applying lost-renown recovery', () => {
  const hour = 3600000;
  const epoch = Date.UTC(2026, 0, 1);
  let time = epoch, forceWake = false;
  const base = {published: true, renown: 2500, treasure: 1000, title: 255, stage: 1, streak: 0,
    artifacts: 0, peakRenown: 2500, renownBeforeLosses: 3000, incomeAt: epoch,
    masteryCollected: Array(6).fill(0), masteryBuilt: Array(6).fill(0), achievements: [],
    passages: [7, (1 << 13) | (1 << 20) | (1 << 27), 0], rooms: Array(44).fill(0),
    roster: [{type: 3, stats: [2, 1, 2, 1], upgrades: 0}, ...Array(7).fill(null)]};
  const storage = new Map([['funorb.dungeon-assault.profiles', JSON.stringify([
    ['1', {...base, name: 'A', renown: 10000, peakRenown: 10000, renownBeforeLosses: 10000}],
    ['2', {...base, name: 'B'}], ['3', {...base, name: 'C'}],
  ])]]);
  const records = () => new Map(JSON.parse(storage.get('funorb.dungeon-assault.profiles')));
  const openService = () => createDungeonAssaultService({
    now: () => time, lootRoll: below => forceWake && below === 1000000 ? 0 : below - 1,
    storage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)},
    send(player, opcode, packet) { player.received.set(opcode, packet); },
  });
  let service = openService();
  const player = {playerId: 2n, received: new Map()};
  const other = {playerId: 3n, received: new Map()};
  function send(peer, opcode, ...payload) { assert.ok(service.handle(peer, opcode, Buffer.of(...payload))); }
  function select(peer) {
    send(peer, 60, 0, 65, 0);
    return peer.received.get(61);
  }
  function enterHoard(peer, target) {
    send(peer, 61, target[3], target[4], 1);
    assert.equal(peer.received.get(62)[282], target[5]);
    for (const tile of [0, 1, 2, 3, 10, 17, 24]) send(peer, 63, tile, 0);
    return peer.received.get(67).readUIntBE(6, 3);
  }
  service.onLogin(player);
  service.onLogin(other);
  assert.equal(enterHoard(player, select(player)), 500);
  assert.equal(enterHoard(other, select(other)), 0);
  assert.equal(records().get('1').treasure, 1000);
  assert.equal(records().get('2').renown, 2500);
  assert.equal(records().get('2').treasure, 1500);
  service.disconnect(player);
  service.onLogin(player);
  assert.equal(player.received.get(67).readUIntBE(6, 3), 500);
  assert.equal(records().get('2').treasure, 1500);
  send(player, 69, 0, 100);
  assert.deepEqual(player.received.get(68), Buffer.of(0, 100, 0));
  assert.equal(records().get('2').renown, 2600);
  assert.equal(records().get('2').renownBeforeLosses, 3059);
  assert.equal(records().get('2').treasure, 1559);
  assert.equal(records().get('2').earnedTreasure, 559);
  assert.equal(records().get('1').treasure, 900);
  send(player, 62);
  send(other, 62); // Closing after reaching the hoard does not cost renown.
  assert.equal(records().get('3').renown, 2500);

  service = openService();
  service.onLogin(player);
  service.onLogin(other);
  const protectedTarget = select(player);
  assert.equal(protectedTarget[5], 1);
  assert.equal(protectedTarget.readUInt32BE(6), (epoch + 8 * hour) / 60000 - 16912800);
  assert.equal(select(other)[5], 0);
  assert.equal(enterHoard(player, protectedTarget), 0);
  forceWake = true;
  send(player, 69, 0, 100);
  assert.deepEqual(player.received.get(68), Buffer.of(0, 100, 16));
  assert.equal(records().get('2').renown, 2600);
  assert.equal(records().get('2').treasure, 1559);
  send(player, 62);

  time += 8 * hour;
  assert.equal(select(player)[5], 0);
  send(player, 70, 0, 0, 0, 10);
  const rankings = player.received.get(56);
  const firstNames = Buffer.from('\0A\0\0A\0\0\0\0\0');
  assert.deepEqual(rankings.subarray(7, 7 + firstNames.length), firstNames);
  const renownOffset = 7 + firstNames.length + 3; // Page header, four strings and three title bytes.
  assert.equal(rankings.readUIntBE(renownOffset, 3), 10880);
  const firstBounty = rankings.readUIntBE(renownOffset + 6, 3);
  assert.equal(firstBounty, 136);
  assert.equal(enterHoard(other, select(other)), firstBounty);
  assert.equal(records().get('3').treasure, 1000 + firstBounty);
  assert.equal(enterHoard(player, select(player)), 0);
  forceWake = false;
  send(player, 69, 2, 88); // 600 gold from the same 900-gold hoard.
  assert.deepEqual(player.received.get(68), Buffer.of(2, 88, 0));
  send(other, 69, 1, 194); // The quote was still 900, but only 300 remains.
  assert.deepEqual(other.received.get(68), Buffer.of(1, 44, 0));
  assert.equal(records().get('1').treasure, 0);
});

test('Zombie Dawn Multiplayer restores the native profile across TCP, WebSockets and restart', {timeout: 15000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-zombie-multiplayer-profile-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'zombiedawnmulti', js5GameId: 14, gamecrc: 1, assetRoot: '/zombiedawnmulti'};
  const assets = path.join(directory, 'assets');
  const gameAssets = path.join(assets, game.assetRoot);
  await fs.mkdir(gameAssets, {recursive: true});
  await fs.writeFile(path.join(gameAssets, '255-255.bin'), Buffer.alloc(5));

  // Produced by the client's PlayerProfile.encodeProfile for a fresh account.
  const starter = Buffer.alloc(75);
  Buffer.from('050000ff03ff08ffffffffff3a3b3500000000002c2000000000010b00', 'hex').copy(starter);
  const saved = Buffer.from(starter);
  saved[1] = 1; // Alternate controls.
  saved[4] = 1; // Equip Meltdown in place of Disguise.
  const forged = Buffer.from(saved);
  forged.writeBigUInt64BE(0x7fffffffffffffffn, 20);
  forged[28] = 1;
  forged[29] = 32;
  forged.writeUInt16BE(8, 30);
  forged.writeBigUInt64BE(0x7fffffffffffffffn, 32);

  async function checkProfile(client, expected) {
    client.send(6, Buffer.of(0));
    const reply = await client.expect(5);
    assert.deepEqual(reply.subarray(0, 2), Buffer.of(0, 75));
    assert.deepEqual(reply.subarray(2, -4), expected);
    assert.equal(reply.readUInt32BE(reply.length - 4), accountRecordCrc(reply.subarray(0, -4)));
  }

  function writeProfile(client, profile, corruptCrc = false) {
    const record = Buffer.concat([Buffer.of(1, profile.length), profile, Buffer.alloc(4)]);
    const crc = accountRecordCrc(record.subarray(0, -4));
    record.writeUInt32BE(corruptCrc ? (crc ^ 1) >>> 0 : crc, record.length - 4);
    client.send(6, record, [1, 2, 19, 63]);
    return Buffer.concat([Buffer.of(1), record.subarray(-4)]);
  }

  for (const restored of [false, true]) {
    const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets,
      stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
    const listener = runtime.createTcpListener(game.internalName);
    runtime.server.listen(0, '127.0.0.1');
    listener.listen(0, '127.0.0.1');
    await Promise.all([once(runtime.server, 'listening'), once(listener, 'listening')]);
    const url = `http://127.0.0.1:${runtime.server.address().port}`;
    const web = createWebSocketStream(await open(url, game.internalName));
    const native = net.createConnection(listener.address().port, '127.0.0.1');
    const login = (stream, id) => loginClient(stream, [14, 0], BigInt(id), packets.SERVER_PACKET_LENGTHS,
      {...packets.CLIENT_PACKET_LENGTHS, 6: -1});
    try {
      const owner = await login(restored ? native : web, 1);
      const other = await login(restored ? web : native, 2);
      await checkProfile(other, starter);
      if (!restored) {
        await checkProfile(owner, starter);
        const ack = writeProfile(owner, forged);
        assert.deepEqual(await owner.expect(5), ack);
        writeProfile(owner, starter, true);
        const invalid = Buffer.from(starter);
        invalid[28] = 255;
        writeProfile(owner, invalid);
      }
      await checkProfile(owner, saved);
    } finally {
      web.destroy();
      native.destroy();
      await runtime.close();
    }
  }
});

test('Zombie Dawn Multiplayer earns and restores research from rated results', () => {
  const storage = new Map();
  const profileContext = {
    storage: {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value)},
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
  };
  const profile = createZombieDawnMultiplayerProfile(profileContext);
  const map = {id: 2, seats: 2, columns: 20, rows: 14, openTiles: new Uint8Array(280).fill(1), actors: [
    {type: 4, team: 0, x: 48, y: 48}, {type: 4, team: 1, x: 384, y: 48},
    ...Array.from({length: 30}, () => ({type: 0, team: 0, flags: 0, x: 54, y: 54})),
    {type: 0, team: 1, flags: 1 << 30, x: 390, y: 54}, {type: 0, team: 1, flags: 1 << 30, x: 384, y: 240},
    {type: 0, team: 0, flags: 0, x: 48, y: 240},
  ]};
  const [owner, opponent] = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  const spectator = {packets: []};
  const readProfile = (service, player) => {
    service.handle(player, 6, Buffer.of(0));
    return player.packets.at(-1)[1].subarray(2, -4);
  };
  const writeProfile = (service, player, bytes) => {
    const request = Buffer.concat([Buffer.of(1, bytes.length), bytes, Buffer.alloc(4)]);
    request.writeUInt32BE(accountRecordCrc(request.subarray(0, -4)), request.length - 4);
    service.handle(player, 6, request);
  };
  const pointsReceived = player => player.packets.findLast(([opcode]) => opcode === 62)?.[1].readUInt16BE(13);

  for (const rated of [false, true]) {
    let step;
    const match = createZombieDawnMatch({members: [owner, opponent], map, rated, send: profileContext.send,
      getLoadout: profile.matchLoadout, awardResearch: profile.awardResearch,
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {}, rateResult() { return [0, 0]; },
    });
    match.start();
    assert.equal(match.watch(spectator), true);
    for (let tick = 0; tick < 403; tick++) step();
    match.leave(opponent);
    assert.equal(pointsReceived(owner), rated ? 180 : 0);
    assert.equal(pointsReceived(spectator), 0);
    const lateSpectator = {packets: []};
    assert.equal(match.watch(lateSpectator), true);
    assert.equal(pointsReceived(lateSpectator), 0);
    assert.equal(readProfile(profile, opponent)[28], 0);
    if (!rated) assert.equal(readProfile(profile, owner)[28], 0);
    match.close();
  }

  const restarted = createZombieDawnMultiplayerProfile(profileContext);
  const earned = readProfile(restarted, owner);
  assert.equal(earned[28], 5);
  assert.equal(earned.readBigUInt64BE(20), 0x6e2000000000014fn);
  assert.equal(earned.readBigUInt64BE(44), 1n << 58n);
  assert.deepEqual(Array.from({length: 5}, (_, i) => [earned[29 + 3 * i], earned.readUInt16BE(30 + 3 * i)]),
    [[0, 30], [3, 30], [8, 30], [53, 30], [59, 30]]);

  const nextLoadout = Buffer.from(earned);
  nextLoadout[12] = 57; // An available upgrade can be equipped before it is mastered.
  nextLoadout[13] = 56; // This branch still requires mastering item 59.
  nextLoadout[28] = 0;
  nextLoadout.writeBigUInt64BE(0n, 29);
  writeProfile(restarted, owner, nextLoadout);
  assert.deepEqual(restarted.matchLoadout(owner).traits, [57, 255, 53]);
  assert.deepEqual(readProfile(restarted, owner).subarray(20), earned.subarray(20));

  const practiceMap = {...map, actors: [
    {type: 0, team: 0, flags: 0, x: 102, y: 102},
    {type: 0, team: 1, flags: 1 << 30, x: 246, y: 102},
  ]};
  let step;
  const practice = createZombieDawnMatch({members: [owner, opponent], map: practiceMap, rated: false,
    send: profileContext.send, getLoadout: restarted.matchLoadout,
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  practice.start();
  for (let tick = 0; tick < 401; tick++) step();
  practice.command(owner, 59, new packets.PacketBuilder().u16(401).u8(2).u16(2).u16(65535).finish());
  for (let tick = 401; tick < 1250; tick++) step();
  const stateOfTarget = () => owner.packets.findLast(([opcode, packet]) =>
    opcode === 61 && packet.readUInt16BE(2) === 2)[1];
  assert.equal(stateOfTarget()[4], 23);
  assert.equal(stateOfTarget().readUInt16BE(0), 451);
  step();
  assert.equal(stateOfTarget()[4], 4);
  assert.equal(stateOfTarget().readUInt16BE(0), 1251);
  practice.close();
});

test('Zombie Dawn Multiplayer shares signed maps, movement, portal points and results over TCP and WebSockets',
  {timeout: 20000, skip: !process.env.FUNORB_PUBLIC_DIR}, async t => {
    const assets = process.env.FUNORB_PUBLIC_DIR;
    const game = loadCatalogGames(path.join(assets, 'game-catalog.json')).get('zombiedawnmulti');
    const maps = loadZombieDawnMaps(path.join(assets, game.assetRoot));
    assert.deepEqual(maps.map(map => map.id), Array.from({length: 24}, (_, i) => i + 2));
    for (const map of maps) {
      assert.deepEqual(map.actors.filter(actor => actor.type === 4).map(portal => portal.team).sort(),
        Array.from({length: map.seats}, (_, seat) => seat));
    }
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-zombie-multiplayer-'));
    const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets, stateDirectory: directory,
      origins: [origin], rsaKey});
    t.after(async () => {
      await runtime.close();
      await fs.rm(directory, {recursive: true, force: true});
    });
    const native = runtime.createTcpListener(game.internalName);
    native.listen(0, '127.0.0.1');
    runtime.server.listen(0, '127.0.0.1');
    await Promise.all([once(native, 'listening'), once(runtime.server, 'listening')]);
    const url = `http://127.0.0.1:${runtime.server.address().port}`;
    const serverLengths = {...packets.SERVER_PACKET_LENGTHS, ...zombieServerMatchLengths};
    const clientLengths = {...packets.CLIENT_PACKET_LENGTHS, ...zombieClientMatchLengths};
    async function join(id, tcp = false) {
      const stream = tcp ? net.createConnection(native.address().port, '127.0.0.1')
        : createWebSocketStream(await open(url, game.internalName));
      t.after(() => stream.destroy());
      const player = await loginClient(stream, [14, 0], BigInt(id), serverLengths, clientLengths);
      player.send(9);
      await player.expect(14);
      await player.expect(10, packet => packet[0] === 23);
      return player;
    }

    const host = await join(1), guest = await join(2, true), spectator = await join(3);
    host.send(11, Buffer.of(4, 2, 132, 0));
    const room = await host.expect(10, packet => packet[0] === 4);
    assert.deepEqual(room.subarray(3, 7), Buffer.of(2, 4, 152, 0));
    const roomAction = opcode => Buffer.concat([Buffer.of(opcode), room.subarray(1, 3)]);
    guest.send(11, roomAction(8));
    await guest.expect(10, packet => packet[0] === 4);
    host.send(57);
    const start = await host.expect(57);
    assert.deepEqual(start.subarray(0, 9), Buffer.of(0, 2, 0, 0, 65, 0, 0, 66, 0));
    const guestStart = await guest.expect(57);
    assert.equal(guestStart[2], 1);
    assert.deepEqual(guestStart.subarray(3), start.subarray(3));
    assert.deepEqual(start.subarray(-23, -18), Buffer.of(0, 3, 8, 255, 255));
    assert.deepEqual(start.subarray(-13, -10), Buffer.of(58, 59, 53));
    assert.equal(start.readUIntBE(29, 3), 0x0c2000);
    const map = maps.find(candidate => candidate.id === start[9]);
    assert.equal(map.theme, 0);
    const actors = [];
    for (let offset = 52; start[offset]; offset += 8) {
      actors.push({type: start[offset], id: start[offset + 1], x: start.readUInt16BE(offset + 2),
        y: start.readUInt16BE(offset + 4), team: start.readUInt16BE(offset + 6) >>> 14});
    }
    assert.equal(actors.length, map.actors.filter(actor => actor.type === 1 || actor.type === 0 && actor.team < 2).length);
    const unit = actors.find(actor => actor.type === 1 && actor.team === 0 &&
      map.openTiles[Math.floor(actor.y / 24) * map.columns + Math.floor(actor.x / 24)]);
    assert.ok(unit);
    const move = (actor, x, y) => new packets.PacketBuilder().u16(0).u16(actor.id).u16(x).u16(y).finish();
    guest.send(58, move(unit, unit.x, unit.y));
    host.send(58, move(unit, unit.x, unit.y), [1, 4]);
    for (const player of [host, guest]) {
      const event = await player.expect(61);
      assert.equal(event.readUInt16BE(2), unit.id);
      assert.deepEqual([event.readUInt32BE(13), event.readUInt32BE(17)], [unit.x * 65536, unit.y * 65536]);
    }

    spectator.send(11, roomAction(10));
    const snapshot = await spectator.expect(58);
    assert.deepEqual(snapshot.subarray(0, 10), Buffer.concat([start.subarray(0, 2), Buffer.of(255), start.subarray(3, 10)]));
    const otherZombie = actors.find(actor => actor.type === 1 && actor.team === 0 && actor.id !== unit.id);
    host.send(59, new packets.PacketBuilder().u16(0).u8(1).u16(otherZombie.id).u16(65535).finish());
    for (const player of [host, guest, spectator]) {
      const cast = await player.expect(80);
      assert.deepEqual(cast.subarray(2), new packets.PacketBuilder().u8(0).u8(3).u8(255)
        .u16(otherZombie.id).u16(otherZombie.id).u16(65535).finish());
    }
    const portal = map.actors.find(actor => actor.type === 4 && actor.team === 0);
    host.send(58, move(unit, portal.x, portal.y));
    for (const player of [host, guest, spectator]) {
      const delivery = await player.expect(76, packet => packet.readUInt16BE(2) === unit.id);
      assert.equal(delivery[4], 0);
      await player.expect(77, packet => packet.readUInt16BE(3) >= 6);
    }
    guest.send(11, roomAction(9));
    await guest.expect(59);
    for (const player of [host, spectator]) {
      assert.deepEqual(await player.expect(64), Buffer.of(2));
      const final = await player.expect(62);
      assert.equal(final.length, 15);
      assert.equal(final[0], 0);
    }

    const rated = [];
    for (const id of [4, 5, 6, 7]) {
      const peer = await join(id, id % 2 === 0);
      peer.send(11, Buffer.of(0));
      await peer.expect(10, packet => packet[0] === 2);
      peer.send(11, Buffer.of(2, 2, 0, 2, 8)); // Four players, spectators allowed, White House.
      rated.push(peer);
    }
    let ratedRoom;
    for (const [seat, peer] of rated.entries()) {
      const entered = await peer.expect(10, packet => packet[0] === 4);
      ratedRoom ??= entered.subarray(1, 3);
      assert.deepEqual(entered.subarray(1, 3), ratedRoom);
      const opening = await peer.expect(57);
      assert.deepEqual(opening.subarray(0, 3), Buffer.of(1, 4, seat));
      const map = maps.find(candidate => candidate.id === opening[15]);
      assert.equal(map.theme, 3);
      assert.equal(map.seats, 4);
      assert.equal(opening[18], 1); // The results screen shows rating changes for a rated world.
    }
    for (const peer of rated.slice(1)) {
      peer.send(11, Buffer.concat([Buffer.of(9), ratedRoom]));
      await peer.expect(59);
    }
    const result = await rated[0].expect(62);
    assert.deepEqual(result.subarray(0, 7), Buffer.of(0, 0, 0, 5, 235, 5, 220));
    const state = openCatalogState(path.join(directory, 'zombiedawnmulti.json'));
    const standings = new Map(JSON.parse(state.storage.getItem('funorb.turn-game-ratings')));
    assert.deepEqual(standings.get(String(rated[0].playerId)), {rating: 1515, games: 1, wins: 1, draws: 0, losses: 0});
  });

test('Zombie Dawn Multiplayer scores an infection and keeps the final scoring window open', () => {
  const map = {id: 2, seats: 2, columns: 4, rows: 4, openTiles: new Uint8Array(16).fill(1), actors: [
    {type: 0, flags: 0, x: 54, y: 54, team: 0},
    {type: 0, flags: 1 << 30, x: 78, y: 78, team: 1},
    {type: 1, flags: 3, x: 54, y: 48},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    getTraits() { return [58, 59, 53]; },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  match.start();
  const haste = Buffer.of(0, 0, 0, 0, 1, 255, 255);
  match.command(members[1], 59, haste);
  match.command(members[0], 59, haste);
  match.command(members[0], 59, haste);
  assert.deepEqual(members[0].packets.filter(([opcode]) => opcode === 80),
    [[80, Buffer.of(0, 0, 0, 0, 255, 0, 1, 0, 1, 255, 255)]]);
  for (let tick = 0; tick < 400; tick++) step();
  assert.ok(members.every(member => !member.packets.some(([opcode]) => opcode === 74)));
  step();
  for (const member of members) {
    assert.deepEqual(member.packets.find(([opcode]) => opcode === 74)[1], Buffer.of(1, 145, 0, 1, 0, 3, 0, 51, 0, 48));
  }
  for (let tick = 401; tick < 435; tick++) step();
  assert.ok(members.every(member => !member.packets.some(([opcode]) => opcode === 73)));
  step();
  assert.ok(members.every(member => !member.packets.some(([opcode]) => opcode === 62 || opcode === 77)));
  step();
  for (const member of members) {
    const infection = member.packets.find(([opcode]) => opcode === 73)[1];
    assert.deepEqual(infection.subarray(0, 8), Buffer.of(1, 180, 0, 1, 0, 3, 0, 4));
    const score = member.packets.find(([opcode]) => opcode === 77)[1];
    assert.deepEqual(score, Buffer.of(1, 181, 2, 0, 2, 0, 0));
  }
  const spectator = {packets: []};
  assert.equal(match.watch(spectator), true);
  const snapshot = spectator.packets[0][1];
  assert.equal(snapshot.readUInt16BE(13), 9000);
  assert.equal(snapshot.readUInt16BE(17), 0);
  assert.equal(snapshot[69], 4);
  assert.equal(snapshot.readUInt16BE(74), 1); // The male civilian's converted zombie keeps its appearance.

  const secondHaste = Buffer.of(0, 0, 0, 0, 4, 255, 255);
  for (let tick = 437; tick < 562; tick++) step();
  match.command(members[0], 59, secondHaste);
  assert.equal(members[0].packets.filter(([opcode]) => opcode === 80).length, 1);
  step();
  match.command(members[0], 59, secondHaste);
  assert.equal(members[0].packets.filter(([opcode]) => opcode === 80).length, 2);

  const moveInPlace = new packets.PacketBuilder().u16(0).u16(1).u16(48).u16(48).finish();
  for (let tick = 563; tick < 1300; tick++) step();
  match.command(members[0], 58, moveInPlace);
  assert.equal(members[0].packets.at(-1)[1].readUInt32BE(21), 114688);
  step();
  match.command(members[0], 58, moveInPlace);
  assert.equal(members[0].packets.at(-1)[1].readUInt32BE(21), 57344);

  for (let tick = 1301; tick < 4512; tick++) step();
  const finalPhase = members[0].packets.find(([opcode, packet]) => opcode === 78 && packet[2] === 2)[1];
  assert.deepEqual(finalPhase, Buffer.of(0x11, 0xa0, 2, 0x1d, 0x58));
  for (let tick = 4512; tick < 7511; tick++) step();
  assert.ok(members.every(member => !member.packets.some(([opcode]) => opcode === 62)));
  step();
  for (const member of [...members, spectator]) {
    const result = member.packets.find(([opcode]) => opcode === 62)[1];
    assert.deepEqual(result.subarray(0, 3), Buffer.of(0, 0, 2));
  }
  match.command(members[0], 61, Buffer.alloc(0));
  match.command(members[1], 61, Buffer.alloc(0));
  assert.equal(members[0].packets.at(-1)[0], 57);
  assert.equal(members[0].packets.at(-1)[1].readUInt16BE(10), 0);
  match.close();
});

test('Zombie Dawn Multiplayer awards portal points to the owner and removes those actors from snapshots', () => {
  const map = {id: 2, seats: 2, columns: 12, rows: 14, openTiles: new Uint8Array(168).fill(1), actors: [
    {type: 4, team: 0, x: 50, y: 48}, {type: 4, team: 1, x: 218, y: 48},
    {type: 0, flags: 0, team: 0, x: 114, y: 54}, {type: 0, flags: 0, team: 0, x: 164, y: 54},
    {type: 0, flags: 1 << 30, team: 1, x: 285, y: 54},
    {type: 1, flags: 3, x: 218, y: 78}, {type: 1, flags: 3, x: 130, y: 264},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    getTraits(_player, seat) { return seat === 0 ? [58, 59, 53] : [255, 255, 255]; },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  match.start();
  const earlySpectator = {packets: []};
  assert.equal(match.watch(earlySpectator), true);
  const portalEvents = player => player.packets.filter(([opcode]) => opcode === 76).map(([, packet]) => packet);
  for (let tick = 0; tick < 400; tick++) step();
  assert.deepEqual(portalEvents(members[0]), []);
  step();
  step();
  const openingEvents = [Buffer.of(1, 145, 0, 4, 1), Buffer.of(1, 145, 0, 1, 0)];
  for (const player of [...members, earlySpectator]) {
    assert.deepEqual(portalEvents(player), openingEvents);
    assert.deepEqual(player.packets.find(([opcode]) => opcode === 77)[1], Buffer.of(1, 146, 2, 0, 6, 0, 10));
  }

  const move = id => new packets.PacketBuilder().u16(402).u16(id).u16(159).u16(48).finish();
  const before = members[0].packets.length;
  match.command(members[0], 58, move(1)); // A zombie removed through a portal can no longer be ordered.
  assert.equal(members[0].packets.length, before);
  match.command(members[0], 58, move(2)); // Move inside the radius from exactly 60 pixels out.
  for (let tick = 402; tick < 406; tick++) step();
  for (const player of [...members, earlySpectator]) {
    assert.deepEqual(portalEvents(player), [...openingEvents, Buffer.of(1, 149, 0, 2, 1)]);
    assert.deepEqual(player.packets.findLast(([opcode]) => opcode === 77)[1], Buffer.of(1, 150, 2, 0, 6, 0, 14));
  }

  const lateSpectator = {packets: []};
  assert.equal(match.watch(lateSpectator), true);
  const [[opcode, snapshot]] = lateSpectator.packets;
  assert.equal(opcode, 58);
  assert.equal(snapshot.readUInt16BE(13), 9250);
  assert.equal(snapshot.readUInt16BE(17), 1);
  assert.equal(snapshot.readUInt16BE(27), 6);
  assert.equal(snapshot.readUInt16BE(43), 14);
  assert.equal(snapshot[53], 3);
  assert.equal(snapshot[61], 5);
  assert.equal(snapshot[68], 0);
  assert.deepEqual(portalEvents(lateSpectator), []);
  match.close();
});

test('Zombie Dawn Multiplayer applies researched starting armies, movement and portal traits', () => {
  const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 306, y: 366}, {type: 0, team: 1, flags: 1 << 30, x: 522, y: 270},
    {type: 1, flags: 3, x: 658, y: 624},
    {type: 4, team: 0, x: 658, y: 624}, {type: 4, team: 1, x: 786, y: 666},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  const storage = new Map();
  for (const [seat, traits] of [[0, [52, 50, 60]], [1, [47, 49, 51]]]) {
    const preferences = Buffer.alloc(75);
    preferences.set([5, 0, 0, 255, 15, 32, 17, 255, 255, 255, 255, 255, ...traits]);
    storage.set('funorb.account.zombiedawnmulti.' + members[seat].accountName.toLowerCase(), JSON.stringify({
      preferences: [...preferences],
      zombieResearch: Array(63).fill(10000),
    }));
  }
  const profile = createZombieDawnMultiplayerProfile({storage: {getItem: key => storage.get(key) ?? null}});
  let step, tick = 0;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: profile.matchLoadout,
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const advance = until => { while (tick < until) { step(); tick++; } };
  const cast = (seat, slot, x, y = 65535) => match.command(members[seat], 59,
    new packets.PacketBuilder().u16(tick).u8(slot).u16(x).u16(y).finish());
  const move = x => match.command(members[1], 58,
    new packets.PacketBuilder().u16(tick).u16(5).u16(x).u16(264).finish());
  const watch = () => {
    const spectator = {packets: []};
    assert.equal(match.watch(spectator), true);
    return spectator;
  };
  const motion = player => player.packets.findLast(([op, wire]) => op === 61 &&
    wire.readUInt16BE(2) === 5)?.[1];
  const assertSpeed = speed => {
    assert.equal(motion(members[0]).readUInt16BE(), tick);
    assert.equal(motion(members[0]).readUInt32BE(21), speed);
  };
  match.start();
  const [[op, opening]] = watch().packets;
  assert.equal(op, 58);
  assert.equal(opening.readUIntBE(29, 3), 0x101400);
  assert.equal(opening.readUIntBE(45, 3), 0x000a80);
  const actors = [];
  for (let offset = 52; opening[offset]; offset += 8) {
    actors.push([opening[offset], opening[offset + 1], opening.readUInt16BE(offset + 2),
      opening.readUInt16BE(offset + 4)]);
  }
  assert.deepEqual(actors, [
    [1, 1, 300, 360], [1, 2, 302, 368], [1, 3, 304, 362], [1, 4, 306, 370],
    [1, 5, 516, 264], [2, 6, 658, 624],
  ]);
  advance(402);
  assert.deepEqual(members[0].packets.find(([opcode]) => opcode === 76)[1], Buffer.of(1, 145, 0, 6, 0));
  assert.equal(watch().packets[0][1].readUInt16BE(27), 15);
  cast(1, 0, 5);
  advance(451);
  move(530);
  assertSpeed(114688);
  advance(452);
  assertSpeed(114688); // Haste changes the active leg to its original fixed speed.
  move(480);
  assertSpeed(229376);
  cast(0, 1, 490, 264);
  advance(501);
  move(516);
  assertSpeed(229376);
  advance(502);
  assertSpeed(28672);
  move(650);
  assertSpeed(57344);
  assert.equal(motion(watch()).readUInt32BE(21), 57344);
  cast(0, 2, 5);
  advance(551);
  move(685);
  assertSpeed(57344);
  advance(552);
  assertSpeed(114688);
  match.close();
});

test('Zombie Dawn Multiplayer replays idle wandering and limits Focused to initial or hasted movement', () => {
  const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 366, y: 366}, {type: 0, team: 1, flags: 1 << 30, x: 606, y: 366},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  const preferences = Buffer.alloc(75);
  preferences.set([5, 0, 0, 255, 3, 255, 8, 255, 255, 255, 255, 255, 55, 255, 255]);
  const account = JSON.stringify({preferences: [...preferences], zombieResearch: {3: 61, 55: 151}});
  const profile = createZombieDawnMultiplayerProfile({
    storage: {getItem: key => key === 'funorb.account.zombiedawnmulti.b' ? account : null},
  });
  let step, tick = 0;
  const match = createLiveZombieDawnMatch({members, map, rated: false,
    getLoadout: profile.matchLoadout,
    random: limit => limit === 120 ? 2 : 36,
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const advance = until => { while (tick < until) { step(); tick++; } };
  const moves = (player, id) => player.packets.filter(([opcode, packet]) =>
    opcode === 61 && packet.readUInt16BE(2) === id).map(([, packet]) => packet);
  const assertMotion = (packet, time, pose, x, y, speed) => {
    assert.deepEqual([packet.readUInt16BE(), packet[4], packet.readUInt32BE(5),
      packet.readUInt32BE(9), packet.readUInt32BE(21)], [time, pose, x, y, speed]);
  };
  match.start();
  advance(400);
  assert.deepEqual(moves(members[0], 1), []);
  advance(401);
  assertMotion(moves(members[0], 1)[0], 401, 6, 372, 372, 28672);
  assertMotion(moves(members[0], 2)[0], 401, 6, 612, 372, 28672);
  advance(416);
  const spectator = {packets: []};
  assert.equal(match.watch(spectator), true);
  const snapshot = moves(spectator, 2)[0];
  assertMotion(snapshot, 416, 6, 612, 372, 28672);
  assert.ok(snapshot.readUInt32BE(13) > 600 * 65536 && snapshot.readUInt32BE(13) < 612 * 65536);

  advance(536);
  assertMotion(moves(spectator, 1).at(-1), 536, 6, 384, 384, 28672);
  assertMotion(moves(spectator, 2).at(-1), 440, 4, 612, 372, 0);
  match.command(members[1], 59, new packets.PacketBuilder().u16(tick).u8(0).u16(2).u16(65535).finish());
  advance(587);
  assertMotion(moves(spectator, 2).at(-1), 587, 6, 624, 384, 57344);

  match.command(members[1], 58, new packets.PacketBuilder().u16(tick).u16(2).u16(640).u16(390).finish());
  assert.equal(moves(spectator, 2).at(-1)[4], 5);
  assert.equal(moves(spectator, 2).at(-1).readUInt32BE(21), 114688);
  match.close();
});

test('Zombie Dawn Multiplayer enforces Sceptic and replays its resistance flash for spectators', () => {
  const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 306, y: 366}, {type: 0, team: 1, flags: 1 << 30, x: 426, y: 366},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step, tick = 0;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: (_, seat) => seat === 0
      ? {powers: [0, 17, 13, 255, 255], traits: [45, 255, 255]}
      : {powers: [8, 15, 13, 255, 255], modifiers: [34, 32, 36, 255, 255], traits: [255, 255, 255]},
    random(limit) {
      assert.notEqual(limit, 100, 'Sceptic should not need a resistance roll');
      return Math.trunc(limit / 2);
    },
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const advance = until => { while (tick < until) { step(); tick++; } };
  const cast = (seat, slot, x, y = 65535) => match.command(members[seat], 59,
    new packets.PacketBuilder().u16(tick).u8(slot).u16(x).u16(y).finish());
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const watch = () => {
    const spectator = {packets: []};
    assert.equal(match.watch(spectator), true);
    return spectator;
  };
  match.start();
  advance(401);
  cast(0, 0, 1);
  cast(0, 2, 300, 360);
  assert.deepEqual(frames(members[0], 80), []);
  cast(0, 1, 2);
  cast(1, 0, 1);
  cast(1, 1, 300, 360);
  cast(1, 2, 300, 360);
  assert.deepEqual(frames(members[0], 80).map(packet => packet[3]), [17, 8, 15, 13]);
  advance(450);
  assert.deepEqual(frames(members[0], 82), []);
  advance(451);
  const flash = Buffer.of(1, 195, 0, 1);
  for (const player of members) assert.deepEqual(frames(player, 82), [flash, flash, flash]);
  const spectator = watch();
  assert.equal(frames(spectator, 58)[0].readUIntBE(29, 3), 0x20);
  assert.deepEqual(frames(spectator, 82), [flash]);
  advance(701);
  assert.deepEqual(frames(watch(), 82), []);
  match.command(members[0], 58, new packets.PacketBuilder().u16(tick).u16(1).u16(240).u16(360).finish());
  assert.equal(frames(members[0], 61).at(-1).readUInt32BE(21), 57344);
  match.close();
});

test('Zombie Dawn Multiplayer rolls Resilient separately for targeted powers, Shackles and a shockwave', () => {
  const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 306, y: 366}, {type: 0, team: 1, flags: 1 << 30, x: 426, y: 366},
    {type: 0, team: 1, flags: 1 << 30, x: 486, y: 366},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  const rolls = [39, 40, 10, 90, 90, 10];
  let step, tick = 0;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: (_, seat) => ({powers: [8, 0, 15, 13, 17], modifiers: [255, 32, 32, 255, 255],
      traits: [seat ? 46 : 255, 255, 255]}),
    random(limit) {
      if (limit !== 100) return Math.trunc(limit / 2);
      assert.ok(rolls.length, 'unexpected resistance roll');
      return rolls.shift();
    },
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const advance = until => { while (tick < until) { step(); tick++; } };
  const cast = (slot, x, y = 65535) => match.command(members[0], 59,
    new packets.PacketBuilder().u16(tick).u8(slot).u16(x).u16(y).finish());
  const motion = () => members[0].packets.findLast(([op, wire]) => op === 61 &&
    wire.readUInt16BE(2) === 3)?.[1];
  const flashes = player => player.packets.filter(([op]) => op === 82).map(([, packet]) =>
    [packet.readUInt16BE(), packet.readUInt16BE(2)]);
  match.start();
  advance(401);
  cast(0, 2);
  cast(1, 3);
  advance(402);
  cast(2, 455, 360);
  advance(403);
  cast(3, 455, 360);
  advance(404);
  cast(4, 3);
  advance(450);
  match.command(members[1], 58, new packets.PacketBuilder().u16(tick).u16(3).u16(530).u16(360).finish());
  advance(451);
  assert.equal(motion().readUInt32BE(21), 114688);
  advance(452);
  assert.equal(motion().readUInt32BE(21), 28672);
  advance(454);
  assert.equal(motion().readUInt32BE(21), 57344);
  advance(484);
  assert.deepEqual(rolls, []);
  for (const player of members) {
    assert.deepEqual(flashes(player), [[451, 2], [452, 2], [453, 3]]);
    const stunned = player.packets.filter(([op, packet]) => op === 61 && packet[4] === 23);
    assert.ok(stunned.some(([, packet]) => packet.readUInt16BE(2) === 2));
    assert.ok(!stunned.some(([, packet]) => packet.readUInt16BE(2) === 3));
  }
  match.close();
});

test('Zombie Dawn Multiplayer synchronizes human flight, wall visibility and an escape through a portal', () => {
  const columns = 36, rows = 30;
  for (const walled of [false, true]) {
    const openTiles = new Uint8Array(columns * rows).fill(1);
    if (walled) for (let row = 0; row < rows; row++) openTiles[row * columns + 14] = 0;
    const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
      {type: 0, team: 0, flags: 0, x: 306, y: 366}, {type: 0, team: 1, flags: 1 << 30, x: 798, y: 702},
      {type: 1, flags: 3, x: 450, y: 360}, {type: 1, flags: 2, x: 450, y: 520}, {type: 4, team: 1, x: 632, y: 360},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    const spectator = {packets: []};
    let step;
    const match = createZombieDawnMatch({members, map, rated: false,
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    match.start();
    for (let tick = 0; tick < 411; tick++) step();
    assert.equal(match.watch(spectator), true);
    const unitState = (player, id) => player.packets.find(([opcode, packet]) => opcode === 61 && packet.readUInt16BE(2) === id)?.[1];
    if (!walled) {
      const civilian = unitState(members[0], 3), armed = unitState(members[0], 4);
      assert.equal(civilian[4], 1);
      assert.deepEqual([civilian.readUInt32BE(5), civilian.readUInt32BE(9)], [609, 371]);
      assert.equal(civilian.readUInt32BE(21), 200704);
      assert.equal(armed[4], 1);
      assert.equal(armed.readUInt32BE(21), 143360);
      assert.deepEqual(unitState(members[1], 3), civilian);
      const lateMovement = unitState(spectator, 3);
      assert.equal(lateMovement.readUInt16BE(0), 411);
      assert.equal(lateMovement[4], 1);
      assert.ok(lateMovement.readUInt32BE(13) > civilian.readUInt32BE(13));
      assert.equal(lateMovement.readUInt32BE(5), civilian.readUInt32BE(5));
    }
    for (let tick = 411; tick < 450; tick++) step();
    for (const player of [...members, spectator]) {
      const portal = player.packets.find(([opcode]) => opcode === 76)?.[1];
      if (walled) {
        assert.equal(unitState(player, 3), undefined);
        assert.equal(unitState(player, 4), undefined);
        assert.equal(portal, undefined);
      } else {
        assert.deepEqual(portal, Buffer.of(1, 190, 0, 3, 1));
        const score = player.packets.find(([opcode]) => opcode === 77)[1];
        assert.deepEqual(score, Buffer.of(1, 191, 2, 0, 0, 0, 10));
      }
    }
    match.close();
  }
});

test('Zombie Dawn Multiplayer creates Meltdown puddles and synchronizes late spectators', () => {
  const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 306, y: 366}, {type: 0, team: 1, flags: 1 << 30, x: 798, y: 702},
    {type: 1, flags: 2, x: 383, y: 360},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  const watching = {packets: []};
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: () => ({powers: [1, 255, 255, 255, 255], traits: [255, 255, 255]}),
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const watch = () => {
    const viewer = {packets: []};
    assert.equal(match.watch(viewer), true);
    return viewer;
  };
  match.start();
  match.watch(watching);
  for (let tick = 0; tick < 351; tick++) step();
  match.command(members[0], 59, Buffer.of(1, 95, 0, 0, 2, 255, 255)); // Opposing zombie.
  match.command(members[0], 59, Buffer.of(1, 95, 0, 0, 1, 255, 255));
  assert.deepEqual(frames(members[0], 80), [Buffer.of(1, 95, 0, 1, 255, 0, 1, 0, 1, 255, 255)]);
  for (let tick = 351; tick < 401; tick++) step();
  const melting = frames(members[0], 61).find(packet => packet[4] === 17);
  assert.equal(melting.readUInt16BE(), 402);
  assert.equal(melting.readUInt16BE(2), 1);
  match.command(members[0], 58, new packets.PacketBuilder().u16(401).u16(1).u16(500).u16(500).finish());
  assert.deepEqual(frames(members[0], 61), [melting]);
  for (let tick = 401; tick < 445; tick++) step();
  const during = watch();
  const duringOpening = frames(during, 58)[0];
  assert.equal(duringOpening.readUInt16BE(10), 401);
  assert.deepEqual([...duringOpening.subarray(52).filter((_, index) => index % 8 === 0)], [1, 1, 2, 0]);
  assert.deepEqual(frames(during, 61)[0], melting);
  assert.equal(frames(during, 70)[0].readUInt16BE(), 445);
  for (const player of [...members, watching]) {
    const speeds = frames(player, 61).filter(packet => packet.readUInt16BE(2) === 3 && packet[4] === 1)
      .map(packet => [packet.readUInt16BE(), packet.readUInt32BE(21)]);
    assert.deepEqual(speeds, [[404, 143360], [440, 143360], [441, 17920]]);
  }
  step();
  const after = watch();
  const afterOpening = frames(after, 58)[0];
  assert.equal(afterOpening.readUInt16BE(10), 446);
  assert.deepEqual([...afterOpening.subarray(52).filter((_, index) => index % 8 === 0)], [1, 2, 4, 0]);
  assert.deepEqual(afterOpening.subarray(68, 76), Buffer.of(4, 0, 1, 44, 1, 104, 0, 0));
  assert.equal(frames(after, 61)[0].readUInt32BE(21), 17920);
  for (let tick = 446; tick < 1800; tick++) step();
  const later = frames(watch(), 58)[0];
  assert.deepEqual(later.subarray(68, 76), afterOpening.subarray(68, 76));
  assert.ok(members.every(member => !member.packets.some(([opcode]) => opcode === 76 || opcode === 77)));
  match.close();
});

test('Zombie Dawn Multiplayer casts Curse through walls inside friendly influence', () => {
  const columns = 36, rows = 30;
  const openTiles = new Uint8Array(columns * rows).fill(1);
  for (let row = 0; row < rows; row++) openTiles[row * columns + 14] = 0;
  const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
    {type: 0, team: 0, flags: 0, x: 306, y: 366}, {type: 0, team: 1, flags: 1 << 30, x: 798, y: 652},
    {type: 1, flags: 2, x: 383, y: 360}, {type: 1, flags: 3, x: 485, y: 580},
    {type: 4, team: 1, x: 670, y: 600},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  const spectator = {packets: []};
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: () => ({powers: [7, 255, 255, 255, 255], traits: [255, 255, 255]}),
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const cast = target => match.command(members[0], 59, new packets.PacketBuilder().u16(401).u8(0).u16(target).u16(65535).finish());
  match.start();
  for (let tick = 0; tick < 401; tick++) step();
  cast(1); // Friendly zombie.
  cast(2); // Opposing zombie.
  cast(4); // Inside an opponent's portal influence.
  assert.deepEqual(frames(members[0], 80), []);
  cast(3);
  assert.equal(match.watch(spectator), true);
  for (const player of [...members, spectator])
    assert.deepEqual(frames(player, 80), [Buffer.of(1, 145, 0, 7, 255, 0, 3, 0, 3, 255, 255)]);
  for (let tick = 401; tick < 450; tick++) step();
  assert.deepEqual(frames(members[0], 73), []);
  step();
  step();
  for (const player of [...members, spectator]) {
    assert.deepEqual(frames(player, 73), [Buffer.of(1, 195, 255, 255, 0, 3, 0, 5, 1, 127, 0, 0, 1, 104, 0, 0, 0)]);
    assert.deepEqual(frames(player, 77), [Buffer.of(1, 196, 2, 0, 1, 0, 0)]);
  }
  const late = {packets: []};
  assert.equal(match.watch(late), true);
  const records = frames(late, 58)[0].subarray(52);
  assert.deepEqual([0, 8, 16, 24].map(offset => [...records.subarray(offset, offset + 2)]), [[1, 1], [1, 2], [1, 5], [2, 4]]);
  match.close();
});

test('Zombie Dawn Multiplayer applies researched Hostile modifiers and transfers control after Curse', () => {
  const [opponent, caster] = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  const preferences = Buffer.alloc(75);
  preferences.set([5, 0, 7, 37, 1, 37, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
  const zombieResearch = [];
  for (const [id, points] of [[2, 137], [16, 547], [33, 569], [56, 149], [57, 167], [58, 29], [59, 67]])
    zombieResearch[id] = points;
  const profile = createZombieDawnMultiplayerProfile({
    storage: {getItem: key => key.endsWith('.b') ? JSON.stringify({preferences: [...preferences], zombieResearch}) : null},
  });
  const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 236, y: 246},
    {type: 0, team: 1, flags: 1 << 30, x: 396, y: 246},
    {type: 0, team: 0, flags: 0, x: 526, y: 246},
    {type: 0, team: 0, flags: 0, x: 466, y: 556},
    {type: 4, team: 0, x: 550, y: 605},
  ]};
  let step;
  const match = createZombieDawnMatch({members: [opponent, caster], map, rated: false,
    getLoadout: profile.matchLoadout,
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const cast = (slot, target) => match.command(caster, 59, new packets.PacketBuilder().u16(401).u8(slot).u16(target).u16(65535).finish());
  const watch = () => {
    const viewer = {packets: []};
    assert.equal(match.watch(viewer), true);
    return viewer;
  };
  match.start();
  assert.deepEqual(frames(caster, 57)[0].subarray(-23, -13),
    Buffer.of(7, 1, 255, 255, 255, 37, 37, 255, 255, 255));
  for (let tick = 0; tick < 401; tick++) step();
  cast(0, 2); // Curse can only turn another team's zombie.
  cast(0, 4); // Both effects require influence on enemy targets.
  cast(1, 4);
  assert.deepEqual(frames(caster, 80), []);
  cast(0, 1);
  cast(1, 3);
  assert.deepEqual(frames(caster, 80), [
    Buffer.of(1, 145, 1, 7, 37, 0, 1, 0, 1, 255, 255),
    Buffer.of(1, 145, 1, 1, 37, 0, 3, 0, 3, 255, 255),
  ]);
  for (let tick = 401; tick < 451; tick++) step();
  assert.deepEqual(frames(caster, 61).map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2), packet[4]]),
    [[452, 1, 31], [452, 3, 17]]);
  const during = watch();
  const opening = frames(during, 58)[0];
  assert.equal(opening.readUInt16BE(10), 400);
  assert.equal(opening.readUInt16BE(58), 0);
  assert.deepEqual(frames(during, 80), [frames(caster, 80)[0]]);
  assert.deepEqual(frames(during, 61), frames(caster, 61));

  for (let tick = 451; tick < 529; tick++) step();
  const after = watch();
  const afterOpening = frames(after, 58)[0];
  assert.equal(afterOpening.readUInt16BE(10), 529);
  assert.equal(afterOpening.readUInt16BE(58), 1 << 14);
  assert.deepEqual([...afterOpening.subarray(52).filter((_, index) => index % 8 === 0)], [1, 1, 1, 4, 0]);
  assert.deepEqual(frames(after, 80), []);
  assert.deepEqual(frames(after, 61), []);
  assert.deepEqual(frames(caster, 73), []);
  assert.deepEqual(frames(caster, 77), []);
  const move = new packets.PacketBuilder().u16(529).u16(1).u16(200).u16(200).finish();
  match.command(opponent, 58, move);
  assert.equal(frames(caster, 61).at(-1)[4], 4);
  match.command(caster, 58, move);
  assert.equal(frames(caster, 61).at(-1)[4], 5);
  match.close();
});

test('Zombie Dawn Multiplayer snapshots Haze and Quake and clears a unit stun with Counter', () => {
  const map = {id: 2, seats: 2, columns: 20, rows: 20, openTiles: new Uint8Array(400).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 126, y: 126},
    {type: 0, team: 1, flags: 1 << 30, x: 306, y: 126},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout(_player, seat) {
      return seat === 0 ? {powers: [11, 12, 17, 255, 255], traits: [57, 58, 255]}
        : {powers: [8, 255, 255, 255, 255], traits: [255, 255, 255]};
    },
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const cast = (seat, tick, slot, x = 65535, y = 65535) =>
    match.command(members[seat], 59, new packets.PacketBuilder().u16(tick).u8(slot).u16(x).u16(y).finish());
  const observe = () => {
    const viewer = {packets: []};
    assert.equal(match.watch(viewer), true);
    return viewer;
  };
  const weather = snapshot => [32, 34, 48, 50].map(offset => snapshot.readUInt16BE(offset));
  match.start();
  cast(0, 0, 0);
  for (let tick = 0; tick < 401; tick++) step();
  cast(0, 401, 0, 1); // Haze has no unit target.
  cast(0, 401, 1, 200, 200); // Quake has no ground target.
  assert.deepEqual(frames(members[0], 80), []);
  cast(0, 401, 0);
  cast(0, 401, 1);
  cast(1, 401, 0, 1);
  assert.deepEqual(frames(members[0], 80), [
    Buffer.of(1, 145, 0, 11, 255, 255, 255, 255, 255, 255, 255),
    Buffer.of(1, 145, 0, 12, 255, 255, 255, 255, 255, 255, 255),
    Buffer.of(1, 145, 1, 8, 255, 0, 1, 0, 1, 255, 255),
  ]);
  for (let tick = 401; tick < 420; tick++) step();
  cast(0, 420, 2, 1);
  assert.deepEqual(frames(members[0], 80).at(-1), Buffer.of(1, 164, 0, 17, 255, 0, 1, 0, 1, 255, 255));
  const before = observe();
  assert.deepEqual(weather(frames(before, 58)[0]), [0, 0, 0, 0]);
  assert.deepEqual(frames(before, 80), frames(members[0], 80));
  for (let tick = 420; tick < 470; tick++) step();
  const during = observe();
  assert.deepEqual(weather(frames(during, 58)[0]), [1231, 1856, 0, 0]);
  assert.equal(frames(during, 61)[0][4], 23);
  step();
  assert.deepEqual(frames(during, 61).map(packet => [packet.readUInt16BE(), packet[4]]), [[470, 23], [471, 4]]);
  for (let tick = 471; tick < 1701; tick++) step();
  assert.deepEqual(weather(frames(observe(), 58)[0]), [0, 625, 0, 0]);
  for (let tick = 1701; tick < 2326; tick++) step();
  assert.deepEqual(weather(frames(observe(), 58)[0]), [0, 0, 0, 0]);
  match.close();
});

test('Zombie Dawn Multiplayer counters the oldest covering puddle and replays its removal for spectators', () => {
  const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 306, y: 366}, {type: 0, team: 1, flags: 1 << 30, x: 426, y: 366},
    {type: 0, team: 0, flags: 0, x: 186, y: 366},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: () => ({powers: [1, 17, 255, 255, 255], traits: [255, 255, 255]}),
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const cast = (seat, tick, slot, x, y = 65535) =>
    match.command(members[seat], 59, new packets.PacketBuilder().u16(tick).u8(slot).u16(x).u16(y).finish());
  const observe = () => {
    const viewer = {packets: []};
    assert.equal(match.watch(viewer), true);
    return viewer;
  };
  match.start();
  for (let tick = 0; tick < 401; tick++) step();
  cast(0, 401, 0, 1);
  cast(1, 401, 0, 2);
  for (let tick = 401; tick < 431; tick++) step();
  cast(0, 431, 1, 865, 720); // Outside the map.
  cast(0, 431, 1, 750, 360); // Outside friendly influence.
  assert.equal(frames(members[0], 80).length, 2);
  cast(0, 431, 1, 364, 337);
  const groundCounter = Buffer.of(1, 175, 0, 17, 255, 1, 108, 1, 108, 1, 81);
  assert.deepEqual(frames(members[0], 80).at(-1), groundCounter);
  for (let tick = 431; tick < 481; tick++) step();
  const midMeltdown = observe();
  assert.equal(frames(midMeltdown, 58)[0].readUInt16BE(10), 430);
  assert.deepEqual(frames(midMeltdown, 80), [groundCounter]);
  assert.deepEqual(frames(midMeltdown, 61).map(packet => packet[4]), [17, 17]);
  for (let tick = 481; tick < 496; tick++) step();
  const after = observe();
  const snapshot = frames(after, 58)[0];
  assert.equal(snapshot.readUInt16BE(10), 496);
  assert.deepEqual([...snapshot.subarray(52).filter((_, index) => index % 8 === 0)], [1, 4, 0]);
  assert.deepEqual(snapshot.subarray(60, 68), Buffer.of(4, 0, 1, 164, 1, 104, 64, 0));
  assert.deepEqual(frames(after, 80), []);
  match.close();
});

test('Zombie Dawn Multiplayer opens walls with Breach and restores them at expiry', () => {
  const columns = 24, rows = 20;
  const openTiles = new Uint8Array(columns * rows).fill(1);
  const immutableTiles = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row++) openTiles[row * columns + 5] = 0;
  immutableTiles[4 * columns + 5] = 1;
  const map = {id: 2, seats: 2, columns, rows, openTiles, immutableTiles, actors: [
    {type: 0, team: 0, flags: 0, x: 102, y: 138},
    {type: 0, team: 1, flags: 1 << 30, x: 462, y: 426},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: () => ({powers: [10, 255, 255, 255, 255], traits: [255, 255, 255]}),
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const observe = () => {
    const viewer = {packets: []};
    assert.equal(match.watch(viewer), true);
    return viewer;
  };
  const move = (tick, x, y) => match.command(members[0], 58,
    new packets.PacketBuilder().u16(tick).u16(1).u16(x).u16(y).finish());
  match.start();
  for (let tick = 0; tick < 401; tick++) step();
  match.command(members[0], 59, new packets.PacketBuilder().u16(401).u8(0).u16(132).u16(131).finish());
  for (let tick = 401; tick < 500; tick++) step();
  move(500, 132, 132);
  assert.deepEqual(frames(members[0], 61), []);
  const warming = observe();
  assert.equal(frames(warming, 58)[0].readUInt16BE(10), 400);
  assert.deepEqual(frames(warming, 80), [Buffer.of(1, 145, 0, 10, 255, 0, 132, 0, 132, 0, 131)]);

  step();
  const active = frames(observe(), 58)[0];
  assert.deepEqual(active.subarray(68, 76), Buffer.of(5, 0, 0, 132, 0, 131, 3, 182));
  move(501, 132, 108); // Protected tile inside the zone.
  assert.deepEqual(frames(members[0], 61), []);
  assert.equal(openTiles[5 * columns + 5], 0); // Other rooms still use the base level.
  move(501, 132, 132);
  assert.equal(frames(members[0], 61).at(-1)[4], 5);
  for (let tick = 501; tick < 1436; tick++) step();
  const expiring = observe();
  const expiringOpening = frames(expiring, 58)[0];
  assert.equal(expiringOpening.readUInt16BE(54), 132);
  assert.equal(expiringOpening.readUInt16BE(10), 1400);
  assert.equal(expiringOpening.readUInt16BE(74), 51);
  assert.equal(frames(expiring, 70)[0].readUInt16BE(), 1436);
  for (let tick = 1436; tick < 1451; tick++) step();
  assert.equal(frames(observe(), 58)[0][68], 0);
  const motionCount = frames(members[0], 61).length;
  move(1451, 180, 132); // The zombie is inside the restored wall.
  assert.equal(frames(members[0], 61).length, motionCount);
  match.close();
});

test('Zombie Dawn Multiplayer stuns with Miasma and reopens its terrain after Counter', () => {
  const map = {id: 2, seats: 2, columns: 24, rows: 20, openTiles: new Uint8Array(480).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 156, y: 198},
    {type: 0, team: 1, flags: 1 << 30, x: 366, y: 198},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: () => ({powers: [9, 17, 255, 255, 255], traits: [255, 255, 255]}),
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const cast = (tick, slot) => match.command(members[0], 59,
    new packets.PacketBuilder().u16(tick).u8(slot).u16(360).u16(192).finish());
  const move = tick => match.command(members[1], 58,
    new packets.PacketBuilder().u16(tick).u16(2).u16(456).u16(192).finish());
  const snapshot = () => {
    const viewer = {packets: []};
    assert.equal(match.watch(viewer), true);
    return frames(viewer, 58)[0];
  };
  match.start();
  for (let tick = 0; tick < 401; tick++) step();
  cast(401, 0);
  for (let tick = 401; tick < 451; tick++) step();
  assert.deepEqual(frames(members[0], 61).map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2), packet[4]]),
    [[451, 2, 23]]);
  for (let tick = 451; tick < 651; tick++) step();
  assert.equal(frames(members[1], 61).at(-1)[4], 4);
  assert.deepEqual(snapshot().subarray(68, 76), Buffer.of(5, 1, 1, 104, 0, 192, 3, 32));
  move(651);
  assert.equal(frames(members[1], 61).length, 2);

  cast(651, 1);
  for (let tick = 651; tick < 750; tick++) step();
  assert.equal(snapshot()[68], 5);
  move(750);
  assert.equal(frames(members[1], 61).length, 2);
  step();
  assert.equal(snapshot()[68], 0);
  move(751);
  assert.equal(frames(members[1], 61).at(-1)[4], 5);
  match.close();
});

test('Zombie Dawn Multiplayer advances the Fireball shockwave and respects wall cover', () => {
  const columns = 36, rows = 30;
  const openTiles = new Uint8Array(columns * rows).fill(1);
  for (let row = 0; row < rows; row++) openTiles[row * columns + 17] = 0;
  const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
    {type: 0, team: 0, flags: 0, x: 186, y: 366},
    {type: 0, team: 1, flags: 1 << 30, x: 390, y: 366},
    {type: 0, team: 1, flags: 1 << 30, x: 456, y: 366},
    {type: 0, team: 1, flags: 1 << 30, x: 366, y: 426},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: () => ({powers: [13, 255, 255, 255, 255], traits: [255, 255, 255]}),
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const cast = (x, y) => match.command(members[0], 59, new packets.PacketBuilder().u16(401).u8(0).u16(x).u16(y).finish());
  match.start();
  for (let tick = 0; tick < 401; tick++) step();
  cast(2, 65535); // Fireball needs ground coordinates.
  cast(850, 360); // Outside friendly influence.
  assert.deepEqual(frames(members[0], 80), []);
  cast(360, 360);
  const fireball = Buffer.of(1, 145, 0, 13, 255, 1, 104, 1, 104, 1, 104);
  assert.deepEqual(frames(members[0], 80), [fireball]);
  for (let tick = 401; tick < 455; tick++) step();
  assert.deepEqual(frames(members[0], 61), []);
  const spectator = {packets: []};
  assert.equal(match.watch(spectator), true);
  assert.equal(frames(spectator, 58)[0].readUInt16BE(10), 400);
  assert.deepEqual(frames(spectator, 80), [fireball]);
  for (let tick = 455; tick < 855; tick++) step();
  for (const player of [...members, spectator])
    assert.deepEqual(frames(player, 61).map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2), packet[4]]),
      [[456, 2, 23], [462, 4, 23]]);
  step();
  assert.deepEqual(frames(spectator, 61).map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2), packet[4]]),
    [[456, 2, 23], [462, 4, 23], [856, 2, 4]]);
  match.close();
});

test('Zombie Dawn Multiplayer consumes a detonating zombie and replays its blast for late spectators', () => {
  for (const hostile of [false, true]) {
    const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
      {type: 0, team: Number(hostile), flags: Number(hostile) << 30, x: 366, y: 246},
      {type: 0, team: 1, flags: 1 << 30, x: 414, y: 246},
      {type: 0, team: 0, flags: 0, x: 171, y: 246},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    let step;
    const match = createZombieDawnMatch({members, map, rated: false,
      getLoadout: () => ({powers: [4, 255, 255, 255, 255], modifiers: [hostile ? 37 : 255, 255, 255, 255, 255],
        traits: [255, 255, 255]}),
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
    const cast = id => match.command(members[0], 59, new packets.PacketBuilder().u16(401).u8(0).u16(id).u16(65535).finish());
    const observe = () => {
      const viewer = {packets: []};
      assert.equal(match.watch(viewer), true);
      return viewer;
    };
    match.start();
    for (let tick = 0; tick < 401; tick++) step();
    if (!hostile) cast(2);
    cast(1);
    assert.deepEqual(frames(members[0], 80), [Buffer.of(1, 145, 0, 4, hostile ? 37 : 255, 0, 1, 0, 1, 255, 255)]);
    for (let tick = 401; tick < 522; tick++) step();
    const warming = observe();
    assert.equal(frames(warming, 58)[0].readUInt16BE(10), 451);
    const pose = frames(members[0], 61)[0];
    assert.equal(pose[4], 13);
    assert.equal(pose.readUInt16BE(), 452);
    assert.deepEqual(frames(warming, 61), [pose]);
    match.command(members[Number(hostile)], 58, new packets.PacketBuilder().u16(522).u16(1).u16(320).u16(240).finish());
    assert.deepEqual(frames(members[0], 61), [pose]);
    step();
    const wave = observe();
    assert.equal(frames(wave, 58)[0].readUInt16BE(10), 451);
    assert.deepEqual(frames(wave, 61), [pose]);
    for (let tick = 523; tick < 531; tick++) step();
    for (const player of [...members, warming, wave]) {
      const stunned = frames(player, 61).filter(packet => packet[4] === 23);
      assert.deepEqual(stunned.map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2)]), [[531, 2]]);
    }
    for (let tick = 531; tick < 553; tick++) step();
    const after = frames(observe(), 58)[0];
    assert.deepEqual([...after.subarray(52).filter((_, index) => index % 8 === 1)], [2, 3, 0]);
    assert.deepEqual(frames(members[0], 77), []);
    match.close();
  }
});

test('Zombie Dawn Multiplayer applies Shackles through walls and counters slowed movement', () => {
  for (const modifier of [255, 32]) {
    const columns = 36, rows = 30;
    const openTiles = new Uint8Array(columns * rows).fill(1);
    openTiles.fill(0, 12 * columns, 13 * columns);
    const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
      {type: 0, team: 0, flags: 0, x: 306, y: 366},
      {type: 0, team: 1, flags: 1 << 30, x: 522, y: 270},
      {type: 0, team: 0, flags: 0, x: 576, y: 266},
      {type: 1, flags: 3, x: 450, y: 360},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    let step, tick = 0;
    const match = createZombieDawnMatch({members, map, rated: false,
      getLoadout: () => ({powers: [15, 17, 255, 255, 255], modifiers: [modifier, 255, 255, 255, 255],
        traits: [255, 255, 255]}),
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    const advance = until => { while (tick < until) { step(); tick++; } };
    const cast = (seat, slot, x, y) => match.command(members[seat], 59,
      new packets.PacketBuilder().u16(tick).u8(slot).u16(x).u16(y).finish());
    const move = (seat, id, x, y) => match.command(members[seat], 58,
      new packets.PacketBuilder().u16(tick).u16(id).u16(x).u16(y).finish());
    const cues = () => members[0].packets.filter(([op]) => op === 80).map(([, packet]) => packet);
    const motion = (player, id) => player.packets.findLast(([op, packet]) => op === 61 &&
      packet.readUInt16BE(2) === id)?.[1];
    match.start();
    advance(401);
    cast(0, 0, 2, 65535);
    cast(0, 0, 860, 710);
    assert.equal(cues().length, 0);
    cast(0, 0, 514, 378);
    assert.deepEqual(cues(), [Buffer.of(1, 145, 0, 15, modifier, 2, 2, 2, 2, 1, 122)]);
    advance(450);
    assert.equal(motion(members[0], 4).readUInt32BE(21), 200704);
    advance(451);
    assert.equal(motion(members[0], 4).readUInt32BE(21), 71680);
    move(1, 2, 455, 264);
    move(0, 3, 695, 260);
    const enemySpeed = modifier === 32 ? 28672 : 57344;
    assert.equal(motion(members[0], 2).readUInt32BE(21), enemySpeed);
    assert.equal(motion(members[0], 3).readUInt32BE(21), 57344);
    const spectator = {packets: []};
    assert.equal(match.watch(spectator), true);
    assert.deepEqual(motion(spectator, 2), motion(members[0], 2));
    assert.equal(motion(spectator, 4).readUInt32BE(21), 71680);
    cast(0, 1, modifier === 32 ? 2 : 4, 65535);
    advance(501);
    if (modifier === 32) {
      assert.equal(motion(members[0], 2).readUInt16BE(0), 501);
      assert.equal(motion(members[0], 2).readUInt32BE(21), 57344);
    } else {
      assert.equal(motion(members[0], 4).readUInt16BE(0), 501);
      assert.equal(motion(members[0], 4).readUInt32BE(21), 200704);
    }
    const ready = 401 + (modifier === 32 ? 2000 : 1500);
    advance(ready - 1);
    cast(0, 0, 514, 378);
    assert.equal(cues().length, 2);
    advance(ready);
    cast(0, 0, 514, 378);
    assert.equal(cues().length, 3);
    match.close();
  }
});

test('Zombie Dawn Multiplayer replaces Shackles with Annoying Haste on humans and opposing zombies', () => {
  for (const [victim, hasted, normal] of [[2, 114688, 57344], [4, 286720, 143360]]) {
    const columns = 36, rows = 30;
    const openTiles = new Uint8Array(columns * rows).fill(1);
    openTiles.fill(0, 12 * columns, 13 * columns);
    const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
      {type: 0, team: 0, flags: 0, x: 306, y: 366},
      {type: 0, team: 1, flags: 1 << 30, x: 522, y: 270},
      {type: 0, team: 0, flags: 0, x: 576, y: 266},
      {type: 1, flags: 3, x: 450, y: 360},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    let step, tick = 0;
    const match = createZombieDawnMatch({members, map, rated: false,
      getLoadout: member => ({powers: [15, 0, 17, 255, 255],
        modifiers: [32, member === members[0] ? 32 : 255, 255, 255, 255], traits: [255, 255, 255]}),
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    const advance = until => { while (tick < until) { step(); tick++; } };
    const cast = (seat, slot, x, y = 65535) => match.command(members[seat], 59,
      new packets.PacketBuilder().u16(tick).u8(slot).u16(x).u16(y).finish());
    const cues = () => members[0].packets.filter(([op]) => op === 80).map(([, packet]) => packet);
    const motion = player => player.packets.findLast(([op, packet]) => op === 61 &&
      packet.readUInt16BE(2) === victim)?.[1];
    match.start();
    advance(401);
    cast(1, 1, victim === 2 ? 3 : 4);
    assert.equal(cues().length, 0);
    cast(0, 0, 514, 378);
    advance(450);
    cast(0, 1, victim);
    assert.deepEqual(cues()[1], Buffer.of(1, 194, 0, 0, 32, 0, victim, 0, victim, 255, 255));
    advance(451);
    match.command(members[1], 58, new packets.PacketBuilder().u16(tick).u16(2).u16(455).u16(264).finish());
    assert.equal(motion(members[0]).readUInt32BE(21), victim === 2 ? 28672 : 71680);
    cast(0, 2, victim);
    advance(500);
    assert.equal(motion(members[0]).readUInt16BE(), 500);
    assert.equal(motion(members[0]).readUInt32BE(21), hasted);
    const spectator = {packets: []};
    assert.equal(match.watch(spectator), true);
    assert.equal(motion(spectator).readUInt32BE(21), hasted);
    advance(501);
    for (const player of [...members, spectator]) {
      assert.equal(motion(player).readUInt16BE(), 501);
      assert.equal(motion(player).readUInt32BE(21), normal);
    }
    match.close();
  }
});

test('Zombie Dawn Multiplayer charges Teleport, lands across walls and restores the position for spectators', () => {
  for (const outcome of ['arrival', 'regroup', 'portal']) {
    const columns = 36, rows = 30;
    const openTiles = new Uint8Array(columns * rows).fill(1);
    for (let row = 0; row < rows; row++) openTiles[row * columns + 17] = 0;
    const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
      {type: 0, team: 0, flags: 0, x: 306, y: 366},
      {type: 0, team: 1, flags: 1 << 30, x: 786, y: 666},
    ]};
    if (outcome === 'portal') map.actors.push({type: 4, team: 1, x: 600, y: 360});
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    let step, tick = 0;
    const match = createZombieDawnMatch({members, map, rated: false,
      getLoadout: () => ({powers: [18, 17, 255, 255, 255], traits: [255, 255, 255]}),
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    const advance = until => { while (tick < until) { step(); tick++; } };
    const cast = (seat, slot, id, y = 65535) => match.command(members[seat], 59,
      new packets.PacketBuilder().u16(tick).u8(slot).u16(id).u16(y).finish());
    const move = (seat, x, y = 360) => match.command(members[seat], 58,
      new packets.PacketBuilder().u16(tick).u16(1).u16(x).u16(y).finish());
    const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
    const poses = player => frames(player, 61).map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2), packet[4]]);
    const watch = () => {
      const spectator = {packets: []};
      assert.equal(match.watch(spectator), true);
      return spectator;
    };
    const openingX = spectator => frames(spectator, 58)[0].readUInt16BE(54);

    match.start();
    advance(401);
    cast(0, 0, 2);
    cast(0, 0, 300, 360);
    assert.deepEqual(frames(members[0], 80), []);
    cast(0, 0, 1);
    advance(450);
    assert.deepEqual(poses(members[0]), []);
    advance(451);
    assert.deepEqual(poses(members[0]), [[451, 1, 29]]);
    advance(700);
    const primed = watch();
    assert.equal(openingX(primed), 300);
    assert.deepEqual(poses(primed), [[700, 1, 29]]);
    move(1, 600);
    move(0, 415);
    move(0, 65535);
    assert.equal(openingX(watch()), 300);
    move(0, 600);
    move(0, 650); // The charge is consumed even before the next animation frame.
    advance(701);

    if (outcome === 'portal') {
      assert.deepEqual(frames(members[0], 76), [Buffer.of(2, 189, 0, 1, 1)]);
      assert.equal(frames(members[0], 61).at(-1).readUInt32BE(13), 600 * 65536);
      advance(702);
      assert.deepEqual(frames(members[0], 77), [Buffer.of(2, 190, 2, 0, 0, 0, 4)]);
    } else {
      assert.deepEqual(poses(members[0]), [[451, 1, 29], [701, 1, 33]]);
      if (outcome === 'regroup') {
        move(0, 650);
        assert.deepEqual(poses(members[1]).at(-1), [702, 1, 5]);
        assert.equal(frames(members[1], 61).at(-1).readUInt32BE(13), 600 * 65536);
        advance(801);
        assert.equal(openingX(watch()), 650);
      } else {
        advance(740);
        const flying = watch();
        assert.equal(openingX(flying), 300);
        assert.deepEqual(poses(flying), [[700, 1, 29], [701, 1, 33]]);
        advance(799);
        assert.equal(poses(flying).length, 2);
        advance(800);
        for (const player of [...members, primed, flying]) {
          assert.deepEqual(poses(player).at(-1), [800, 1, 4]);
          assert.equal(frames(player, 61).at(-1).readUInt32BE(13), 600 * 65536);
        }
        assert.equal(openingX(watch()), 600);
        advance(4150);
        cast(0, 0, 1);
        assert.equal(frames(members[0], 80).length, 1);
        advance(4151);
        cast(0, 0, 1);
        advance(4201);
        assert.deepEqual(poses(members[0]).at(-1), [4201, 1, 29]);
        cast(0, 1, 1);
        advance(4251);
        assert.deepEqual(poses(members[0]).at(-1), [4251, 1, 4]);
        move(0, 620);
        assert.deepEqual(poses(members[0]).at(-1), [4251, 1, 5]);
        assert.equal(frames(members[0], 61).at(-1).readUInt32BE(13), 600 * 65536);
      }
    }
    match.close();
  }
});

test('Zombie Dawn Multiplayer casts Imposing Fear and makes humans prioritize the feared zombie', () => {
  const columns = 36, rows = 30;
  const map = {id: 2, seats: 2, columns, rows, openTiles: new Uint8Array(columns * rows).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 294, y: 366},
    {type: 0, team: 1, flags: 1 << 30, x: 438, y: 366},
  ]};
  const brain = createZombieDawnHumanAI(map);
  const normal = {x: 288, y: 360}, feared = {x: 432, y: 360};
  const human = brain.createHuman({flags: 3, x: 360, y: 360}, 3);
  human.thinkIn = 1;
  assert.equal(brain.step(human, {visible: [normal, feared], feared: [feared], charmed: [], phantoms: []}, () => false), true);
  assert.equal(human.state, 1);
  assert.ok(human.targetX < normal.x); // Flee toward the ordinary zombie and away from the feared one.

  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step, tick = 0;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: (_, seat) => ({powers: [14, 255, 255, 255, 255], modifiers: [seat ? 33 : 255, 255, 255, 255, 255],
      traits: [255, 255, 255]}),
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const advance = until => { while (tick < until) { step(); tick++; } };
  const cast = (seat, id) => match.command(members[seat], 59,
    new packets.PacketBuilder().u16(tick).u8(0).u16(id).u16(65535).finish());
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const poses = player => frames(player, 61).map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2), packet[4]]);
  match.start();
  advance(401);
  cast(0, 2);
  assert.deepEqual(frames(members[0], 80), []);
  cast(1, 1);
  assert.deepEqual(frames(members[0], 80), [Buffer.of(1, 145, 1, 14, 33, 0, 1, 0, 1, 255, 255)]);
  advance(510);
  const spectator = {packets: []};
  assert.equal(match.watch(spectator), true);
  assert.deepEqual(poses(spectator), [[452, 1, 28]]);
  advance(568);
  assert.deepEqual(poses(members[1]), [[452, 1, 28], [568, 1, 4]]);
  advance(3400);
  cast(1, 1);
  assert.equal(frames(members[0], 80).length, 1);
  advance(3401);
  cast(1, 1);
  assert.equal(frames(members[0], 80).length, 2);
  match.close();
});

test('Zombie Dawn Multiplayer Charm attracts humans until Counter and suppresses attacks on nearby humans', () => {
  const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 306, y: 366},
    {type: 0, team: 1, flags: 1 << 30, x: 192, y: 366},
    {type: 1, flags: 3, x: 600, y: 360},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step, tick = 0;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: (_, seat) => ({powers: [16, 17, 255, 255, 255], modifiers: [seat ? 33 : 255, 255, 255, 255, 255],
      traits: [255, 255, 255]}),
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const advance = until => { while (tick < until) { step(); tick++; } };
  const cast = (seat, slot, id) => match.command(members[seat], 59,
    new packets.PacketBuilder().u16(tick).u8(slot).u16(id).u16(65535).finish());
  const move = x => match.command(members[0], 58, new packets.PacketBuilder().u16(tick).u16(1).u16(x).u16(360).finish());
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const motion = (player, id) => frames(player, 61).filter(packet => packet.readUInt16BE(2) === id);
  match.start();
  advance(401);
  cast(1, 0, 1);
  assert.deepEqual(frames(members[0], 80), [Buffer.of(1, 145, 1, 16, 33, 0, 1, 0, 1, 255, 255)]);
  advance(510);
  assert.deepEqual(motion(members[0], 1).map(packet => packet[4]), [27]);
  advance(511);
  assert.deepEqual(motion(members[0], 1).map(packet => packet[4]), [27, 4]);
  move(594);
  advance(852);
  const lure = motion(members[0], 3).find(packet => packet[4] === 30);
  assert.ok(lure);
  assert.equal(lure.readUInt32BE(21), 57344);
  assert.ok(lure.readUInt32BE(5) < 600);
  const spectator = {packets: []};
  assert.equal(match.watch(spectator), true);
  assert.equal(motion(spectator, 1)[0][4], 27);
  assert.equal(motion(spectator, 3).at(-1)[4], 30);
  assert.equal(frames(members[0], 72).length + frames(members[0], 74).length, 0);
  cast(0, 1, 1);
  advance(903);
  assert.equal(motion(members[0], 3).at(-1)[4], 0);
  assert.deepEqual(motion(spectator, 3).at(-1), motion(members[0], 3).at(-1));
  assert.deepEqual(motion(members[0], 1).map(packet => packet[4]).filter(state => state === 27), [27]);
  match.close();
});

test('Zombie Dawn Multiplayer Screech pulses through walls and finishes on expiry or ground Counter', () => {
  for (const modifier of [255, 33]) {
    const team = Number(modifier === 33);
    const columns = 36, rows = 30;
    const openTiles = new Uint8Array(columns * rows).fill(1);
    for (let row = 0; row < rows; row++) openTiles[row * columns + 17] = 0;
    const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
      {type: 0, team, flags: team << 30, x: 366, y: 366},
      {type: 0, team: 1 - team, flags: (1 - team) << 30, x: 126, y: 366},
      {type: 1, flags: 3, x: 606, y: 330},
      {type: 1, flags: 3, x: 618, y: 330},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    let step, tick = 0;
    const match = createZombieDawnMatch({members, map, rated: false,
      getLoadout: () => ({powers: [5, 17, 255, 255, 255], modifiers: [modifier, 255, 255, 255, 255],
        traits: [255, 255, 255]}),
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    const advance = until => { while (tick < until) { step(); tick++; } };
    const cast = (seat, slot, x, y = 65535) => match.command(members[seat], 59,
      new packets.PacketBuilder().u16(tick).u8(slot).u16(x).u16(y).finish());
    const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
    const poses = player => frames(player, 61).map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2), packet[4]]);
    match.start();
    advance(401);
    if (!team) cast(1, 0, 1);
    assert.deepEqual(frames(members[0], 80), []);
    cast(0, 0, 1);
    assert.deepEqual(frames(members[0], 80), [Buffer.of(1, 145, 0, 5, modifier, 0, 1, 0, 1, 255, 255)]);
    advance(503);
    match.command(members[team], 58, new packets.PacketBuilder().u16(tick).u16(1).u16(390).u16(360).finish());
    advance(513);
    assert.deepEqual(poses(members[0]), [[452, 1, 15]]);
    advance(514);
    assert.deepEqual(poses(members[0]), [[452, 1, 15], [514, 3, 16]]);
    const spectator = {packets: []};
    assert.equal(match.watch(spectator), true);
    const opening = frames(spectator, 58)[0];
    assert.equal(opening.readUInt16BE(10), 451);
    assert.equal(opening.readUInt16BE(54), 360);
    assert.deepEqual(poses(spectator), [[452, 1, 15], [514, 3, 16]]);

    let ends = 1338;
    if (team) {
      cast(0, 1, 360, 330);
      ends = 564;
    }
    advance(ends);
    assert.equal(poses(spectator).length, 2);
    advance(ends + 1);
    assert.deepEqual(poses(members[1]).filter(([, id]) => id === 1), [[452, 1, 15], [ends + 1, 1, 4]]);
    advance(ends + 21);
    assert.deepEqual(poses(spectator).at(-1).slice(1), [3, 0]);
    assert.equal(poses(spectator).some(([, id]) => id === 4), false);
    match.close();
  }
});

test('Zombie Dawn Multiplayer Mobile Screech follows move orders and unit Counter releases its victims', () => {
  const columns = 36, rows = 30;
  const openTiles = new Uint8Array(columns * rows).fill(1);
  for (let row = 0; row < rows; row++) openTiles[row * columns + 17] = 0;
  const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
    {type: 0, team: 0, flags: 0, x: 366, y: 378},
    {type: 0, team: 1, flags: 1 << 30, x: 126, y: 366},
    {type: 1, flags: 3, x: 644, y: 342},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step, tick = 0;
  const match = createZombieDawnMatch({members, map, rated: false,
    getLoadout: () => ({powers: [5, 17, 255, 255, 255], modifiers: [35, 255, 255, 255, 255],
      traits: [255, 255, 255]}),
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  const advance = until => { while (tick < until) { step(); tick++; } };
  const cast = slot => match.command(members[0], 59,
    new packets.PacketBuilder().u16(tick).u8(slot).u16(1).u16(65535).finish());
  const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
  const poses = player => frames(player, 61).map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2), packet[4]]);
  const watch = () => {
    const spectator = {packets: []};
    assert.equal(match.watch(spectator), true);
    return spectator;
  };
  match.start();
  advance(401);
  cast(0);
  advance(460);
  match.command(members[0], 58, new packets.PacketBuilder().u16(tick).u16(1).u16(398).u16(372).finish());
  advance(503);
  const warming = watch();
  assert.equal(frames(warming, 58)[0].readUInt16BE(54), 360);
  assert.deepEqual(poses(warming), [[452, 1, 34], [503, 1, 34]]);
  advance(520);
  const spectator = watch();
  const moving = frames(spectator, 61).at(-1);
  assert.equal(moving[4], 34);
  assert.equal(moving.readUInt32BE(13), 374.875 * 65536);
  assert.equal(moving.readUInt32BE(21), 57344);
  advance(537);
  assert.equal(poses(spectator).some(([, id]) => id === 3), false);
  advance(538);
  assert.deepEqual(poses(spectator).at(-1), [538, 3, 16]);
  advance(540);
  cast(1);
  advance(590);
  assert.deepEqual(poses(spectator).filter(([, id]) => id === 1).at(-1), [590, 1, 4]);
  advance(611);
  assert.deepEqual(poses(spectator).at(-1).slice(1), [3, 0]);
  match.close();
});

test('Zombie Dawn Multiplayer Phantom decoys frighten humans, draw enemy casts and expire', () => {
  for (const modifier of [255, 32, 38]) {
    const team = Number(modifier === 32);
    const pose = modifier === 38 ? 26 : 14;
    const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
      {type: 0, team, flags: (team << 30) | 1, x: 366, y: 366},
      {type: 0, team: 1 - team, flags: (1 - team) << 30, x: 198, y: 366},
      {type: 1, flags: 3, x: 810, y: 660},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    let step, tick = 0;
    const match = createZombieDawnMatch({members, map, rated: false,
      getLoadout: () => ({powers: [2, 8, 17, 255, 255], modifiers: [modifier, 255, 255, 255, 255],
        traits: [255, 255, 255]}),
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    const advance = until => { while (tick < until) { step(); tick++; } };
    const cast = (seat, slot, x, y = 65535) => match.command(members[seat], 59,
      new packets.PacketBuilder().u16(tick).u8(slot).u16(x).u16(y).finish());
    const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
    const watch = () => {
      const spectator = {packets: []};
      assert.equal(match.watch(spectator), true);
      return spectator;
    };
    const actors = spectator => frames(spectator, 58)[0].subarray(52);
    const order = x => match.command(members[team], 58,
      new packets.PacketBuilder().u16(tick).u16(1).u16(x).u16(360).finish());

    match.start();
    advance(401);
    cast(1 - team, 1, 0);
    if (!team) cast(0, 0, 2);
    assert.deepEqual(frames(members[0], 80), []);
    cast(0, 0, 1);
    assert.deepEqual(frames(members[0], 80), [Buffer.of(1, 145, 0, 2, modifier, 0, 1, 0, 1, 255, 255)]);
    advance(452);
    order(432);
    advance(502);
    const warming = watch();
    assert.equal(actors(warming)[0], 1);
    assert.deepEqual(frames(warming, 61).map(packet => [packet.readUInt16BE(), packet[4]]), [[452, pose]]);
    advance(503);
    const active = watch(), flags = (team << 14) | (modifier === 38 ? 0x2000 : 0) | 1;
    assert.deepEqual([...actors(active).subarray(0, 8)], [3, 0, 1, 104, 1, 104, flags >> 8, 1]);
    assert.equal(actors(active)[8], 1);
    assert.equal(frames(warming, 61).at(-1).readUInt16BE(), 504); // Let the client spawn the decoy on tick 503.

    const brain = createZombieDawnHumanAI(map);
    const human = brain.createHuman({flags: 3, x: 440, y: 360}, 3);
    human.thinkIn = 1;
    assert.equal(brain.step(human, {visible: [], feared: [], charmed: [],
      phantoms: [{x: actors(active).readUInt16BE(2), y: actors(active).readUInt16BE(4)}]}, () => false), true);
    assert.equal(human.state, 1);
    assert.ok(human.targetX > 440);

    order(432);
    cast(1 - team, 1, 0);
    advance(553);
    assert.deepEqual(frames(members[0], 80).at(-1), Buffer.of(1, 247, 1 - team, 8, 255, 0, 0, 0, 0, 255, 255));
    assert.ok(frames(members[0], 61).every(packet => packet[4] !== 23));
    cast(1 - team, 1, 1);
    assert.equal(frames(members[0], 80).length, 2);
    assert.deepEqual(actors(watch()).subarray(0, 8), actors(active).subarray(0, 8));
    assert.ok(actors(watch()).readUInt16BE(10) > 360);

    const expires = modifier === 255 ? 3503 : 604;
    if (modifier !== 255) cast(1 - team, 2, 360, 360);
    advance(expires - 1);
    assert.equal(actors(watch())[0], 3);
    advance(expires);
    assert.equal(actors(watch())[0], 1);
    match.close();
  }
});

test('Zombie Dawn Multiplayer Lethal Hammer removes the victim and replays its death for spectators', () => {
  for (const [victim, pose, displayTicks] of [[2, 9, 15], [3, 32, 151]]) {
    const map = {id: 2, seats: 2, columns: 36, rows: 30, openTiles: new Uint8Array(1080).fill(1), actors: [
      {type: 0, team: 0, flags: 0, x: 186, y: 366},
      {type: 0, team: 1, flags: 1 << 30, x: 366, y: 366},
      {type: 1, flags: 3, x: 300, y: 530},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    let step, tick = 0;
    const match = createZombieDawnMatch({members, map, rated: false,
      getLoadout: () => ({powers: [8, 17, 255, 255, 255], modifiers: [34, 255, 255, 255, 255],
        traits: [255, 255, 255]}),
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    const advance = until => { while (tick < until) { step(); tick++; } };
    const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
    const cast = (slot, id) => match.command(members[0], 59,
      new packets.PacketBuilder().u16(tick).u8(slot).u16(id).u16(65535).finish());
    const watch = () => {
      const spectator = {packets: []};
      assert.equal(match.watch(spectator), true);
      return spectator;
    };
    const actorIds = spectator => {
      const opening = frames(spectator, 58)[0];
      const ids = [];
      for (let offset = 52; opening[offset]; offset += 8) ids.push(opening[offset + 1]);
      return ids;
    };
    match.start();
    advance(401);
    cast(0, victim);
    const cue = Buffer.of(1, 145, 0, 8, 34, 0, victim, 0, victim, 255, 255);
    assert.deepEqual(frames(members[0], 80), [cue]);
    advance(450);
    assert.ok(frames(members[0], 61).every(packet => packet[4] !== pose));
    advance(451);
    const death = frames(members[1], 61).at(-1);
    assert.deepEqual([death.readUInt16BE(), death.readUInt16BE(2), death[4]], [451, victim, pose]);
    const spectator = watch();
    assert.ok(actorIds(spectator).includes(victim));
    assert.equal(frames(spectator, 58)[0].readUInt16BE(10), 450);
    assert.equal(frames(spectator, 58)[0].readUInt16BE(17), 1);
    assert.ok(frames(spectator, 61).some(packet => packet.equals(death)));
    cast(1, victim);
    assert.deepEqual(frames(members[0], 80), [cue]);
    advance(451 + displayTicks - 1);
    assert.ok(actorIds(watch()).includes(victim));
    advance(451 + displayTicks);
    const after = watch();
    assert.equal(actorIds(after).includes(victim), false);
    assert.equal(frames(after, 58)[0].readUInt16BE(13), pose === 32 ? 9000 : 9250);
    assert.equal(frames(members[0], 73).length + frames(members[0], 77).length, 0);
    match.close();
  }
});

test('Zombie Dawn Multiplayer lethal shockwaves use the native 90-pixel radius and wall cover', () => {
  for (const type of [4, 13]) {
    const detonate = type === 4;
    const modifier = detonate ? 34 : 36;
    const columns = 36, rows = 30;
    const openTiles = new Uint8Array(columns * rows).fill(1);
    for (let row = 0; row < rows; row++) openTiles[row * columns + 17] = 0;
    const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
      {type: 0, team: 0, flags: 0, x: detonate ? 366 : 186, y: 366},
      {type: 0, team: 1, flags: 1 << 30, x: detonate ? 366 : 390, y: detonate ? 414 : 366},
      {type: 0, team: 1, flags: 1 << 30, x: 366, y: 455},
      {type: 0, team: 1, flags: 1 << 30, x: 366, y: 456},
      {type: 0, team: 1, flags: 1 << 30, x: 441, y: 366},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    let step, tick = 0;
    const match = createZombieDawnMatch({members, map, rated: false,
      getLoadout: () => ({powers: [type, 255, 255, 255, 255], modifiers: [modifier, 255, 255, 255, 255],
        traits: [255, 255, 255]}),
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    const advance = until => { while (tick < until) { step(); tick++; } };
    const frames = (player, opcode) => player.packets.filter(([op]) => op === opcode).map(([, packet]) => packet);
    const deaths = player => frames(player, 61).filter(packet => packet[4] === 9)
      .map(packet => [packet.readUInt16BE(), packet.readUInt16BE(2)]);
    match.start();
    advance(401);
    match.command(members[0], 59, new packets.PacketBuilder().u16(tick).u8(0)
      .u16(detonate ? 1 : 360).u16(detonate ? 65535 : 360).finish());
    const cue = frames(members[0], 80)[0];
    assert.equal(cue[4], modifier);
    const first = detonate ? 523 : 452;
    const nearDeath = first + (detonate ? 8 : 4), farDeath = first + 14;
    advance(nearDeath - 1);
    assert.deepEqual(deaths(members[0]), []);
    const spectator = {packets: []};
    assert.equal(match.watch(spectator), true);
    assert.deepEqual(frames(spectator, 80), [cue]);
    advance(nearDeath);
    assert.deepEqual(deaths(spectator), [[nearDeath, 2]]);
    advance(farDeath + 30);
    assert.deepEqual(deaths(members[0]), [[nearDeath, 2], [farDeath, 3]]);
    assert.deepEqual(deaths(spectator), [[nearDeath, 2], [farDeath, 3]]);
    const after = {packets: []};
    assert.equal(match.watch(after), true);
    const opening = frames(after, 58)[0];
    const ids = [];
    for (let offset = 52; opening[offset]; offset += 8) ids.push(opening[offset + 1]);
    assert.deepEqual(ids, detonate ? [4, 5] : [1, 4, 5]);
    assert.equal(frames(spectator, 73).length + frames(spectator, 77).length, 0);
    match.close();
  }
});

test('Zombie Dawn Multiplayer synchronizes a nonlethal clash and respects walls and regroup orders', () => {
  for (const walled of [false, true]) {
    const columns = 16, rows = 12;
    const openTiles = new Uint8Array(columns * rows).fill(1);
    if (walled) for (let row = 0; row < rows; row++) openTiles[row * columns + 5] = 0;
    const map = {id: 2, seats: 2, columns, rows, openTiles, actors: [
      {type: 0, team: 0, flags: 0, x: 116, y: 102}, {type: 0, team: 1, flags: 1 << 30, x: 154, y: 102},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    const spectator = {packets: []};
    let step;
    const match = createZombieDawnMatch({members, map, rated: false,
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    match.start();
    for (let tick = 0; tick < 400; tick++) step();
    assert.ok(members.every(member => !member.packets.some(([opcode]) => opcode === 79)));
    const holdPosition = new packets.PacketBuilder().u16(400).u16(1).u16(110).u16(96).finish();
    match.command(members[0], 58, holdPosition);
    step();
    assert.equal(match.watch(spectator), true);
    if (walled) {
      assert.ok([...members, spectator].every(member => !member.packets.some(([opcode]) => opcode === 79)));
    } else {
      const event = Buffer.of(1, 145, 0, 1, 0, 91, 0, 96, 0, 2, 0, 167, 0, 96);
      for (const player of [...members, spectator]) {
        assert.deepEqual(player.packets.filter(([opcode]) => opcode === 79), [[79, event]]);
        assert.ok(!player.packets.some(([opcode, packet]) => opcode === 61 && packet.readUInt16BE(0) === 401));
      }
      const command = new packets.PacketBuilder().u16(401).u16(1).u16(63).u16(96).finish();
      match.command(members[0], 58, command);
      assert.equal(members[0].packets.at(-1)[1][4], 5);
      for (let tick = 401; tick < 434; tick++) step();
      assert.ok(members[0].packets.every(([opcode, packet]) => opcode !== 61 || packet.readUInt16BE(2) !== 2));
      step();
      for (const player of [...members, spectator]) {
        const idle = player.packets.find(([opcode, packet]) => opcode === 61 && packet.readUInt16BE(2) === 2)[1];
        assert.equal(idle.readUInt16BE(0), 435);
        assert.equal(idle[4], 4);
        assert.equal(idle.readUInt32BE(13), 167 * 65536);
        assert.ok(!player.packets.some(([opcode]) => opcode === 77));
      }
    }
    match.close();
  }
});

test('Zombie Dawn Multiplayer restores a live chase for a spectator and converts the target after a bite', () => {
  const map = {id: 2, seats: 2, columns: 12, rows: 12, openTiles: new Uint8Array(144).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 102, y: 102}, {type: 0, team: 1, flags: 1 << 30, x: 234, y: 234},
    {type: 1, flags: 3, x: 119, y: 96},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  const spectator = {packets: []};
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  match.start();
  for (let tick = 0; tick < 401; tick++) step();
  assert.equal(match.watch(spectator), true);
  for (const player of [...members, spectator]) {
    assert.deepEqual(player.packets.find(([opcode]) => opcode === 72)[1], Buffer.of(1, 145, 0, 1, 0, 3));
    const state = player.packets.find(([opcode]) => opcode === 61)[1];
    assert.equal(state[4], 7);
    assert.equal(state.readUInt32BE(21), 114688);
  }
  for (let tick = 401; tick < 438; tick++) step();
  assert.ok(members.every(member => !member.packets.some(([opcode]) => opcode === 73)));
  step();
  for (const player of [...members, spectator]) {
    assert.deepEqual(player.packets.find(([opcode]) => opcode === 74)[1], Buffer.of(1, 148, 0, 1, 0, 3, 0, 110, 0, 96));
    assert.deepEqual(player.packets.find(([opcode]) => opcode === 73)[1].subarray(0, 8), Buffer.of(1, 183, 0, 1, 0, 3, 0, 4));
  }
  match.close();
});

test('Zombie Dawn Multiplayer validates Hammer influence, then stuns humans and enemies for their native durations', () => {
  const map = {id: 2, seats: 2, columns: 45, rows: 28, openTiles: new Uint8Array(1260).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 186, y: 246}, {type: 0, team: 1, flags: 1 << 30, x: 426, y: 246},
    {type: 1, flags: 3, x: 330, y: 484}, {type: 0, team: 0, flags: 0, x: 656, y: 558},
    {type: 0, team: 1, flags: 1 << 30, x: 771, y: 558}, {type: 1, flags: 3, x: 1030, y: 80},
    {type: 4, team: 1, x: 852, y: 552},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  const spectator = {packets: []};
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    getTraits(_player, seat) { return seat === 0 ? [58, 59, 53] : [255, 255, 255]; },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  match.start();
  const cast = (seat, slot, id, coordinate = 65535) => match.command(members[seat], 59,
    new packets.PacketBuilder().u16(401).u8(slot).u16(id).u16(coordinate).finish());
  const states = (player, id, state) => player.packets.filter(([opcode, packet]) =>
    opcode === 61 && packet.readUInt16BE(2) === id && packet[4] === state).map(([, packet]) => packet.readUInt16BE(0));
  const castCount = () => members[0].packets.filter(([opcode]) => opcode === 80).length;

  for (let tick = 0; tick < 401; tick++) step();
  cast(0, 2, 1); // Friendly zombie.
  cast(0, 2, 5); // Inside an opposing portal's influence.
  cast(0, 2, 6); // Outside friendly influence.
  cast(0, 2, 3, 0); // Targeted powers require the unused coordinate sentinel.
  assert.equal(castCount(), 0);
  cast(0, 2, 3);
  cast(0, 2, 2); // Same slot is cooling down.
  cast(1, 2, 1);
  assert.equal(castCount(), 2);
  for (let tick = 401; tick < 450; tick++) step();
  assert.ok(members.every(member => states(member, 1, 23).length === 0 && states(member, 3, 25).length === 0));
  assert.equal(match.watch(spectator), true);
  assert.equal(spectator.packets.filter(([opcode]) => opcode === 80).length, 2);
  step();
  for (const player of [...members, spectator]) {
    assert.deepEqual(states(player, 1, 23), [451]);
    assert.deepEqual(states(player, 3, 25), [451]);
  }
  const order = new packets.PacketBuilder().u16(451).u16(1).u16(190).u16(240).finish();
  match.command(members[0], 58, order);
  assert.deepEqual(states(members[0], 1, 5), []);
  const stunnedSpectator = {packets: []};
  assert.equal(match.watch(stunnedSpectator), true);
  assert.deepEqual(states(stunnedSpectator, 1, 23), [451]);
  assert.deepEqual(states(stunnedSpectator, 3, 25), [451]);
  for (let tick = 451; tick < 900; tick++) step();
  assert.deepEqual(states(members[0], 1, 4), [851]);
  assert.deepEqual(states(members[0], 3, 0), []);
  step();
  assert.deepEqual(states(members[0], 3, 0), [901]);
  match.command(members[0], 58, order);
  assert.deepEqual(states(members[0], 1, 5), [901]);
  for (let tick = 901; tick < 1525; tick++) step();
  cast(0, 2, 3);
  assert.equal(castCount(), 2);
  step();
  cast(0, 2, 3);
  assert.equal(castCount(), 3); // Starter cooldown trait reduces 1500 ticks to 1125.
  match.close();
});

test('Zombie Dawn Multiplayer applies Hammer after combat starts on the same tick', () => {
  for (const chase of [false, true]) {
    const map = {id: 2, seats: 2, columns: 12, rows: 12, openTiles: new Uint8Array(144).fill(1), actors: [
      {type: 0, team: 0, flags: 0, x: 102, y: 102},
      {type: 0, team: 1, flags: 1 << 30, x: chase ? 234 : 132, y: chase ? 234 : 102},
      ...(chase ? [{type: 1, flags: 3, x: 119, y: 96}] : []),
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    const watching = {packets: []}, late = {packets: []};
    let step;
    const match = createZombieDawnMatch({members, map, rated: false,
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    match.start();
    assert.equal(match.watch(watching), true);
    for (let tick = 0; tick < 351; tick++) step();
    match.command(members[1], 59, new packets.PacketBuilder().u16(351).u8(2).u16(1).u16(65535).finish());
    for (let tick = 351; tick < 401; tick++) step();
    for (const player of [...members, watching]) {
      const applied = player.packets.filter(([opcode, packet]) =>
        [61, 72, 79].includes(opcode) && packet.readUInt16BE(0) === 401).reverse();
      assert.deepEqual(applied.map(([opcode]) => opcode), [chase ? 72 : 79, 61]);
      assert.equal(applied[1][1].readUInt16BE(2), 1);
      assert.equal(applied[1][1][4], 23);
    }
    assert.equal(match.watch(late), true);
    assert.deepEqual(late.packets.filter(([opcode]) => [61, 72, 79].includes(opcode)).map(([opcode, packet]) =>
      [opcode, packet.readUInt16BE(2), packet[4]]), chase ? [[61, 1, 23]] : [[61, 1, 23], [61, 2, 22]]);
    for (let tick = 401; tick < 439; tick++) step();
    assert.ok(members.every(member => member.packets.every(([opcode]) => opcode !== 74 && opcode !== 73)));
    match.close();
  }
});

test('Zombie Dawn Multiplayer restores a disguise for spectators and drops it when the zombie bites', () => {
  const map = {id: 2, seats: 2, columns: 35, rows: 24, openTiles: new Uint8Array(840).fill(1), actors: [
    {type: 0, team: 0, flags: 0, x: 126, y: 246}, {type: 0, team: 1, flags: 1 << 30, x: 786, y: 546},
    {type: 1, flags: 3, x: 470, y: 240},
  ]};
  const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
  let step;
  const match = createZombieDawnMatch({members, map, rated: false,
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    schedule(callback) { step = callback; },
    finishMatch() {}, startUnratedRematch() {},
  });
  match.start();
  const disguise = id => new packets.PacketBuilder().u16(401).u8(1).u16(id).u16(65535).finish();
  for (let tick = 0; tick < 401; tick++) step();
  match.command(members[0], 59, disguise(2));
  assert.ok(!members[0].packets.some(([opcode]) => opcode === 80));
  match.command(members[0], 59, disguise(1));
  for (let tick = 401; tick < 505; tick++) step();
  const movement = x => new packets.PacketBuilder().u16(505).u16(1).u16(x).u16(240).finish();
  const changes = () => members[0].packets.filter(([opcode]) => opcode === 61).map(([, packet]) =>
    [packet.readUInt16BE(0), packet.readUInt16BE(2), packet[4]]);
  assert.deepEqual(changes(), [[451, 1, 19]]);
  match.command(members[0], 58, movement(405));
  assert.deepEqual(changes(), [[451, 1, 19]]);
  step();
  const spectator = {packets: []};
  assert.equal(match.watch(spectator), true);
  assert.equal(spectator.packets[0][1].readUInt16BE(10), 450);
  assert.equal(spectator.packets[1][1].readUInt16BE(0), 451);
  assert.equal(spectator.packets[1][1][4], 19);
  assert.deepEqual(spectator.packets[2], [70, Buffer.of(1, 250)]);
  match.command(members[0], 58, movement(405));
  for (let tick = 506; tick < 920; tick++) step();
  assert.ok(!members[0].packets.some(([opcode]) => opcode === 72 || opcode === 74));
  assert.ok(!changes().some(([, id]) => id === 3));
  match.command(members[0], 58, movement(465));
  for (let tick = 920; tick < 1080; tick++) step();
  for (const player of [...members, spectator]) {
    const bite = player.packets.find(([opcode]) => opcode === 74)[1];
    const infection = player.packets.find(([opcode]) => opcode === 73)[1];
    assert.equal(bite.readUInt16BE(2), 1);
    assert.equal(bite.readUInt16BE(4), 3);
    assert.equal(infection.readUInt16BE(0), bite.readUInt16BE(0) + 35);
  }
  match.close();
});

test('Zombie Dawn Multiplayer preserves Realistic Disguise in spectator snapshots and waits for Shackles', () => {
  for (const slowed of [false, true]) {
    const map = {id: 2, seats: 2, columns: 35, rows: 24, openTiles: new Uint8Array(840).fill(1), actors: [
      {type: 0, team: 0, flags: 0, x: 126, y: 246}, {type: 0, team: 1, flags: 1 << 30, x: 270, y: 36},
    ]};
    const members = ['A', 'B'].map(accountName => ({accountName, packets: []}));
    let step, tick = 0;
    const match = createZombieDawnMatch({members, map, rated: false,
      getLoadout: member => ({powers: [member === members[0] ? 3 : 15, 255, 255, 255, 255],
        modifiers: [member === members[0] ? 38 : 32, 255, 255, 255, 255], traits: [255, 255, 255]}),
      send(player, opcode, packet) { player.packets.push([opcode, packet]); },
      schedule(callback) { step = callback; },
      finishMatch() {}, startUnratedRematch() {},
    });
    const advance = until => { while (tick < until) { step(); tick++; } };
    const cast = (seat, x, y = 65535) => match.command(members[seat], 59,
      new packets.PacketBuilder().u16(tick).u8(0).u16(x).u16(y).finish());
    const move = () => match.command(members[0], 58,
      new packets.PacketBuilder().u16(tick).u16(1).u16(405).u16(240).finish());
    const poses = player => player.packets.filter(([op, packet]) => op === 61 && packet.readUInt16BE(2) === 1)
      .map(([, packet]) => packet[4]);
    const watch = () => {
      const spectator = {packets: []};
      assert.equal(match.watch(spectator), true);
      return spectator;
    };
    match.start();
    advance(401);
    if (slowed) cast(1, 120, 240);
    cast(0, 1);
    const [, cue] = members[0].packets.findLast(([op]) => op === 80);
    assert.deepEqual(cue, Buffer.of(1, 145, 0, 3, 38, 0, 1, 0, 1, 255, 255));
    const ready = 451 + (slowed ? 105 : 55);
    advance(ready - 1);
    assert.deepEqual(poses(members[0]), [24]);
    move();
    assert.deepEqual(poses(members[0]), [24]);
    assert.deepEqual(poses(watch()), [24]);
    advance(ready);
    move();
    assert.equal(poses(members[0]).at(-1), 5);
    assert.equal(poses(watch())[0], 24);
    match.close();
  }
});

test('Shattered Plans seeded fleet turns reproduce the original Java client checksums', () => {
  const map = createShatteredMap(12345, 4, 2, 256);
  const game = newShatteredGame(map, [{accountName: 'A'}, {accountName: 'B'}], [0, 6, 0, 4, 0]);
  // Recorded by GameState.readMap, readTurnOrders, processTurn and computeChecksum in the Java client.
  assert.equal(shatteredChecksum(game), 338723052);
  const move = (source, target, quantity) => ({kind: 'move', source, target, quantity});
  const build = (target, quantity) => ({kind: 'build', target, quantity});
  const turns = [
    {orders: [move(16, 12, 15), move(17, 13, 15)], checksum: 340267771},
    {orders: [move(12, 9, 10), build(16, 1), move(13, 11, 8), build(17, 1)], checksum: 343368238},
    {orders: [move(16, 15, 8), move(17, 14, 9)], checksum: 344408040},
  ];
  for (const [turn, {orders, checksum}] of turns.entries()) {
    resolveShatteredTurn(game, orders, -85279242 + turn);
    assert.equal(shatteredChecksum(game), checksum);
  }
  const sixPlayers = Array.from({length: 6}, (_, seat) => ({accountName: `Player${seat}`}));
  for (const [mode, seed, capitals, checksum] of [
    [1, 12345, [0, 5, 33, 39, 67, 72], 1045383149],
    [3, 1509293716, [4, 10, 17, 35, 38, 51], 532727205],
  ]) {
    const seededMap = createShatteredMap(seed, 4, sixPlayers.length, 256, mode);
    assert.deepEqual(seededMap.capitals, capitals);
    assert.equal(shatteredChecksum(newShatteredGame(seededMap, sixPlayers, [0, 6, mode, 4, 0])), checksum);
  }
});

async function openShatteredTest(t) {
  const assets = process.env.FUNORB_PUBLIC_DIR;
  const game = loadCatalogGames(path.join(assets, 'game-catalog.json')).get('shatteredplans');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-shattered-plans-'));
  const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets, stateDirectory: directory,
    origins: [origin], rsaKey});
  t.after(async () => {
    await runtime.close();
    await fs.rm(directory, {recursive: true, force: true});
  });
  const listener = runtime.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const names = loadShatteredNameCount(path.join(assets, game.assetRoot));
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, ...shatteredServerLengths};
  const clientLengths = {...packets.CLIENT_PACKET_LENGTHS, ...shatteredClientLengths};
  async function join(id, native = false) {
    const stream = native ? net.createConnection(listener.address().port, '127.0.0.1')
      : createWebSocketStream(await open(url, game.internalName));
    t.after(() => stream.destroy());
    const client = await loginClient(stream, [14, 0], BigInt(id), serverLengths, clientLengths);
    client.send(9);
    await client.expect(14);
    return client;
  }
  return {join, names};
}

test('Shattered Plans plays simultaneous Conquest turns and shares spectators and rematches across transports', {
  timeout: 10000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const {join, names} = await openShatteredTest(t);
  const [host, guest, spectator] = [await join(1, true), await join(2), await join(3, true)];
  host.send(11, Buffer.of(4, 2, 132, 0, 6, 0, 4, 0)); // Tiny Conquest, 30 seconds, streamlined.
  const room = (await host.expect(10, packet => packet[0] === 4)).readUInt16BE(1);
  const roomAction = mode => Buffer.of(mode, room >>> 8, room & 255);
  guest.send(11, roomAction(8));
  await guest.expect(10, packet => packet[0] === 4);
  await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
  host.send(58);
  const opening = await host.expect(58);
  assert.deepEqual(opening.subarray(0, 13), Buffer.of(6, 0, 111, 0, 1, 0, 2, 0, 65, 0, 0, 66, 0));
  assert.equal((await guest.expect(58))[5], 1);
  const map = createShatteredMap(opening.readInt32BE(14), 4, 2, names);
  const initial = newShatteredGame(map, [{accountName: 'A'}, {accountName: 'B'}], [0, 6, 0, 4, 0]);
  for (const player of [host, guest]) {
    const first = await player.expect(66);
    assert.equal(first[0], 0);
    assert.equal(first.readUInt32BE(7), shatteredChecksum(initial));
  }
  const source = map.capitals[0];
  const target = map.systems[source].neighbors.find(id => map.systems[id].owner < 0);
  const move = {kind: 'move', source, target, quantity: 18};
  const bad = {kind: 'move', source: map.capitals[1], target, quantity: 10};
  const writeMove = ({source, target, quantity}) => Buffer.of(0, source, target, quantity >>> 8, quantity & 255);
  const endTurn = (player, orders, turn = 0) =>
    player.send(61, new packets.PacketBuilder().u8(turn).u32(shatteredOrderChecksum(orders)).finish());
  host.send(59, Buffer.concat([Buffer.of(0), writeMove(bad)]));
  endTurn(host, [bad]);
  assert.equal((await host.expect(72)).length, 0);
  host.send(60, Buffer.concat([Buffer.of(0), writeMove(move)]));
  endTurn(host, [move]);
  await host.expect(69, packet => packet[0] === 1);
  host.send(62, Buffer.of(0));
  await host.expect(69, packet => packet[0] === 2);
  endTurn(guest, []);
  await guest.expect(69, packet => packet[0] === 1);
  endTurn(host, [move]);

  assert.deepEqual(await host.expect(67), writeMove(move));
  assert.deepEqual(await guest.expect(67), writeMove(move));
  const turn = await host.expect(66);
  assert.deepEqual(await guest.expect(66), turn);
  assert.equal(turn[0], 1);
  resolveShatteredTurn(initial, [move], turn.readInt32BE(3));
  assert.equal(turn.readUInt32BE(7), shatteredChecksum(initial));

  spectator.send(11, roomAction(10));
  const replay = await spectator.expect(58);
  assert.equal(replay[5], 255);
  assert.equal(replay.readInt32BE(13), map.seed);
  assert.equal((await spectator.expect(66))[0], 1);
  spectator.send(64);
  endTurn(host, [], 1);
  await host.expect(69, packet => packet[0] === 1);
  guest.send(64);
  for (const player of [host, guest, spectator]) {
    assert.deepEqual(await player.expect(63), Buffer.of(2));
    assert.deepEqual(await player.expect(61), Buffer.of(0));
  }
  host.send(65);
  for (const player of [host, guest, spectator]) assert.deepEqual(await player.expect(64), Buffer.of(1));
  guest.send(65);
  for (const player of [host, guest, spectator]) assert.deepEqual(await player.expect(64), Buffer.of(3));
  await startFromRematchRoom(host, 60, 58);
  for (const [seat, player] of [host, guest, spectator].entries()) {
    assert.equal((await player.expect(58))[5], seat === 2 ? 255 : seat);
    assert.equal((await player.expect(66))[0], 0);
  }
});

test('Shattered Plans rates a Points draw at the score target and includes scores in late snapshots', {
  timeout: 10000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const {join} = await openShatteredTest(t);
  const players = [await join(1), await join(2, true)];
  const watcher = await join(3);
  for (const player of players) {
    player.send(11, Buffer.of(0));
    await player.expect(10, packet => packet[0] === 2);
    // Two players, spectators, no bots, 30 seconds, Points, tiny, streamlined.
    player.send(11, Buffer.of(2, 1, 0, 2, 0x01, 0x48, 0x30));
    await player.expect(10, packet => packet[0] === 3);
  }
  const [host, guest] = players;
  const room = (await host.expect(10, packet => packet[0] === 4)).readUInt16BE(1);
  for (const [seat, player] of players.entries()) {
    assert.deepEqual((await player.expect(58)).subarray(0, 7), Buffer.of(6, 0, 111, 2, 0, seat, 2));
    assert.equal((await player.expect(66))[0], 0);
  }
  for (let turn = 0; turn < 27; turn++) {
    const submission = new packets.PacketBuilder().u8(turn).u32(406213746).finish();
    for (const player of players) player.send(61, submission);
    for (const player of players) {
      assert.equal((await player.expect(67)).length, 0);
      assert.equal((await player.expect(66))[0], turn + 1);
    }
    if (turn === 9) {
      watcher.send(11, Buffer.of(10, room >>> 8, room & 255));
      const state = await watcher.expect(58);
      assert.equal(state[5], 255);
      assert.deepEqual(state.subarray(-14, -2),
        new packets.PacketBuilder().u32(80).u32(30).u32(30).finish());
      assert.equal((await watcher.expect(66))[0], 10);
    } else if (turn > 9) {
      assert.equal((await watcher.expect(66))[0], turn + 1);
    }
  }
  for (const player of [host, guest, watcher]) assert.deepEqual(await player.expect(61), Buffer.of(255));
  assert.deepEqual(await requestRankings(host, 10), [
    {name: null, wins: 0, draws: 1, losses: 0, rating: 1500},
    {name: 'B', wins: 0, draws: 1, losses: 0, rating: 1500},
  ]);
});

test('Shattered Plans Capture and Hold scores Sol and breaks a turn-20 tie in favor of its holder', () => {
  const map = createShatteredMap(12345, 4, 2, 256, 1);
  const game = newShatteredGame(map, [{accountName: 'A'}, {accountName: 'B'}], [0, 6, 1, 4, 0]);
  assert.equal(map.systems.length, 73);
  assert.deepEqual(map.capitals, [0, 72]);
  const sol = map.systems[SOL_SYSTEM];
  const neighbor = map.systems[sol.neighbors[0]];
  game.players[1].owned.push(neighbor.id);
  neighbor.owner = neighbor.lastOwner = 1;
  neighbor.garrison = 200;
  game.players[0].points = 1;
  game.turn = 18;
  resolveShatteredTurn(game, [], 11);
  assert.deepEqual(game.players.map(player => player.points), [1, 0]);
  assert.equal(shatteredObjectiveLeaders(game, [0, 1]), undefined);
  resolveShatteredTurn(game, [{kind: 'move', source: neighbor.id, target: sol.id, quantity: 150}], 12);
  assert.equal(sol.owner, 1);
  assert.deepEqual(game.players.map(player => player.points), [1, 1]);
  assert.deepEqual(shatteredObjectiveLeaders(game, [0, 1]), [1]);
});

test('Shattered Plans rates a Capture and Hold tie among the remaining players', {
  timeout: 10000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const {join} = await openShatteredTest(t);
  const players = [await join(1), await join(2, true), await join(3)];
  for (const player of players) {
    player.send(11, Buffer.of(0));
    await player.expect(10, packet => packet[0] === 2);
    // Three players, spectators, 30 seconds, Capture and Hold, streamlined.
    player.send(11, Buffer.of(2, 2, 0, 2, 0x01, 0x28, 0x30));
  }
  for (const [seat, player] of players.entries()) {
    const opening = await player.expect(58);
    assert.deepEqual(opening.subarray(0, 7), Buffer.of(6, 0, 111, 1, 0, seat, 3));
    assert.deepEqual(opening.subarray(-5, -2), Buffer.alloc(3));
    assert.equal((await player.expect(66))[0], 0);
  }
  players[2].send(64);
  for (const player of players) assert.deepEqual(await player.expect(63), Buffer.of(4));
  for (let turn = 0; turn < 20; turn++) {
    const submission = new packets.PacketBuilder().u8(turn).u32(406213746).finish();
    for (const player of players.slice(0, 2)) player.send(61, submission);
    for (const player of players) assert.equal((await player.expect(66))[0], turn + 1);
  }
  for (const player of players) assert.deepEqual(await player.expect(61), Buffer.of(255));
  const rankings = await requestRankings(players[0], 10);
  assert.deepEqual(rankings.map(({name, wins, draws, losses}) => [name, wins, draws, losses]), [
    [null, 0, 1, 0], ['B', 0, 1, 0], ['C', 0, 0, 1],
  ]);
});

test('Shattered Plans Derelicts replays gates and central net destruction for a late spectator', {
  timeout: 10000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const {join, names} = await openShatteredTest(t);
  const [host, guest, spectator] = [await join(1, true), await join(2), await join(3, true)];
  const options = [0, 6, 3, 4, 0];
  host.send(11, Buffer.of(4, 2, 132, ...options));
  const room = (await host.expect(10, packet => packet[0] === 4)).readUInt16BE(1);
  guest.send(11, Buffer.of(8, room >>> 8, room & 255));
  await guest.expect(10, packet => packet[0] === 4);
  await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
  host.send(58);
  const opening = await host.expect(58);
  assert.deepEqual(opening.subarray(0, 7), Buffer.of(6, 0, 111, 3, 1, 0, 2));
  await guest.expect(58);
  const map = createShatteredMap(opening.readInt32BE(14), 4, 2, names, 3);
  const game = newShatteredGame(map, [{accountName: 'A'}, {accountName: 'B'}], options);
  const central = map.systems.at(-1);
  assert.deepEqual(central.resources, [-5, -5, -5, -5]);
  assert.deepEqual(central.neighbors, []);
  for (const player of [host, guest]) assert.equal((await player.expect(66)).readUInt32BE(7), shatteredChecksum(game));

  async function advance(orders = []) {
    const bytes = writeShatteredOrders(orders);
    if (orders.length) {
      assert.equal(validShatteredOrders(game, 0, orders), true);
      host.send(59, Buffer.concat([Buffer.of(game.turn), bytes]));
    }
    for (const [seat, player] of [host, guest].entries()) {
      player.send(61, new packets.PacketBuilder().u8(game.turn).u32(shatteredOrderChecksum(seat ? [] : orders)).finish());
    }
    assert.deepEqual(await host.expect(67), bytes);
    assert.deepEqual(await guest.expect(67), bytes);
    const turn = await host.expect(66);
    assert.deepEqual(await guest.expect(66), turn);
    resolveShatteredTurn(game, orders, turn.readInt32BE(3));
    assert.equal(turn.readUInt32BE(7), shatteredChecksum(game));
    game.year = [...turn.subarray(11, 13)];
    return turn;
  }

  while ((game.players[0].research[2] < 5 || game.players[0].research[3] < 5) && game.turn < 100) await advance();
  const capital = map.capitals[0];
  const gate = {kind: 'project', type: 3, seat: 0, target: capital, source: central.id};
  const entryTurn = game.turn;
  const linked = await advance([gate]);
  const bomb = {kind: 'project', type: 2, seat: 0, target: central.id, source: null};
  const invade = {kind: 'move', source: capital, target: central.id, quantity: map.systems[capital].garrison - 5};
  const captured = await advance([bomb, invade]);
  assert.equal(central.net, false);
  assert.equal(central.owner, 0);
  assert.equal(game.players[0].points, 5);

  spectator.send(11, Buffer.of(10, room >>> 8, room & 255));
  const lastSnapshot = await spectator.expect(58);
  assert.equal(lastSnapshot[5], 255);
  assert.deepEqual(lastSnapshot.subarray(-4, -2), Buffer.of(0, 0));
  assert.equal((await spectator.expect(66))[0], entryTurn);
  assert.deepEqual(await spectator.expect(67), writeShatteredOrders([gate]));
  assert.deepEqual(await spectator.expect(66), linked);
  assert.deepEqual(await spectator.expect(67), writeShatteredOrders([bomb, invade]));
  assert.deepEqual(await spectator.expect(66), captured);
  assert.equal((await spectator.expect(66))[0], game.turn);

  for (let points = 10; points <= 50; points += 5) {
    assert.deepEqual(await advance(), await spectator.expect(66));
    assert.equal(game.players[0].points, points);
  }
  for (const player of [host, guest, spectator]) assert.deepEqual(await player.expect(61), Buffer.of(0));
});

test('Armies of Gielinor shares multiplayer rooms and admission across TCP and WebSockets', {
  timeout: 10000,
}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-armies-lobby-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'armiesofgielinor', js5GameId: 68, gamecrc: 1, assetRoot: '/assets/armiesofgielinor'};
  const assets = path.join(directory, game.assetRoot);
  await fs.mkdir(assets, {recursive: true});
  await fs.writeFile(path.join(assets, '255-255.bin'), Buffer.alloc(5));
  const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets: directory,
    stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const web = createWebSocketStream(await open(url, game.internalName));
  const native = net.createConnection(listener.address().port, '127.0.0.1');
  const observerStream = createWebSocketStream(await open(url, game.internalName));
  const uid = value => new packets.PacketBuilder().u64(value).finish();
  const update = (player, mode, predicate = () => true) =>
    player.expect(10, packet => packet[0] === mode && predicate(packet));
  function readChat(packet) {
    const channel = packet[0] & 127;
    const nameEnd = packet.indexOf(0, 11);
    const textStart = channel === 1 ? packet.indexOf(0, nameEnd + 3) + 1 : nameEnd + 1;
    return {channel, system: Boolean(packet[0] & 128), sender: packet.readBigUInt64BE(2),
      name: packet.toString('latin1', 11, nameEnd), text: huffman.decode(packet.subarray(textStart + 1), packet[textStart])};
  }
  async function enterLobby(stream, id) {
    const player = await loginClient(stream, [14, 0], BigInt(id));
    player.send(9);
    await player.expect(14);
    assert.deepEqual((await update(player, 23)).subarray(1), uid(player.playerId));
    return player;
  }
  try {
    const host = await enterLobby(web, 1);
    const guest = await enterLobby(native, 2);
    const observer = await enterLobby(observerStream, 3);
    await update(observer, 5, packet => packet.readBigUInt64BE(1) === host.playerId);
    guest.send(12, Buffer.of(0, 4, 0xe7, 0xbc)); // The captured Huffman encoding of "test".
    assert.deepEqual(readChat(await observer.expect(11)),
      {channel: 0, system: false, sender: guest.playerId, name: 'B', text: 'test'});
    const options = Buffer.of(2, 0, 0, 0, 0, 0);
    host.send(11, Buffer.concat([Buffer.of(4, 4, 128), options]), [1, 4]);
    const joined = await update(host, 4);
    const roomId = joined.subarray(1, 3);
    assert.notEqual(roomId.readUInt16BE(), 0);
    assert.deepEqual(joined.subarray(3, 12), Buffer.concat([Buffer.of(4, 0, 24), options]));
    assert.equal(joined.readBigUInt64BE(18), host.playerId);
    assert.deepEqual((await update(guest, 8)).subarray(1, 4), Buffer.concat([roomId, Buffer.of(1)]));

    const command = (player, action, target = roomId) => player.send(11, Buffer.concat([Buffer.of(action), target]));
    const guestId = uid(guest.playerId);
    command(guest, 8);
    assert.deepEqual((await update(guest, 12)).subarray(1), roomId);
    assert.deepEqual((await update(host, 16)).subarray(1), guestId);
    command(guest, 9);
    assert.deepEqual((await update(guest, 13)).subarray(1), Buffer.concat([roomId, Buffer.of(0)]));
    assert.deepEqual((await update(host, 17)).subarray(1), Buffer.concat([guestId, Buffer.of(0)]));
    command(guest, 8);
    await update(guest, 12);
    await update(host, 16);
    command(host, 6, guestId);
    assert.deepEqual((await update(guest, 4)).subarray(1, 3), roomId);
    await update(host, 18, packet => packet.readBigUInt64BE(1) === guest.playerId);
    await update(guest, 18, packet => packet.readBigUInt64BE(1) === host.playerId);
    host.send(12, Buffer.of(0, 4, 0xe7, 0xbc));
    assert.deepEqual(readChat(await guest.expect(11)),
      {channel: 1, system: false, sender: host.playerId, name: 'A', text: 'test'});

    command(observer, 11);
    const roster = await update(observer, 8, packet => (packet[6] & 2) !== 0);
    assert.equal(roster[3], 2);
    assert.equal(roster.subarray(27).toString('latin1'), 'A\0B\0');
    command(host, 7, guestId);
    assert.deepEqual(await update(guest, 1), Buffer.of(1));
    assert.deepEqual((await update(host, 19)).subarray(1, 9), guestId);
    command(host, 6, guestId);
    assert.deepEqual((await update(guest, 11)).subarray(1), roomId);
    assert.deepEqual((await update(host, 14)).subarray(1), guestId);
    command(guest, 8);
    await update(guest, 4);
    host.send(11, Buffer.concat([Buffer.of(5, 2, 68), options]));
    const settings = await update(guest, 20, packet => packet[1] === 2);
    assert.deepEqual(settings.subarray(1, 10), Buffer.concat([Buffer.of(2, 4, 136), options]));

    // At capacity, a third player stays eligible to join after a seat opens.
    command(observer, 8);
    observer.send(0);
    await observer.expect(0);
    command(guest, 9);
    await update(guest, 0);
    await update(observer, 8, packet => packet[3] === 1 && packet[5] === 4);
    command(observer, 8);
    await update(observer, 4);

    host.send(64);
    assert.deepEqual(readChat(await host.expect(11)),
      {channel: 1, system: true, sender: 0n, name: '', text: 'Battle maps are unavailable on this server.'});
    web.destroy();
    assert.deepEqual(await update(observer, 0), Buffer.of(0));
    assert.deepEqual((await update(observer, 9)).subarray(1, 3), roomId);
  } finally {
    web.destroy();
    native.destroy();
    observerStream.destroy();
  }
});

test('Armies of Gielinor starts shared battles from signed maps and persists rewards, purchases and spell use', {
  timeout: 10000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const assets = process.env.FUNORB_PUBLIC_DIR;
  const game = loadCatalogGames(path.join(assets, 'game-catalog.json')).get('armiesofgielinor');
  const maps = loadArmiesMaps(path.join(assets, game.assetRoot));
  assert.equal(maps.flat(2).length, 51);
  const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-armies-battle-'));
  t.after(() => fs.rm(stateDirectory, {recursive: true, force: true}));
  const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets, stateDirectory,
    origins: [origin], rsaKey});
  t.after(() => runtime.close());
  const listener = runtime.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const web = createWebSocketStream(await open(`http://127.0.0.1:${runtime.server.address().port}`, game.internalName));
  const native = net.createConnection(listener.address().port, '127.0.0.1');
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 66: 0, 67: 4, 68: -1, 69: -1, 77: -2, 80: -2};
  const clientLengths = {...packets.CLIENT_PACKET_LENGTHS, 65: -1};
  const login = (stream, id) => loginClient(stream, [14, 0], BigInt(id), serverLengths, clientLengths);
  try {
    const host = await login(web, 1);
    const guest = await login(native, 2);
    for (const player of [host, guest]) {
      player.send(9);
      await player.expect(14);
    }
    host.send(11, Buffer.of(4, 2, 132, 6, 0, 0, 0, 0, 0));
    const row = await guest.expect(10, packet => packet[0] === 8);
    guest.send(11, Buffer.of(8, row[1], row[2]));
    await guest.expect(10, packet => packet[0] === 4);
    host.send(64);
    const snapshots = [];
    for (const [seat, player] of [host, guest].entries()) {
      assert.deepEqual(await player.expect(64), Buffer.of(6, 0, 2, seat, 0, 65, 0, 0, 66, 0));
      const frame = await player.expect(77);
      const snapshot = frame.subarray(2);
      assert.equal(frame.readUInt16BE(), snapshot.length);
      assert.equal(snapshot.readUInt16BE(4), 15);
      assert.deepEqual(snapshot.subarray(30, 34), Buffer.of(128, 1, 0, 0));
      assert.equal(snapshot.readUInt32BE(38), seat === 0 ? 150 : 200);
      assert.equal(snapshot.readUInt16BE(51), 2);
      assert.deepEqual(await player.expect(67), Buffer.of(0, 0, 5, 220));
      snapshots.push(snapshot);
    }
    assert.deepEqual(snapshots[0].subarray(0, 38), snapshots[1].subarray(0, 38));
    assert.deepEqual(snapshots[0].subarray(42), snapshots[1].subarray(42));
    const map = maps[0][0][snapshots[0].readUInt32BE() % maps[0][0].length];
    const leader = map.units.find(unit => unit.owner === 0);
    const [x, y] = [leader.x, leader.y];
    const direction = [[1, 0], [0, -1], [0, 1], [-1, 0]].findIndex(([dx, dy]) => {
      const tileX = x + dx;
      const tileY = y + dy;
      return tileX >= 0 && tileX < map.width && tileY >= 0 && tileY < map.height &&
        [0, 1].includes(map.tiles[tileX + tileY * map.width].terrain) &&
        !map.units.some(unit => unit.x === tileX && unit.y === tileY);
    });
    assert.ok(direction >= 0);
    const move = Buffer.of(0, 1, x, y, direction);
    host.send(65, Buffer.concat([move, Buffer.of(0, 0)]), [1, 2, 4]);
    for (const player of [host, guest]) assert.deepEqual(await player.expect(68), move);
    guest.send(65, Buffer.of(64)); // Cannot end the host's turn.
    guest.send(0);
    await guest.expect(0);
    host.send(65, Buffer.of(64));
    for (const player of [host, guest]) {
      assert.deepEqual(await player.expect(67), Buffer.of(1, 1, 5, 220));
    }
    guest.send(73, Buffer.of(0, 0, 9), [1, 2]); // Original client's turn-intro acknowledgement.
    guest.send(74); // Combat-presentation start carries no body.
    guest.send(0);
    await guest.expect(0);
    for (let turn = 2; turn <= 6; turn++) {
      const active = turn % 2 === 0 ? guest : host;
      active.send(65, Buffer.of(64));
      for (const player of [host, guest]) assert.deepEqual(await player.expect(67), Buffer.of(turn % 2, turn, 5, 220));
    }
    guest.send(66);
    const starterPurchase = Buffer.of(0, 10);
    const wallet = payload => [payload.readUInt32BE(146), payload.readUInt32BE(164), payload.readUInt16BE(152)];
    for (const [seat, player] of [host, guest].entries()) {
      assert.deepEqual(await player.expect(73), Buffer.of(2));
      assert.deepEqual(wallet(await player.expect(80)), [seat === 0 ? 50 : 25, 0, 0]);
      assert.deepEqual(await player.expect(69), Buffer.of(1, 0, 1, 50, 0, 0, 25, 0, 0));
      player.send(68);
      assert.deepEqual(await player.expect(66), Buffer.alloc(0));
    }
    guest.send(70, starterPurchase);
    assert.deepEqual(wallet(await guest.expect(80)), [25, 0, 0]);
    for (let attempt = 0; attempt < 2; attempt++) {
      host.send(70, starterPurchase);
      assert.deepEqual(wallet(await host.expect(80)), [50, 50, deityStarterMasks[0]]);
    }
    const spellPurchase = Buffer.alloc(2);
    spellPurchase.writeUInt16BE(2037);
    for (let quantity = 1; quantity <= 2; quantity++) {
      guest.send(70, spellPurchase);
      const profile = await guest.expect(80);
      assert.deepEqual(wallet(profile), [25, 10 * quantity, 0]);
      assert.equal(profile[38], quantity);
    }
    const equipped = Buffer.alloc(10, 255);
    for (const offset of [0, 2, 4]) equipped.writeUInt16BE(37, offset);
    guest.send(76, equipped);
    guest.send(0);
    await guest.expect(0);
    host.send(11, Buffer.of(5, 2, 132, 6, 0, 0, 0, 0, 1));
    await host.expect(10, packet => packet[0] === 20 && packet[9] === 1);
    host.send(64);
    for (const [seat, player] of [host, guest].entries()) {
      assert.deepEqual(await player.expect(64), Buffer.of(6, 4, 2, seat, 0, 65, 0, 0, 66, 0));
      const snapshot = (await player.expect(77)).subarray(2);
      assert.deepEqual(snapshot.subarray(45, 55), seat === 0 ? Buffer.alloc(10, 255)
        : Buffer.of(0, 37, 0, 37, 255, 255, 255, 255, 255, 255));
      assert.equal(snapshot.readUInt16BE(55), 25);
      await player.expect(67);
    }
    for (let turn = 1; turn <= 5; turn++) {
      const active = turn % 2 === 0 ? guest : host;
      active.send(65, Buffer.of(64));
      for (const player of [host, guest]) assert.deepEqual(await player.expect(67), Buffer.of(turn % 2, turn, 5, 220));
    }
    for (let slot = 0; slot < 2; slot++) {
      if (slot) guest.send(65, Buffer.of(160, 0, 0, 37)); // This slot was already used.
      guest.send(65, Buffer.of(160, slot, 0, 37));
      assert.equal((await guest.expect(80))[38], 1 - slot);
      for (const player of [host, guest]) assert.deepEqual(await player.expect(68), Buffer.of(197, 16 | slot, 0, 37, 0, 0));
    }
    const profileStorage = JSON.parse(await fs.readFile(path.join(stateDirectory, 'armiesofgielinor.json'), 'utf8'));
    const profiles = new Map(profileStorage.profiles);
    const savedHost = JSON.parse(profiles.get('funorb.account.armiesofgielinor.a'));
    const savedGuest = JSON.parse(profiles.get('funorb.account.armiesofgielinor.b'));
    assert.deepEqual([savedHost.runeCredit, savedHost.runeDebit, savedHost.unlockMasks[1]], [50, 50, deityStarterMasks[0]]);
    assert.deepEqual([savedGuest.runeCredit, savedGuest.runeDebit, savedGuest.spellQuantities[37]], [25, 20, 0]);
  } finally {
    web.destroy();
    native.destroy();
  }
});

test('Armies of Gielinor accepts native god choices across TCP and WebSockets before starting the turn clock', {
  timeout: 10000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const assets = process.env.FUNORB_PUBLIC_DIR;
  const game = loadCatalogGames(path.join(assets, 'game-catalog.json')).get('armiesofgielinor');
  const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-armies-gods-'));
  const {storage} = openCatalogState(path.join(stateDirectory, 'armiesofgielinor.json'));
  const equippedSpells = [0, 37, 0, 41, 255, 255, 255, 255, 255, 255];
  const spellQuantities = Object.assign(Array(135).fill(0), {37: 1, 41: 1});
  storage.setItem('funorb.account.armiesofgielinor.a', JSON.stringify({
    unlockMasks: [0, ...deityStarterMasks.slice(0, 5), 0], equippedSpells, spellQuantities,
  }));
  storage.setItem('funorb.account.armiesofgielinor.b', JSON.stringify({
    unlockMasks: [0, ...deityStarterMasks.slice(0, 3), 0, 0, deityStarterMasks[5]],
  }));
  const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets, stateDirectory,
    origins: [origin], rsaKey});
  t.after(async () => {
    await runtime.close();
    await fs.rm(stateDirectory, {recursive: true, force: true});
  });
  const listener = runtime.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 64: -2, 65: -2, 66: 0, 67: 4, 68: -1, 69: -1,
    72: 1, 73: 1, 77: -2, 80: -2};
  const clientLengths = {...packets.CLIENT_PACKET_LENGTHS, 65: -1};
  async function join(id, native = false) {
    const stream = native ? net.createConnection(listener.address().port, '127.0.0.1')
      : createWebSocketStream(await open(url, game.internalName));
    t.after(() => stream.destroy());
    const peer = await loginClient(stream, [14, 0], BigInt(id), serverLengths, clientLengths);
    peer.send(9);
    await peer.expect(14);
    return peer;
  }
  const host = await join(1);
  const guest = await join(2, true);
  const spectator = await join(3);
  host.send(11, Buffer.of(4, 2, 132, 6, 0, 0, 0, 0, 1));
  const room = (await host.expect(10, packet => packet[0] === 4)).readUInt16BE(1);
  guest.send(11, Buffer.of(8, room >>> 8, room & 255));
  await guest.expect(10, packet => packet[0] === 4);
  host.send(64);
  for (const player of [host, guest]) {
    await player.expect(64);
    const snapshot = (await player.expect(77)).subarray(2);
    assert.deepEqual(snapshot.subarray(34, 38), Buffer.of(1, 240, 240, 240));
    assert.deepEqual(await player.expect(67), Buffer.of(0, 0, 0, 0));
  }
  spectator.send(11, Buffer.of(10, room >>> 8, room & 255));
  await spectator.expect(65);
  await spectator.expect(77);
  assert.deepEqual(await spectator.expect(67), Buffer.of(0, 0, 0, 0));

  guest.send(65, Buffer.of(133, 32), [1, 2, 3]); // Menaphite, Guthix, Saradomin.
  host.send(65, Buffer.of(64)); // Cannot end a turn during selection.
  host.send(65, Buffer.of(132, 33, 0)); // Unexpected trailing byte.
  host.send(65, Buffer.of(132, 36)); // Duplicated Bandos.
  host.send(65, Buffer.of(133, 33)); // Menaphite is locked for the host.
  host.send(0);
  await host.expect(0);
  host.send(65, Buffer.of(132, 33)); // Bandos, Guthix, Zamorak.
  const players = [host, guest, spectator];
  for (const player of players) assert.deepEqual(await player.expect(67), Buffer.of(0, 0, 5, 220));
  host.send(65, Buffer.of(128, 18)); // A second selection cannot restore Saradomin.
  for (let turn = 1; turn <= 4; turn++) {
    (turn % 2 ? host : guest).send(65, Buffer.of(64));
    for (const player of players) assert.deepEqual(await player.expect(67), Buffer.of(turn % 2, turn, 5, 220));
  }
  host.send(65, Buffer.of(160, 0, 0, 37));
  host.send(65, Buffer.of(160, 1, 0, 41));
  const profile = await host.expect(80);
  assert.equal(profile[38], 1);
  assert.equal(profile[42], 0);
  for (const player of players) assert.deepEqual(await player.expect(68), Buffer.of(197, 1, 0, 41, 0, 0));

  guest.send(66);
  for (const player of players) await player.expect(69);
  host.send(67);
  guest.send(67);
  await startFromRematchRoom(host, 66, 64);
  for (const [seat, player] of players.entries()) {
    await player.expect(player === spectator ? 65 : 64);
    const snapshot = (await player.expect(77)).subarray(2);
    if (seat < 2) assert.deepEqual(snapshot.subarray(34, 38), Buffer.of(1, 240, 240, 240));
    assert.deepEqual(await player.expect(67), Buffer.of(0, 0, 0, 0));
  }
  guest.send(66);
  for (const player of players) assert.deepEqual(await player.expect(69), Buffer.of(1, 0, 1, 0, 0, 0, 0, 0, 0));
});

test('Armies of Gielinor gives late spectators the current battlefield and keeps them through rematches', {
  timeout: 10000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const assets = process.env.FUNORB_PUBLIC_DIR;
  const game = loadCatalogGames(path.join(assets, 'game-catalog.json')).get('armiesofgielinor');
  const maps = loadArmiesMaps(path.join(assets, game.assetRoot));
  const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-armies-spectators-'));
  const runtime = createOnlineServer({catalog: new Map([[game.internalName, game]]), assets, stateDirectory,
    origins: [origin], rsaKey});
  t.after(async () => {
    await runtime.close();
    await fs.rm(stateDirectory, {recursive: true, force: true});
  });
  const listener = runtime.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 64: -2, 65: -2, 66: 0, 67: 4, 68: -1,
    69: -1, 72: 1, 73: 1, 76: 3, 77: -2};
  const clientLengths = {...packets.CLIENT_PACKET_LENGTHS, 65: -1, 67: 0};
  async function join(id, native = false) {
    const stream = native ? net.createConnection(listener.address().port, '127.0.0.1')
      : createWebSocketStream(await open(url, game.internalName));
    t.after(() => stream.destroy());
    const peer = await loginClient(stream, [14, 0], BigInt(id), serverLengths, clientLengths);
    peer.send(9);
    await peer.expect(14);
    return peer;
  }
  const host = await join(1, true);
  const guest = await join(2);
  const spectator = await join(3);
  host.send(11, Buffer.of(4, 2, 132, 6, 0, 0, 0, 0, 0));
  const room = (await host.expect(10, packet => packet[0] === 4)).readUInt16BE(1);
  guest.send(11, Buffer.of(8, room >>> 8, room & 255));
  await guest.expect(10, packet => packet[0] === 4);
  await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
  host.send(64);
  const hostHeader = await host.expect(64);
  const guestHeader = await guest.expect(64);
  const snapshot = (await host.expect(77)).subarray(2);
  await guest.expect(77);
  assert.deepEqual(await host.expect(67), Buffer.of(0, 0, 5, 220));
  await guest.expect(67);
  const map = maps[0][0][snapshot.readUInt32BE() % maps[0][0].length];
  const leader = map.units.find(unit => unit.owner === 0);
  const directions = [[1, 0], [0, -1], [0, 1], [-1, 0]];
  const direction = directions.findIndex(([dx, dy]) => {
    const x = leader.x + dx, y = leader.y + dy;
    return x >= 0 && x < map.width && y >= 0 && y < map.height &&
      [0, 1].includes(map.tiles[x + y * map.width].terrain) &&
      !map.units.some(unit => unit.x === x && unit.y === y);
  });
  assert.ok(direction >= 0);
  const move = Buffer.of(0, 1, leader.x, leader.y, direction);
  host.send(65, Buffer.concat([move, Buffer.of(0, 0)]));
  assert.deepEqual(await guest.expect(68), move);

  const watch = Buffer.of(10, room >>> 8, room & 255);
  spectator.send(11, watch);
  assert.deepEqual(await spectator.expect(65), Buffer.of(6, 0, 2, 255, 0, 65, 0, 0, 66, 0));
  const frame = await spectator.expect(77);
  const board = frame.subarray(2);
  assert.equal(frame.readUInt16BE(0), board.length);
  assert.deepEqual(board.subarray(0, 34), snapshot.subarray(0, 34));
  assert.deepEqual(board.subarray(34, 46), Buffer.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2));
  const unitRecord = [board.subarray(46, 60), board.subarray(60, 74)].find(unit => unit[3] >>> 5 === 0);
  const [dx, dy] = directions[direction];
  assert.deepEqual(unitRecord.subarray(0, 6), Buffer.of(leader.x + dx, leader.y + dy, 0, 0, 0, 13));
  const time = await spectator.expect(67);
  assert.deepEqual(time.subarray(0, 2), Buffer.of(0, 0));
  assert.ok(time.readUInt16BE(2) <= 1500);
  spectator.send(65, Buffer.of(64));
  spectator.send(0);
  await spectator.expect(0);
  host.send(65, Buffer.of(64));
  for (const player of [host, guest, spectator]) assert.deepEqual(await player.expect(67), Buffer.of(1, 1, 5, 220));

  spectator.send(11, Buffer.of(10, 0, 0));
  assert.equal((await spectator.expect(66)).length, 0);
  guest.send(66);
  const result = await host.expect(69);
  spectator.send(11, watch);
  await spectator.expect(65);
  const finished = (await spectator.expect(77)).subarray(2);
  assert.deepEqual(finished.subarray(32, 38), Buffer.of(1, 1, 0, 1, 0, 0));
  assert.deepEqual(await spectator.expect(67), Buffer.of(1, 1, 0, 0));
  assert.deepEqual(await spectator.expect(73), Buffer.of(2));
  assert.deepEqual(await spectator.expect(69), result);

  const everyone = [host, guest, spectator];
  spectator.send(67);
  host.send(67);
  for (const player of everyone) assert.deepEqual(await player.expect(72), Buffer.of(1));
  host.send(67);
  for (const player of everyone) assert.deepEqual(await player.expect(72), Buffer.of(0));
  guest.send(67);
  for (const player of everyone) assert.deepEqual(await player.expect(72), Buffer.of(2));
  host.send(67);
  for (const player of everyone) assert.deepEqual(await player.expect(72), Buffer.of(3));
  await startFromRematchRoom(host, 66, 64);
  assert.deepEqual(await host.expect(64), hostHeader);
  assert.deepEqual(await guest.expect(64), guestHeader);
  assert.deepEqual(await spectator.expect(65), Buffer.of(6, 0, 2, 255, 0, 65, 0, 0, 66, 0));
  const [nextHost, nextGuest, nextBoard] = await Promise.all(everyone.map(async player => (await player.expect(77)).subarray(2)));
  assert.deepEqual(nextBoard.subarray(0, 34), nextHost.subarray(0, 34));
  assert.deepEqual(nextBoard.subarray(0, 34), nextGuest.subarray(0, 34));
  assert.deepEqual(nextBoard.subarray(32, 46), Buffer.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2));
  const nextMap = maps[0][0][nextBoard.readUInt32BE() % maps[0][0].length];
  for (const [index, unit] of nextMap.units.filter(unit => unit.owner < 2).entries()) {
    assert.deepEqual(nextBoard.subarray(46 + index * 14, 52 + index * 14),
      Buffer.of(unit.x, unit.y, unit.type, unit.owner << 5, 0, 9));
  }
  for (const player of everyone) assert.deepEqual(await player.expect(67), Buffer.of(0, 0, 5, 220));
  host.send(65, Buffer.of(64));
  for (const player of everyone) assert.deepEqual(await player.expect(67), Buffer.of(1, 1, 5, 220));

  spectator.send(11, Buffer.of(10, 0, 0));
  await spectator.expect(66);
});

test('Armies of Gielinor matches rated teams and persists standings across a restart', {
  timeout: 10000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const assets = process.env.FUNORB_PUBLIC_DIR;
  const game = loadCatalogGames(path.join(assets, 'game-catalog.json')).get('armiesofgielinor');
  const catalog = new Map([[game.internalName, game]]);
  const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-armies-ratings-'));
  const runtime = createOnlineServer({catalog, assets, stateDirectory, origins: [origin], rsaKey});
  t.after(async () => {
    await runtime.close();
    await fs.rm(stateDirectory, {recursive: true, force: true});
  });
  const listener = runtime.createTcpListener(game.internalName);
  listener.listen(0, '127.0.0.1');
  runtime.server.listen(0, '127.0.0.1');
  await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
  const url = `http://127.0.0.1:${runtime.server.address().port}`;
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 64: -2, 66: 0, 67: 4, 69: -1, 72: 1, 73: 1, 77: -2};
  const clientLengths = {...packets.CLIENT_PACKET_LENGTHS, 66: 0, 67: 0};
  const lobbyUpdate = mode => packet => packet[0] === mode;
  const members = [];
  for (const id of [1n, 2n, 3n, 4n]) {
    const stream = (id & 1n) === 1n ? net.createConnection(listener.address().port, '127.0.0.1')
      : createWebSocketStream(await open(url, game.internalName));
    t.after(() => stream.destroy());
    const player = await loginClient(stream, [14, 0], id, serverLengths, clientLengths);
    player.send(9);
    await player.expect(14);
    assert.deepEqual(await player.expect(10, lobbyUpdate(22)), Buffer.of(22, 5, 220, 0));
    player.send(11, Buffer.of(0));
    assert.deepEqual(await player.expect(10, lobbyUpdate(2)), Buffer.of(2));
    members.push(player);
  }
  async function search(player, sizeBits) {
    // Four players, spectators, 30 seconds, regular length, Misthalin, teams and no trinkets.
    const options = Buffer.of(2, 0, 2, 0x40, 0x88 | sizeBits, 0x30, 0);
    player.send(11, Buffer.concat([Buffer.of(2), options]));
    assert.deepEqual(await player.expect(10, packet => [3, 4].includes(packet[0])), Buffer.concat([Buffer.of(3), options]));
  }
  // Epic cannot form a match from the bundled maps. Retrying with medium can.
  for (const player of members.slice(0, 3)) await search(player, 5);
  await search(members[3], 4);
  members[3].send(11, Buffer.of(3));
  assert.deepEqual(await members[3].expect(10, packet => [2, 4].includes(packet[0])), Buffer.of(2));
  await search(members[3], 1);
  for (const [seat, player] of members.entries()) {
    const room = await player.expect(10, lobbyUpdate(4));
    assert.equal(room[5] & 48, 48);
    assert.deepEqual(room.subarray(6, 12), Buffer.of(6, 1, 0, 0, 1, 0));
    assert.deepEqual((await player.expect(64)).subarray(0, 4), Buffer.of(6, 3, 4, seat));
    await player.expect(77);
    assert.deepEqual(await player.expect(67), Buffer.of(0, 0, 5, 220));
  }
  const result = Buffer.of(1, 0, 1, ...Buffer.alloc(12));
  members[1].send(66);
  assert.deepEqual(await members[0].expect(73), Buffer.of(2));
  members[3].send(66);
  for (const [seat, player] of members.entries()) {
    assert.deepEqual(await player.expect(10, lobbyUpdate(22)), Buffer.of(22, 5, seat & 1 ? 204 : 236, 1));
    assert.deepEqual(await player.expect(69), result);
  }
  for (const player of members) player.send(67);
  await startFromRematchRoom(members[0], 66, 64);
  for (const [seat, player] of members.entries()) {
    assert.deepEqual((await player.expect(64)).subarray(0, 4), Buffer.of(6, 2, 4, seat));
    await player.expect(77);
    await player.expect(67);
  }
  // The same side wins again, but the rematch does not count towards standings.
  members[1].send(66);
  members[3].send(66);
  assert.deepEqual(await members[0].expect(69), result);
  await runtime.close();
  const restarted = await start(t, catalog, assets, stateDirectory);
  const stream = createWebSocketStream(await open(restarted, game.internalName));
  t.after(() => stream.destroy());
  const winner = await loginClient(stream, [14, 0], 1n, serverLengths, clientLengths);
  const win = {wins: 1, draws: 0, losses: 0, rating: 1516};
  const loss = {wins: 0, draws: 0, losses: 1, rating: 1484};
  assert.deepEqual(await requestRankings(winner, 10), [
    {name: null, ...win}, {name: 'C', ...win}, {name: 'B', ...loss}, {name: 'D', ...loss},
  ]);
});

test('Armies of Gielinor validates move-and-attack, applies counters and waits for the combat acknowledgement', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const host = {accountName: 'A'};
  const guest = {accountName: 'B'};
  const spectator = {accountName: 'C'};
  const records = [];
  const map = {width: 6, height: 6, capacity: 2, tiles: Array.from({length: 36}, () => ({terrain: 0})),
    units: [{owner: 0, type: 0, x: 1, y: 1}, {owner: 1, type: 0, x: 3, y: 1}]};
  const battle = createArmiesBattle({members: [host, guest], options: [6, 0, 0, 0, 0, 0], maps: [[[map]]],
    send: (player, opcode, payload) => records.push({player, opcode, payload: Buffer.from(payload)}),
    loadoutFor: () => ({coat: Buffer.alloc(12), spells: Buffer.alloc(10, 255)})});
  t.after(() => battle.close());
  battle.start();
  records.length = 0;
  const action = (player, bytes) => battle.command(player, 65, Buffer.from(bytes));
  const ack = (player, id) => battle.command(player, 73, Buffer.of(id, 0, 2));
  const drain = (player, opcode) => records.filter(row => row.player === player && row.opcode === opcode).map(row => row.payload);

  action(guest, [96, 1, 1, 0, 0, 3, 1, 254, 0]); // Wrong turn.
  action(host, [96, 3, 2, 0, 1, 1, 1, 0, 1, 0]); // Invalid absolute target.
  assert.equal(records.length, 0);
  action(host, [96, 3, 1, 0, 1, 1, 1, 0, 1, 0]);
  assert.equal(battle.watch(spectator), true);
  assert.deepEqual(records.filter(row => row.player === spectator).map(row => row.opcode), [65, 77, 67, 76]);
  const [clock] = drain(spectator, 67);
  assert.deepEqual(clock.subarray(0, 2), Buffer.of(0, 0));
  assert.deepEqual(drain(spectator, 76), [Buffer.concat([Buffer.of(1), clock.subarray(2)])]);
  action(host, [64]); // Combat is still being presented.
  ack(guest, 1);
  ack(host, 0);
  battle.command(host, 74, Buffer.alloc(0));
  t.mock.timers.tick(13000); // The active client's presentation has its own deadline.
  for (const player of [host, guest]) {
    assert.deepEqual(drain(player, 68), [Buffer.of(0, 1, 1, 1, 0), Buffer.of(96, 0, 2, 1, 1, 0, 5, 2, 221, 1)]);
    assert.deepEqual(drain(player, 67), []);
  }
  ack(host, 1);
  assert.deepEqual(drain(host, 67)[0].subarray(0, 2), Buffer.of(0, 0));
  assert.deepEqual(drain(spectator, 67)[1], drain(host, 67)[0]);
  records.length = 0;
  action(host, [96, 3, 1, 0, 0, 2, 1, 1, 0]); // Already used the attack this turn.
  assert.equal(records.length, 0);
  action(host, [64]);
  action(guest, [0, 0, 3, 1, 255, 0]); // Standard client attack without a target prefix.
  assert.deepEqual(drain(host, 68), [Buffer.of(0, 0, 3, 1), Buffer.of(96, 0, 3, 1, 255, 0, 2, 3, 203, 2)]);
  battle.command(host, 74, Buffer.alloc(0)); // The observer cannot extend the attacker's deadline.
  t.mock.timers.tick(12000);
  ack(guest, 2); // A late acknowledgement never starts the clock twice.
  assert.equal(drain(host, 67).length, 2);
  action(guest, [64]);
  records.length = 0;
  action(host, [0, 0, 2, 1, 1, 0]);
  assert.deepEqual(drain(guest, 68), [Buffer.of(0, 0, 2, 1), Buffer.of(98, 0, 2, 1, 1, 0, 3, 0, 155, 3)]);
  assert.deepEqual(drain(guest, 69), []);
  ack(host, 3);
  for (const player of [host, guest]) {
    assert.deepEqual(drain(player, 73), [Buffer.of(2)]);
    assert.deepEqual(drain(player, 69), [Buffer.of(1, 0, 1, 0, 0, 0, 0, 0, 0)]);
  }
});

test('Armies of Gielinor resets interrupted captures and awards victory for collected structure mana', t => {
  const host = {accountName: 'A'};
  const guest = {accountName: 'B'};
  const spectator = {accountName: 'C'};
  const members = [host, guest];
  const records = [];
  const map = {width: 7, height: 3, capacity: 2, tiles: Array.from({length: 21}, () => ({terrain: 0, owner: -1})),
    units: [{owner: 0, type: 0, x: 1, y: 1}, {owner: 1, type: 0, x: 5, y: 1}]};
  const city = map.tiles[9];
  city.terrain = 9;
  const battle = createArmiesBattle({members, options: [6, 0, 0, 0, 0, 0], maps: [[[map]]],
    send: (player, opcode, payload) => records.push({player, opcode, payload: Buffer.from(payload)}),
    loadoutFor: () => ({coat: Buffer.alloc(12), spells: Buffer.alloc(10, 255)})});
  t.after(() => battle.close());
  battle.start();
  records.length = 0;
  const move = (x, direction) => battle.command(host, 65, Buffer.of(0, 1, x, 1, direction, 0, 0));
  const endTurn = player => battle.command(player, 65, Buffer.of(64));
  const round = () => { endTurn(host); endTurn(guest); };
  const captures = () => records.filter(({opcode, payload}) => opcode === 68 && payload[0] >>> 5 === 5);
  const results = () => records.filter(({opcode}) => opcode === 69);

  move(1, 0); // Stand on the 15-resistance city before the next turn.
  round();
  assert.equal(captures().length, 0);
  battle.watch(spectator);
  const tileSnapshot = () => records.filter(row => row.player === spectator && row.opcode === 77).at(-1).payload.subarray(44);
  assert.deepEqual(tileSnapshot().subarray(0, 7), Buffer.of(0, 1, 137, 4, 5, 0, 2));
  battle.unwatch(spectator);
  move(2, 3); // Leaving the city restores resistance.
  round();
  move(1, 0);
  round();
  assert.equal(captures().length, 0);
  round();
  assert.equal(captures().length, 2);
  for (const [index, player] of members.entries()) {
    const event = captures()[index];
    assert.equal(event.player, player);
    assert.deepEqual(event.payload, Buffer.of(160, 2, 1));
    const preceding = records.slice(0, records.indexOf(event)).filter(row => row.player === player).at(-1);
    assert.equal(preceding.opcode, 67);
    assert.deepEqual(preceding.payload.subarray(0, 2), Buffer.of(0, 8));
  }
  assert.equal(city.owner, -1, 'captures must never mutate the reusable map');
  battle.watch(spectator);
  assert.deepEqual(tileSnapshot().subarray(0, 7), Buffer.of(0, 1, 137, 16, 0, 0, 2));
  battle.unwatch(spectator);

  // The city produces 75 mana per turn. Its one-structure map has a target of 500.
  for (let turn = 0; turn < 6; turn++) round();
  assert.equal(results().length, 0);
  round();
  assert.equal(results().length, 0, 'income at turn start does not skip the active turn');
  endTurn(host);
  assert.deepEqual(results().map(({player, payload}) => [player, [...payload.subarray(0, 3)]]),
    [[host, [1, 0, 1]], [guest, [1, 0, 1]]]);
  assert.equal(captures().length, 2, 'an allied city is not captured again');
});

test('Armies of Gielinor ranks surviving players by collected mana at the turn limit', t => {
  const host = {accountName: 'A'};
  const guest = {accountName: 'B'};
  const results = [];
  const map = {width: 6, height: 3, capacity: 2, tiles: Array.from({length: 18}, () => ({terrain: 0})),
    units: [{owner: 0, type: 0, x: 1, y: 1}, {owner: 1, type: 0, x: 4, y: 1}]};
  map.tiles[9].terrain = 8; // Only the guest occupies and captures this village.
  const battle = createArmiesBattle({members: [host, guest], options: [6, 0, 0, 0, 0, 0], maps: [[[map]]],
    send: (player, opcode, payload) => { if (opcode === 69) results.push({player, payload}); },
    loadoutFor: () => ({coat: Buffer.alloc(12), spells: Buffer.alloc(10, 255)})});
  t.after(() => battle.close());
  battle.start();
  const endTurn = player => battle.command(player, 65, Buffer.of(64));
  endTurn(host);
  battle.command(guest, 65, Buffer.of(0, 1, 4, 1, 3, 0, 0));
  endTurn(guest);
  for (let round = 1; round < 14; round++) { endTurn(host); endTurn(guest); }
  endTurn(host);
  assert.equal(results.length, 0);
  endTurn(guest);
  assert.deepEqual(results.map(({player, payload}) => [player, [...payload.subarray(0, 3)]]),
    [[host, [1, 1, 0]], [guest, [1, 1, 0]]]);
});

test('Armies of Gielinor summons neutral troops using mana and favour and validates their actions', t => {
  const host = {accountName: 'A'};
  const guest = {accountName: 'B'};
  const events = [];
  const map = {width: 9, height: 5, capacity: 2, tiles: Array.from({length: 45}, () => ({terrain: 0})),
    units: [{owner: 0, type: 0, x: 0, y: 1}, {owner: 1, type: 0, x: 6, y: 1}]};
  for (const [x, y, owner] of [[2, 1, 0], [1, 3, 0], [1, 4, 0], [7, 3, 1]]) {
    map.tiles[x + y * map.width] = {terrain: 7, owner};
  }
  map.tiles[5 + 2 * map.width].terrain = 2;
  const battle = createArmiesBattle({members: [host, guest], options: [6, 0, 0, 0, 0, 0], maps: [[[map]]],
    send: (player, opcode, payload) => { if (opcode === 68) events.push([player, [...payload]]); },
    loadoutFor: () => ({coat: Buffer.alloc(12), spells: Buffer.alloc(10, 255)})});
  t.after(() => battle.close());
  battle.start();
  const action = (player, ...payload) => battle.command(player, 65, Buffer.from(payload));
  const round = () => { action(host, 64); action(guest, 64); };
  const summon = type => action(host, 32, type, 2, 1);
  const expectEvents = (...payloads) => {
    assert.deepEqual(events.splice(0), payloads.flatMap(payload => [[host, payload], [guest, payload]]));
  };

  action(guest, 32, 0, 7, 3); // Wrong turn.
  action(host, 32, 0, 7, 3); // Enemy portal.
  action(host, 32, 0, 1, 1); // Ordinary terrain.
  summon(3); // Insufficient favour even though the player has 125 mana.
  summon(8); // Unavailable deity troop.
  expectEvents();
  summon(0);
  summon(0); // Occupied portal.
  action(host, 0, 1, 2, 1, 1, 0, 0);
  summon(2); // Favour increased, but only 100 mana remains.
  expectEvents([32, 0, 0, 2, 1], [0, 1, 2, 1, 1]);

  round();
  summon(2);
  action(host, 0, 1, 2, 1, 0, 0, 0);
  expectEvents([32, 2, 0, 2, 1], [0, 1, 2, 1, 0]);
  round();
  summon(3);
  expectEvents([32, 3, 0, 2, 1]);
  action(host, 0, 3, 2, 1, 2, 2, 255); // Mountain blocks the shot and the path is left unspent.
  expectEvents();
  action(host, 0, 6, 2, 1, 130, 0, 0, 254); // Move south around it and shoot from range two.
  expectEvents([0, 6, 2, 1, 130, 0], [96, 0, 6, 3, 0, 254, 3, 0, 213, 1]);
  battle.command(host, 73, Buffer.of(1, 0, 3));
  action(host, 0, 0, 6, 3, 0, 254);
  expectEvents();

  round(); round();
  summon(5);
  action(host, 0, 1, 2, 1, 2, 0, 0);
  expectEvents([32, 5, 0, 2, 1], [0, 1, 2, 1, 2]);
  round(); round();
  summon(7);
  action(host, 98, 2, 1, 0); // Cannot deploy on top of a portal.
  action(host, 0, 1, 2, 1, 3, 0, 0);
  action(host, 98, 1, 1, 0); // Cannot deploy in the same turn as a move.
  expectEvents([32, 7, 0, 2, 1], [0, 1, 2, 1, 3]);
  round();
  action(host, 98, 1, 1, 9); // Invalid deity.
  action(host, 98, 1, 1, 0);
  action(host, 0, 1, 0, 1, 0, 0, 0); // The deployed unit has vacated the tile.
  expectEvents([194, 1, 1, 0], [0, 1, 0, 1, 0]);
});

test('Armies of Gielinor enforces deity unlocks, shrine alignment and mana when summoning', t => {
  const host = {accountName: 'A'};
  const guest = {accountName: 'B'};
  const events = [];
  const map = {width: 7, height: 3, capacity: 2, tiles: Array.from({length: 21}, () => ({terrain: 0})),
    units: [{owner: 0, type: 0, x: 1, y: 1}, {owner: 1, type: 0, x: 6, y: 1}]};
  map.tiles[9] = {terrain: 7, owner: 0};
  map.tiles[12] = {terrain: 7, owner: 1};
  map.tiles[16] = {terrain: 11, owner: 0, godId: 0, godFavour: 1};
  map.tiles[17] = {terrain: 11, owner: 0, godId: 1, godFavour: 1};
  const battle = createArmiesBattle({members: [host, guest], options: [6, 0, 0, 0, 0, 0], maps: [[[map]]],
    send: (player, opcode, payload) => { if (opcode === 68 && player === guest) events.push([...payload]); },
    loadoutFor: player => ({coat: Buffer.alloc(12), spells: Buffer.alloc(10, 255),
      unlockMasks: player === host ? [0, deityStarterMasks[0]] : []})});
  t.after(() => battle.close());
  battle.start();
  const action = (player, ...payload) => battle.command(player, 65, Buffer.from(payload));

  action(host, 32, 19, 2, 1); // The profile lacks a Zamorak unlock.
  action(host, 32, 8, 3, 2); // Saradomin troops cannot use a Zamorak shrine.
  action(host, 32, 0, 2, 2); // Neutral troops cannot use a deity shrine.
  assert.deepEqual(events, []);
  action(host, 32, 8, 2, 2);
  action(host, 32, 8, 2, 1); // The remaining mana cannot pay for another troop.
  action(host, 64);
  action(guest, 32, 8, 5, 1); // A second player cannot use the host's unlocks.
  action(guest, 64);
  action(host, 32, 8, 2, 1); // Portal income restores the required mana.
  assert.deepEqual(events, [[32, 8, 0, 2, 2], [32, 8, 0, 2, 1]]);
  action(host, 0, 1, 2, 1, 0, 0, 0); // Free the permanent portal.
  for (let round = 0; round < 5; round++) {
    action(host, 64);
    action(guest, 64);
  }
  action(host, 32, 2, 2, 1); // Deity favour at the portal also raised neutral favour.
  assert.deepEqual(events.at(-1), [32, 2, 0, 2, 1]);
});

test('Armies of Gielinor deploys the Dwarf cannon as a stationary ranged unit for players and spectators', t => {
  const [host, guest, spectator] = ['A', 'B', 'C'].map(accountName => ({accountName, packets: []}));
  const map = {width: 12, height: 5, capacity: 2, tiles: Array.from({length: 60}, () => ({terrain: 0})),
    units: [{owner: 0, type: 0, x: 0, y: 0}, {owner: 1, type: 0, x: 8, y: 2}]};
  map.tiles[27] = {terrain: 11, owner: 0, godId: 2, godFavour: 3};
  for (const index of [48, 49, 50]) map.tiles[index] = {terrain: 7, owner: 0};
  const battle = createArmiesBattle({members: [host, guest], options: [6, 0, 0, 0, 0, 0], maps: [[[map]]],
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    loadoutFor: player => ({coat: Buffer.alloc(12), spells: Buffer.alloc(10, 255),
      unlockMasks: player === host ? [0, 0, 0, 65535] : []})});
  t.after(() => battle.close());
  const action = (player, ...payload) => battle.command(player, 65, Buffer.from(payload));
  const events = player => player.packets.filter(([opcode]) => opcode === 68).map(([, packet]) => [...packet]);
  function nextRound() {
    action(host, 64);
    action(guest, 64);
  }
  battle.start();
  nextRound();
  action(host, 32, 34, 3, 2);
  action(host, 97, 3, 2); // Cannot deploy on a shrine.
  action(host, 0, 1, 3, 2, 0, 0, 0);
  action(host, 97, 4, 2); // A unit that moved this turn cannot deploy.
  assert.deepEqual(events(guest), [[32, 34, 0, 3, 2], [0, 1, 3, 2, 0]]);
  nextRound();
  action(host, 97, 4, 2);
  action(host, 97, 4, 2);
  action(host, 64);
  action(guest, 0, 3, 8, 2, 63, 0, 0); // Three steps west.
  action(guest, 64);
  action(host, 0, 1, 4, 2, 3, 0, 0); // The cannon stays immobile next turn.
  action(host, 0, 0, 4, 2, 1, 0); // Cannot fire at the adjacent enemy.
  assert.deepEqual(events(guest).slice(2), [[193, 4, 2], [0, 3, 8, 2, 63]]);
  assert.equal(battle.watch(spectator), true);
  const record = spectator.packets.find(([opcode]) => opcode === 77)[1].subarray(-14, -6);
  assert.deepEqual(record, Buffer.of(4, 2, 34, 0, 0, 13, 20, 20));
  action(host, 64);
  action(guest, 0, 3, 5, 2, 0, 0, 0);
  action(guest, 64);
  action(host, 0, 0, 4, 2, 4, 0);
  assert.deepEqual(events(host).at(-1), [98, 0, 4, 2, 4, 0, 18, 0, 221, 1]);
  assert.deepEqual(events(spectator).at(-1), events(host).at(-1));
});

test('Armies of Gielinor grows Jade Vines into empty tiles and applies their mana upkeep', t => {
  const [host, guest, spectator] = ['A', 'B', 'C'].map(accountName => ({accountName, packets: []}));
  const map = {width: 8, height: 5, capacity: 2, tiles: Array.from({length: 40}, () => ({terrain: 0})),
    units: [{owner: 0, type: 0, x: 0, y: 0}, {owner: 1, type: 0, x: 7, y: 4}]};
  map.tiles[19] = {terrain: 11, owner: 0, godId: 2, godFavour: 4};
  map.tiles[11].terrain = 2;
  map.tiles[18].terrain = 6;
  const battle = createArmiesBattle({members: [host, guest], options: [6, 0, 0, 0, 0, 0], maps: [[[map]]],
    send(player, opcode, packet) { player.packets.push([opcode, packet]); },
    loadoutFor: player => ({coat: Buffer.alloc(12), spells: Buffer.alloc(10, 255),
      unlockMasks: player === host ? [0, 0, 0, 65535] : []})});
  t.after(() => battle.close());
  const action = (player, ...payload) => battle.command(player, 65, Buffer.from(payload));
  const events = player => player.packets.filter(([opcode]) => opcode === 68).map(([, packet]) => [...packet]);
  function nextRound() {
    action(host, 64);
    action(guest, 64);
  }
  battle.start();
  action(host, 32, 39, 3, 2);
  action(host, 0, 1, 3, 2, 1, 0, 0); // Mountain.
  action(host, 0, 1, 3, 2, 3, 0, 0); // Sea.
  action(host, 0, 2, 3, 2, 0, 0, 0); // Can only spread one tile.
  action(host, 0, 1, 3, 2, 0, 0, 0);
  action(host, 0, 1, 4, 2, 0, 0, 0); // A new vine has spent its movement.
  assert.deepEqual(events(guest), [[32, 39, 0, 3, 2], [207, 4, 2, 3, 2, 5, 0]]);
  assert.equal(battle.watch(spectator), true);
  const child = spectator.packets.find(([opcode]) => opcode === 77)[1].subarray(-14, -6);
  assert.deepEqual(child, Buffer.of(4, 2, 39, 0, 0, 5, 5, 5));
  nextRound();
  action(host, 0, 1, 3, 2, 0, 0, 0); // Occupied by the first clone.
  action(host, 0, 1, 3, 2, 2, 0, 0);
  action(host, 0, 1, 4, 2, 0, 0, 0);
  nextRound();
  assert.deepEqual(events(spectator), [[207, 3, 3, 3, 2, 5, 0], [207, 5, 2, 4, 2, 5, 0], [199, 3, 2]]);
  action(host, 32, 39, 3, 2); // The shrine is empty, but upkeep has exhausted mana.
  action(host, 97, 4, 2);
  assert.deepEqual(events(spectator).slice(3), [[199, 4, 2]]);
  assert.deepEqual(events(guest).slice(2), events(spectator));
});

test('Armies of Gielinor requires two completed turns and enforces the total rune cap for favour spells', t => {
  const host = {accountName: 'A'};
  const guest = {accountName: 'B'};
  const events = [];
  const spent = [];
  const map = {width: 7, height: 3, capacity: 2, tiles: Array.from({length: 21}, () => ({terrain: 0})),
    units: [{owner: 0, type: 0, x: 1, y: 1}, {owner: 1, type: 0, x: 6, y: 1}]};
  const equipped = Buffer.of(0, 37, 0, 37, 0, 37, 0, 40, 255, 255);
  const quantities = Object.assign(Array(135).fill(0), {37: 3, 40: 1});
  const battle = createArmiesBattle({members: [host, guest], options: [6, 0, 0, 0, 0, 1], maps: [[[map]]],
    send: (player, opcode, payload) => { if (opcode === 68 && player === guest) events.push([...payload]); },
    loadoutFor: () => ({coat: Buffer.alloc(12), spells: equipped, spellQuantities: quantities}),
    consumeSpell: (player, id) => { spent.push([player, id]); return true; }});
  t.after(() => battle.close());
  battle.start();
  const cast = (player, slot, id = 37) => battle.command(player, 65, Buffer.of(160, slot, 0, id));

  cast(host, 0);
  for (let turn = 0; turn < 2; turn++) {
    battle.command(host, 65, Buffer.of(64));
    battle.command(guest, 65, Buffer.of(64));
  }
  cast(guest, 0);
  cast(host, 3, 40); // This deity has zero favour in the opening selection.
  cast(host, 0);
  cast(host, 1);
  cast(host, 2); // This would exceed the 25-rune cap.
  assert.deepEqual(spent, [[host, 37], [host, 37]]);
  assert.deepEqual(events, [[197, 0, 0, 37, 0, 0], [197, 1, 0, 37, 0, 0]]);
});

test('Armies of Gielinor lets a player recover after losing their last unit when they still hold a portal', t => {
  const host = {accountName: 'A'};
  const guest = {accountName: 'B'};
  const packets = [];
  const map = {width: 7, height: 3, capacity: 2, tiles: Array.from({length: 21}, () => ({terrain: 0})),
    units: [{owner: 0, type: 0, x: 1, y: 1}, {owner: 1, type: 0, x: 2, y: 1}]};
  map.tiles[12] = {terrain: 7, owner: 1};
  const battle = createArmiesBattle({members: [host, guest], options: [6, 0, 0, 0, 0, 0], maps: [[[map]]],
    send: (player, opcode, payload) => { if (player === guest) packets.push([opcode, [...payload]]); },
    loadoutFor: () => ({coat: Buffer.alloc(12), spells: Buffer.alloc(10, 255)})});
  t.after(() => battle.close());
  battle.start();
  const action = (player, ...payload) => battle.command(player, 65, Buffer.from(payload));
  for (let attack = 1; attack <= 3; attack++) {
    action(host, 0, 0, 1, 1, 1, 0);
    battle.command(host, 73, Buffer.of(attack, 0, 1));
    action(host, 64);
    if (attack !== 3) action(guest, 64);
  }
  assert.ok(packets.some(([opcode, payload]) => opcode === 68 && payload[0] === 98));
  assert.ok(packets.every(([opcode]) => opcode !== 69 && opcode !== 73));
  action(guest, 32, 0, 5, 1);
  assert.deepEqual(packets.at(-1), [68, [32, 0, 32, 5, 1]]);
});

test('Armies of Gielinor restores campaign progress and chunked quicksaves across transports and restart', {
  timeout: 10000,
}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-armies-profile-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const game = {internalName: 'armiesofgielinor', js5GameId: 68, gamecrc: 1, assetRoot: '/assets/armiesofgielinor'};
  const catalog = new Map([[game.internalName, game]]);
  const assets = path.join(directory, game.assetRoot);
  await fs.mkdir(assets, {recursive: true});
  await fs.writeFile(path.join(assets, '255-255.bin'), Buffer.alloc(5));
  const stateDirectory = path.join(directory, 'state');
  const serverLengths = {...packets.SERVER_PACKET_LENGTHS, 75: 12, 80: -2, 81: -1, 82: -2};
  const login = (stream, id) => loginClient(stream, [14, 0], BigInt(id), serverLengths, {80: -2});

  const emptyProfile = Buffer.alloc(174);
  emptyProfile[0] = 9;
  emptyProfile.fill(255, 136, 146);
  const equipped = Buffer.of(0, 9, 0, 24, 255, 255, 255, 255, 255, 255);
  const coat = Buffer.of(1, 0, 255, 0, 255, 0, 0, 0, 255, 0, 0, 0);
  const saveHeader = Buffer.of(0, 4, 0, 18, 0, 1, 2, 0, 0, 0, 32, 0, 0, 0, 23, 0, 0, 0, 39, 16);
  const snapshot = Buffer.from(Array.from({length: 10000}, (_, index) => (index * 17) & 255));
  const save = Buffer.concat([saveHeader, snapshot]);
  function result(campaign, mission, score, turns, damage) {
    const payload = Buffer.alloc(25);
    payload[0] = campaign;
    payload[1] = mission;
    payload.writeUInt16BE(score, 2);
    payload.writeUInt16BE(turns, 4);
    payload.writeUInt16BE(damage, 6);
    payload[8] = 1;
    return payload;
  }
  async function checkProfile(player, expectedProfile, expectedSave) {
    player.send(75);
    assert.deepEqual(await player.expect(80), expectedProfile);
    if (!expectedSave) {
      assert.deepEqual(await player.expect(81), Buffer.of(0));
      return;
    }
    assert.deepEqual(await player.expect(81), Buffer.concat([Buffer.of(1), saveHeader]));
    const chunks = [];
    for (let received = 0; received < snapshot.length;) {
      const chunk = await player.expect(82);
      assert.ok(chunk.length > 0 && chunk.length <= 5000);
      received += chunk.length;
      chunks.push(chunk);
    }
    assert.deepEqual(Buffer.concat(chunks), snapshot);
  }
  const updatedProfile = Buffer.concat([emptyProfile.subarray(0, 172),
    Buffer.of(0, 5, 4, 0, 7, 0, 18, 255, 1, 0, 9, 0, 31, 255)]);
  equipped.copy(updatedProfile, 136);
  for (const restored of [false, true]) {
    const runtime = createOnlineServer({catalog, assets: directory, stateDirectory, origins: [origin], rsaKey});
    const listener = runtime.createTcpListener(game.internalName);
    listener.listen(0, '127.0.0.1');
    runtime.server.listen(0, '127.0.0.1');
    await Promise.all([once(listener, 'listening'), once(runtime.server, 'listening')]);
    const url = `http://127.0.0.1:${runtime.server.address().port}`;
    const web = createWebSocketStream(await open(url, game.internalName));
    const native = net.createConnection(listener.address().port, '127.0.0.1');
    try {
      const owner = await login(restored ? native : web, 1);
      const other = await login(restored ? web : native, 2);
      await checkProfile(other, emptyProfile, false);
      if (!restored) {
        await checkProfile(owner, emptyProfile, false);
        owner.send(71, coat);
        owner.send(76, equipped);
        owner.send(79, result(0, 4, 970, 7, 18));
        owner.send(79, result(2, 1, 1100, 9, 31));
        owner.send(79, result(0, 4, 600, 19, 30)); // Keep the better result.
        owner.send(79, result(3, 0, 1400, 1, 1)); // The client has three campaign slots.
        owner.send(80, save, [1, 2, 17, 1000]);
        owner.send(80, save.subarray(0, 200)); // A complete packet with an inconsistent snapshot length.
      }
      owner.send(69);
      assert.deepEqual(await owner.expect(75), coat);
      await checkProfile(owner, updatedProfile, true);
      if (restored) {
        owner.send(81);
        owner.send(79, result(2, 1, 1, 65535, 65535));
        const clearedProfile = Buffer.concat([updatedProfile.subarray(0, 172), Buffer.of(0, 1, 4, 0, 7, 0, 18, 255)]);
        await checkProfile(owner, clearedProfile, false);
      }
    } finally {
      web.destroy();
      native.destroy();
      await runtime.close();
    }
  }
});

test('catalog games share per-board rankings across TCP, WebSockets and restart', {timeout: 30000}, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-online-rankings-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const boards = [['36cardtrick', 8, 7], ['aceofskies', 1, 18], ['bouncedown', 13, 3], ['confined', 0, 20],
    ['crazycrystals', 1, 15],
    ['drphlogistonsavestheearth', 21, 4], ['fleacircus', 40, 22], ['geoblox', 22, 1],
    ['holdtheline', 35, 8, 5], ['hostilespawn_vengeance', 3, 23], ['minerdisturbance', 6, 5], ['monkeypuzzle2', 41, 24],
    ['lexicominos', 9, 2], ['orbdefence', 0, 60], ['pixelate', 0, 55], ['pool', 1, 61],
    ['solknight', 15, 16], ['starcannon', 1, 9], ['stellarshard', 5, 10],
    ['sumoblitz', 0, 100, 2], ['terraphoenix', 23, 26], ['tombracer', 8, 81], ['torchallenge', 31, 39],
    ['torquing', 11, 11], ['trackcontroller', 10, 12], ['transmogrify', 29, 13],
    ['vertigo2', 0, 64], ['wizardrun', 2, 6], ['zombiedawn', 42, 41]];
  const catalog = new Map(boards.map(([slug, , js5GameId]) => [slug, {internalName: slug, js5GameId,
    gamecrc: 1, assetRoot: `/assets/${slug}`}]));
  for (const game of catalog.values()) {
    const assets = path.join(directory, game.assetRoot);
    await fs.mkdir(assets, {recursive: true});
    await fs.writeFile(path.join(assets, '255-255.bin'), Buffer.alloc(5));
  }
  async function submit(player, board, sequence, values, invalidCrc = false) {
    const crcOffset = 24 + 4 * values.length;
    const payload = Buffer.alloc(crcOffset + 4);
    payload[0] = 1;
    payload.writeUInt16BE(sequence, 1);
    payload.writeUInt16BE(board, 3);
    payload.writeUInt16BE(board ^ 65535, 5);
    payload[23] = values.length;
    for (const [column, value] of values.entries()) payload.writeInt32BE(value, 24 + column * 4);
    payload.writeUInt32BE(invalidCrc ? 0 : accountRecordCrc(payload.subarray(0, crcOffset)), crcOffset);
    player.send(3, Buffer.concat([Buffer.of(payload.length), payload]));
    const ack = await player.expect(2);
    assert.equal(ack.length, 11);
    assert.equal(ack[0], 1);
    assert.equal(ack.readUInt16BE(1), sequence);
    return ack.readBigUInt64BE(3);
  }
  async function query(player, board, rows, columns) {
    player.send(3, Buffer.of(5, 0, board >>> 8, board & 255, rows, columns));
    const table = await player.expect(2);
    assert.deepEqual(table.subarray(0, 3), Buffer.of(0, board >>> 8, board & 255));
    const names = [null]; // The client uses its own display name for index zero.
    let offset = 4;
    for (let index = 1; index < table[3]; index++) {
      const end = table.indexOf(0, offset);
      assert.ok(end >= offset);
      names.push(table.toString('latin1', offset, end));
      assert.equal(table[end + 1], 0);
      offset = end + 2;
    }
    const count = table[offset++];
    const result = [];
    for (let index = 0; index < count; index++, offset += 9 + 4 * columns) {
      const values = Array.from({length: columns}, (_, column) => table.readInt32BE(offset + 9 + column * 4));
      result.push({name: names[table[offset]], id: table.readBigUInt64BE(offset + 1), values});
    }
    assert.equal(offset, table.length);
    return result;
  }
  const resultIds = new Map();
  for (const restored of [false, true]) {
    const runtime = createOnlineServer({catalog, assets: directory, stateDirectory: path.join(directory, 'state'), origins: [origin], rsaKey});
    runtime.server.listen(0, '127.0.0.1');
    await once(runtime.server, 'listening');
    const url = `http://127.0.0.1:${runtime.server.address().port}`;
    try {
      for (const [slug, board, js5GameId, columns = 1] of boards) {
        const ws = createWebSocketStream(await open(url, slug));
        const listener = runtime.createTcpListener(slug);
        listener.listen(0, '127.0.0.1');
        await once(listener, 'listening');
        const native = net.createConnection(listener.address().port, '127.0.0.1');
        try {
          const alice = await loginClient(ws, [14, 0], 1n);
          const bob = await loginClient(native, [14, 0], 2n);
          const timed = slug === 'pool' || slug === 'holdtheline';
          const aliceScore = (timed ? -1 : 1) * (js5GameId * 100 + board);
          const aliceValues = columns === 5 ? [-900, 200, 300, 240, 160] :
            columns === 2 ? [aliceScore, 12000] : [aliceScore];
          const bobValues = columns === 5 ? [-800, 200, 200, 230, 170] :
            columns === 2 ? [2 * aliceScore, 9000] : [timed ? -4500 : 2 * aliceScore];
          if (!restored) {
            assert.deepEqual(await query(alice, board, 10, columns), []);
            const aliceId = await submit(alice, board, 99, aliceValues);
            const bobId = await submit(bob, board, 99, bobValues);
            assert.ok(aliceId > 0n && bobId > 0n && aliceId !== bobId);
            resultIds.set(slug, {aliceId, bobId});
            assert.equal(await submit(alice, board, 100, aliceValues), aliceId);
            assert.equal(await submit(alice, board, 101, [timed ? -3 : 10000000, ...aliceValues.slice(1)], true), 0n);
            assert.equal(await submit(alice, board, 102, [timed ? -9000 : 3, ...aliceValues.slice(1)]), 0n);
            assert.equal(await submit(alice, board, 103, [timed ? 1 : -1, ...aliceValues.slice(1)]), 0n);
            if (columns === 2) {
              assert.equal(await submit(alice, board, 104, [10000000]), 0n);
              assert.equal(await submit(alice, board, 105, [10000000, -1]), 0n);
            }
            if (columns === 5) {
              assert.equal(await submit(alice, board, 104, [-900, 200, 300, 240, 159]), 0n);
              assert.equal(await submit(alice, board, 105, [-500, 300, 300, 0, -100]), 0n);
              assert.equal(await submit(alice, board, 106, [-1000, 300, 300, 250, 150]), 0n);
            }
          }
          const {aliceId, bobId} = resultIds.get(slug);
          assert.deepEqual(await query(alice, board, 1, columns), [
            {name: 'B', id: bobId, values: bobValues}, {name: null, id: aliceId, values: aliceValues},
          ]);
          assert.deepEqual(await query(bob, board, 1, columns), [{name: null, id: bobId, values: bobValues}]);
          if (slug === 'aceofskies') assert.deepEqual(await query(alice, 0, 10, columns), []);
          if (slug === 'holdtheline') assert.deepEqual(await query(alice, 32, 10, columns), []);
          if (slug === 'pool') assert.deepEqual(await query(alice, 0, 10, columns), []);
          if (slug === 'sumoblitz') assert.deepEqual(await query(alice, 1, 10, columns), []);
          if (slug === 'tombracer') assert.deepEqual(await query(alice, 0, 10, columns), []);
          if (slug === 'zombiedawn') assert.deepEqual(await query(alice, 43, 10, columns), []);
        } finally {
          ws.destroy();
          native.destroy();
        }
      }
    } finally { await runtime.close(); }
    if (!restored) {
      // Simulate records persisted before the server stored a score vector.
      const file = path.join(directory, 'state', 'bouncedown.json');
      const saved = JSON.parse(await fs.readFile(file, 'utf8'));
      const entry = saved.profiles.find(([key]) => key === 'funorb.highscores.bouncedown.13');
      const table = JSON.parse(entry[1]);
      table.best = table.best.map(([id, {values, ...record}]) => [id, {...record, score: values[0]}]);
      entry[1] = JSON.stringify(table);
      await fs.writeFile(file, JSON.stringify(saved));
    }
  }
});

test('all 44 catalog games serve their signed indexes and share logins across WebSockets and TCP', {
  timeout: 30000,
  skip: !process.env.FUNORB_PUBLIC_DIR && 'Set FUNORB_PUBLIC_DIR to the catalog assets',
}, async t => {
  const assets = process.env.FUNORB_PUBLIC_DIR;
  const catalog = loadCatalogGames(path.join(assets, 'game-catalog.json'));
  assert.equal(catalog.size, 44);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-online-catalog-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const runtime = createOnlineServer({catalog, assets, stateDirectory: directory, origins: [origin], rsaKey});
  runtime.server.listen(0, '127.0.0.1');
  t.after(() => runtime.close());
  await once(runtime.server, 'listening');
  const url = 'http://127.0.0.1:' + runtime.server.address().port;
  const ids = new Set();
  for (const [slug, game] of catalog) {
    const master = await fs.readFile(path.join(assets, game.assetRoot, '255-255.bin'));
    const {frameJs5Response} = createBrowserGameServer({game});
    const client = await open(url, slug);
    try {
      const response = receive(client, 2);
      client.send(js5Request(game));
      const [ack, frame] = await response;
      assert.deepEqual(ack, Buffer.of(0), slug);
      assert.deepEqual(frame, Buffer.from(frameJs5Response(255, 255, master, false)), slug);
    } finally { client.terminate(); }
    let webId;
    const account = await open(url, slug);
    try {
      let response = receive(account, 1);
      account.send(Buffer.of(14, 0));
      const [challenge] = await response;
      const login = loginPacket(challenge.subarray(1));
      const dungeonAssault = slug === 'dungeonassault';
      const kickabout = slug === 'kickabout';
      response = receive(account, dungeonAssault ? 4 : kickabout ? 3 : 2);
      account.send(Buffer.concat([login.wire, Buffer.of(login.keepalive)]));
      const [accepted, ...frames] = await response;
      assert.equal(accepted[0], 0, slug);
      webId = accepted.readBigUInt64BE(2);
      ids.add(webId);
      if (dungeonAssault) {
        const cipher = new crypto.IsaacCipher(login.seed.map(word => (word + 50) >>> 0));
        const [achievements, profile, reply] = frames;
        assert.deepEqual(achievements.subarray(0, 3), Buffer.of(54 + cipher.next(), 33, 8));
        assert.equal(profile[0], (55 + cipher.next()) & 255);
        assert.equal(profile.length, 705);
        assert.deepEqual(reply, Buffer.of(cipher.next()));
      } else if (kickabout) {
        const cipher = new crypto.IsaacCipher(login.seed.map(word => (word + 50) >>> 0));
        assert.deepEqual(frames[0], Buffer.concat([Buffer.of(70 + cipher.next(), 0, 200), kickaboutClub('A')]));
        assert.deepEqual(frames[1], Buffer.of(cipher.next()));
      } else assert.deepEqual(frames[0], Buffer.of(login.outgoing), slug);
    } finally { account.terminate(); }
    const listener = runtime.createTcpListener(slug);
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const connect = () => net.createConnection(listener.address().port, '127.0.0.1');
    const cache = connect();
    try {
      const expected = Buffer.concat([Buffer.of(0), Buffer.from(frameJs5Response(255, 255, master, false))]);
      cache.write(js5Request(game));
      const reader = tcp.makeSocketReader(cache);
      const actual = Buffer.alloc(expected.length);
      for (let offset = 0; offset < actual.length;) {
        const chunk = await reader.recv(actual.length - offset);
        assert.ok(chunk.length, slug);
        offset += chunk.copy(actual, offset);
      }
      assert.deepEqual(actual, expected, slug);
    } finally { cache.destroy(); }
    const socket = connect();
    try {
      const preamble = Buffer.concat([js5Request(game).subarray(0, 8), Buffer.of(14, 0)]);
      const player = await loginClient(socket, preamble, 1n, {0: 0, 54: -1, 55: 704, 70: -2});
      assert.equal(player.playerId, webId, slug);
      player.send(0);
      assert.equal((await player.expect(0)).length, 0, slug);
    } finally { socket.destroy(); }
  }
  assert.equal(ids.size, catalog.size);
});

test('Void Hunters runs Sandbox across TCP and WebSockets with live spectator catch-up', {
  timeout: 90000,
  skip: !existsSync(process.env.VOID_HUNTERS_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/voidhunters.jar')) ||
    !existsSync(path.join(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools'), 'src/core/jvm.js')),
}, async t => {
  const {web, tcpPlayer, game, url} = await lobbyTransportPair(t, 'voidhunters', 92);
  const spectator = createWebSocketStream(await open(url, game.internalName));
  const enter = async (socket, preamble, id) => {
    const client = await loginClient(socket, preamble, id, {0: 0, 10: -1, 11: -1, 13: -1, 14: 0, 15: 0, 57: -2, 58: -2, 59: 0,
      62: 1, 63: 1, 64: 1, 65: 1, 66: 1, 68: -1, 69: -1, 70: 4, 71: -1},
      {9: 0, 10: 0, 11: -1, 57: 0, 59: 0, 61: 0, 62: -1, 64: 8});
    client.send(9);
    await client.expect(14);
    return client;
  };
  async function opening(client, opcode) {
    const parts = [];
    let offset = 0, total;
    do {
      const chunk = await client.expect(opcode);
      total ??= chunk.readUInt32BE();
      assert.equal(chunk.readUInt32BE(), total);
      assert.equal(chunk.readUInt32BE(4), offset);
      assert.equal(chunk.readUInt16BE(8), chunk.length - 10);
      parts.push(chunk.subarray(10));
      offset += chunk.length - 10;
    } while (offset < total);
    assert.equal(offset, total);
    return gunzipSync(Buffer.concat(parts));
  }
  try {
    const host = await enter(web, [14, 0], 1n);
    const guest = await enter(tcpPlayer, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0], 2n);
    const viewer = await enter(spectator, [14, 0], 3n);
    host.send(11, Buffer.of(4, 4, 132, 2));
    const room = (await host.expect(10, packet => packet[0] === 4)).subarray(1, 3);
    guest.send(11, Buffer.of(8, ...room));
    await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
    host.send(57);
    const first = await opening(host, 57);
    assert.equal(first[0], 2);
    assert.deepEqual(first.subarray(5), Buffer.of(0, 2, 1, 0, 65, 0, 1, 0, 66, 0, 0, 0));
    const second = await opening(guest, 57);
    assert.deepEqual(first.subarray(0, -2), second.subarray(0, -2));
    assert.deepEqual(second.subarray(-2), Buffer.of(1, 0));
    const initial = await host.expect(69);
    assert.equal(initial.readUInt32BE(), 0);
    assert.equal(initial[8], 128);
    assert.deepEqual(await guest.expect(69), initial);
    const ping = await guest.expect(70);
    guest.send(64, Buffer.concat([ping, Buffer.of(0, 0, 0, 100)]));
    assert.equal((await guest.expect(71))[8], 2);
    // Native serialization of PlayerReady(1) and a vote at tick 101.
    guest.send(62, Buffer.from('AABkkAAAABAAAAAAAAAAAAAA', 'base64'));
    guest.send(62, Buffer.from('AABlAASAAADIf///g0AAAAAIAAAAGA==', 'base64'), [2, 7]);
    const action = await host.expect(68);
    assert.equal(action.toString('base64'), 'AABlCABIAAAMh///+DQAAAAAgAAAAYA=');
    assert.deepEqual(await guest.expect(68), action);
    await host.expect(69, packet => packet.readUInt32BE() > 0);
    viewer.send(11, Buffer.of(10, ...room));
    const snapshot = await opening(viewer, 58);
    assert.deepEqual(snapshot.subarray(0, 15), first.subarray(0, 15));
    assert.deepEqual(snapshot.subarray(15, 17), Buffer.of(255, 1));
    assert.equal(crc32(snapshot.subarray(17, -4)), snapshot.readUInt32BE(snapshot.length - 4));
    assert.deepEqual(await viewer.expect(68), action);
    const catchUp = await viewer.expect(69);
    assert.ok(catchUp.readUInt32BE() > 0);
    assert.equal(catchUp[8], 128);
    const live = await viewer.expect(69);
    assert.ok(live.readUInt32BE() > catchUp.readUInt32BE());
    assert.equal(live[8], 0);
    const applied = await viewer.expect(69, packet => packet.readUInt32BE() > 101);
    assert.deepEqual(await guest.expect(69, packet => packet.readUInt32BE() === applied.readUInt32BE()), applied);
    host.send(59);
    assert.deepEqual(await guest.expect(63), Buffer.of(1));
    guest.send(59);
    assert.deepEqual(await host.expect(63, p => p[0] === 3), Buffer.of(3));
    await viewer.expect(62);
    guest.send(10);
    await host.expect(59);
    await guest.expect(15);
  } finally {
    spectator.destroy();
    tcpPlayer.destroy();
    web.destroy();
  }
});

test('Void Hunters saved blueprint and hints survive a WebSocket to TCP reconnect', {timeout: 10000}, async t => {
  const {web, tcpPlayer, game} = await lobbyTransportPair(t, 'voidhunters', 92);
  const connect = (socket, preamble) => loginClient(socket, preamble, 1n, {5: -1}, {6: -1});
  function checked(bytes) {
    return new packets.PacketBuilder().raw(bytes).u32(crc32(bytes)).finish();
  }
  try {
    const host = await connect(web, [14, 0]);
    host.send(6, Buffer.of(0));
    assert.deepEqual(await host.expect(5), checked(Buffer.of(0, 0)));
    // PlayerGameData.writeState, four hints and component words [3,0,13,1,13].
    const data = Buffer.from('AQSoKIAAAAAGGjo=', 'base64');
    const write = checked(Buffer.of(1, data.length, ...data));
    host.send(6, write, [2, 4]);
    assert.deepEqual(await host.expect(5), Buffer.of(1, ...write.subarray(-4)));
    web.destroy();
    const guest = await connect(tcpPlayer, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0]);
    guest.send(6, Buffer.of(0));
    assert.deepEqual(await guest.expect(5), checked(Buffer.of(0, data.length, ...data)));
  } finally {
    web.destroy();
    tcpPlayer.destroy();
  }
});

test('Steel Sentinels synchronizes commands, spectator replay, forfeits and rematches across TCP and WebSockets', {
  timeout: 90000,
  skip: !existsSync(process.env.STEEL_SENTINELS_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/steelsentinels.jar')) ||
    !existsSync(path.join(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools'), 'src/core/jvm.js')),
}, async t => {
  const {web, tcpPlayer, game, url} = await lobbyTransportPair(t, 'steelsentinels', 71);
  const viewerSocket = createWebSocketStream(await open(url, game.internalName));
  const enter = async (socket, preamble, id) => {
    const client = await loginClient(socket, preamble, id, {0: 0, 10: -1, 11: -1, 13: -1, 14: 0, 15: 0, 57: -2, 58: -2, 59: 0,
      62: 4, 63: 1, 64: 1, 65: 1, 66: 1, 69: 19, 71: 12, 76: 5}, {11: -1, 63: -1});
    client.send(63, Buffer.of(4, 7, 2, 3, 4));
    client.send(9);
    await client.expect(14);
    return client;
  };
  try {
    const host = await enter(web, [14, 0], 1n);
    const guest = await enter(tcpPlayer, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0], 2n);
    const viewer = await enter(viewerSocket, [14, 0], 3n);
    // Moon terrain is generated without the foreground archives.
    host.send(11, Buffer.of(4, 2, 132, 1, 0, 3));
    const room = (await host.expect(10, packet => packet[0] === 4)).subarray(1, 3);
    guest.send(11, Buffer.of(8, ...room));
    await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
    host.send(57);
    const first = await host.expect(57);
    const second = await guest.expect(57);
    assert.equal(first.readUInt32BE() % 8, 3);
    assert.deepEqual(first.subarray(4, 15), Buffer.of(1, 0, 0, 0, 0, 2, 0, 65, 0, 20, 55));
    assert.deepEqual(first.subarray(0, -5), second.subarray(0, -5));
    assert.equal(first.at(-5), 0);
    assert.equal(second.at(-5), 1);
    assert.deepEqual(await host.expect(71), await guest.expect(71));
    const move = Buffer.alloc(18);
    move[0] = 6;
    move[1] = 255;
    move.writeInt32BE(25, 2);
    guest.send(64, Buffer.of(10, ...move.subarray(1)));
    guest.send(64, move, [2, 9]);
    const action = Buffer.of(1, ...move);
    assert.deepEqual(await guest.expect(69), action);
    assert.deepEqual(await host.expect(69), action);
    const live = await host.expect(71, p => p.readInt32BE() >= 25);
    assert.equal(live.readInt32BE(), live.readInt32BE(8));
    viewer.send(11, Buffer.of(10, ...room));
    const opening = await viewer.expect(58);
    assert.deepEqual(opening.subarray(0, -5), first.subarray(0, -5));
    assert.equal(opening.at(-5), 255);
    assert.ok(opening.readInt32BE(opening.length - 4) >= 25);
    assert.deepEqual(await viewer.expect(69), action);
    const clock = await viewer.expect(71);
    assert.deepEqual(await guest.expect(71, p => p.readInt32BE() === clock.readInt32BE()), clock);
    guest.send(60);
    assert.deepEqual(await viewer.expect(64), Buffer.of(2));
    const cancel = await host.expect(76);
    assert.equal(cancel[0], 1);
    assert.equal((await viewer.expect(62)).readInt32BE(), cancel.readInt32BE(1));
    host.send(61);
    assert.deepEqual(await guest.expect(65), Buffer.of(1));
    guest.send(61);
    await startFromRematchRoom(host, 59, 57);
    await host.expect(57);
    await viewer.expect(58);
    host.send(59);
    assert.deepEqual(await guest.expect(63), Buffer.of(1));
    guest.send(59);
    await viewer.expect(62);
    guest.send(10);
    await host.expect(59);
    await guest.expect(15);
  } finally {
    viewerSocket.destroy();
    tcpPlayer.destroy();
    web.destroy();
  }
});

test('Bachelor Fridge shares profiles, arena selection, turns, spectators and results over TCP and WebSockets', {
  timeout: 75000, skip: !process.env.FUNORB_PUBLIC_DIR ||
    !existsSync(process.env.BACHELOR_FRIDGE_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/bachelorfridge.jar')) ||
    !existsSync(path.join(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools'), 'src/core/jvm.js')),
}, async t => {
  const {web, tcpPlayer, game, url, directory} = await lobbyTransportPair(t, 'bachelorfridge', 70);
  const viewerSocket = createWebSocketStream(await open(url, game.internalName));
  const enter = async (socket, preamble, id) => {
    const client = await loginClient(socket, preamble, id, {0: 0, 6: -2, 10: -1, 11: -1, 13: -1, 14: 0, 15: 0, 57: -2, 58: -2, 59: 0,
      60: 7, 62: -1, 63: 1, 64: 1, 65: 1, 66: 1, 67: 1, 69: -2, 73: -2, 74: -2, 75: 2, 78: -2, 79: -2},
    {11: -1, 58: -1, 80: -2});
    client.send(64);
    assert.equal((await client.expect(69)).readInt32BE(17), 500);
    client.send(9);
    await client.expect(14);
    return client;
  };
  try {
    for (const file of ['255-15.bin', '255-16.bin', '15-0.bin', '15-1.bin', '16-0.bin']) {
      await fs.copyFile(path.join(process.env.FUNORB_PUBLIC_DIR, 'game-assets/bachelorfridge', file),
        path.join(directory, game.assetRoot, file));
    }
    const host = await enter(web, [14, 0], 1n);
    const guest = await enter(tcpPlayer, [12, 0, 0, 0, game.js5GameId, 0, 0, 0, 14, 0], 2n);
    const viewer = await enter(viewerSocket, [14, 0], 3n);
    host.send(78);
    assert.equal((await host.expect(78))[71], 0);
    host.send(80, Buffer.of(1, 0, 2), [2, 4]);
    assert.deepEqual((await host.expect(79)).subarray(0, 4), Buffer.of(1, 14, 0, 3));
    host.send(79);
    host.send(64);
    assert.equal((await host.expect(69)).readInt32BE(17), 100);
    host.send(11, Buffer.of(4, 2, 132, 0, 0, 0, 0, 0));
    const room = (await host.expect(10, packet => packet[0] === 4)).subarray(1, 3);
    guest.send(11, Buffer.of(8, ...room));
    await host.expect(10, packet => packet[0] === 18 && packet.readBigUInt64BE(1) === guest.playerId);
    host.send(57);
    const first = await host.expect(57);
    assert.deepEqual(first.subarray(0, 7), Buffer.of(0, 0, 3, 1, 0, 2, 0));
    assert.deepEqual((await guest.expect(57)).subarray(7), first.subarray(7));
    assert.equal(first.at(-65), 3);
    host.send(68, Buffer.of(7));
    guest.send(68, Buffer.of(7));
    const initial = await host.expect(73);
    assert.deepEqual(await guest.expect(73), initial);
    assert.equal(initial.readUInt16BE(), 1);
    assert.deepEqual(await guest.expect(75), await host.expect(75));
    const pass = Buffer.of(1, 255, 255, 255, 255, 255, 255, 255);
    const move = Buffer.of(1, 2, 0, 0, 0, 11, 255, 255, 255, 255, 255, 255);
    guest.send(58, move); // Wrong seat, followed by its actual order.
    host.send(58, move);
    guest.send(58, pass);
    assert.equal((await guest.expect(60)).readUInt16BE(), 2);
    const update = await guest.expect(74);
    assert.deepEqual(await host.expect(74), update);
    host.send(96);
    guest.send(96);
    await host.expect(75);
    viewer.send(11, Buffer.of(10, ...room));
    const snapshot = await viewer.expect(58);
    assert.equal(snapshot[6], 255);
    assert.equal(snapshot.readUInt16BE(15), 2);
    guest.send(60);
    assert.deepEqual(await viewer.expect(64), Buffer.of(2));
    const result = await viewer.expect(62);
    assert.equal(result.length, 65);
    assert.equal(result[0], 0);
    assert.deepEqual(await host.expect(62), result);
    host.send(61);
    await guest.expect(66);
    guest.send(61);
    await startFromRematchRoom(host, 59, 57);
    await host.expect(57);
    await guest.expect(57);
    host.send(59);
    await guest.expect(63);
    guest.send(59);
    assert.equal((await host.expect(62))[0], 255);
    guest.send(10);
    await host.expect(59);
    await guest.expect(15);
    host.send(11, Buffer.of(9, ...room));
    for (const client of [host, viewer]) {
      client.send(11, Buffer.of(0));
      await client.expect(10, p => p[0] === 2);
      client.send(11, Buffer.of(2, 1, 0, 2, 33, 17, 1));
      await client.expect(10, p => p[0] === 3);
    }
    await host.expect(57);
    await viewer.expect(57);
    viewer.send(60);
    assert.equal((await host.expect(62))[0], 0);
    assert.deepEqual((await requestRankings(host, 10))[0], {name: null, wins: 1, draws: 0, losses: 0, rating: 1516});
    assert.deepEqual((await requestRankings(viewer, 10))[0], {name: null, wins: 0, draws: 0, losses: 1, rating: 1484});
  } finally {
    viewerSocket.destroy();
    tcpPlayer.destroy();
    web.destroy();
  }
});
