import assert from 'node:assert/strict';
import {execFile, spawnSync} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {test} from 'node:test';
import {createCatalogEndpoint, createCatalogTcpServer} from '../src/catalog-server.mjs';
import {openCatalogState} from '../src/catalog-state.mjs';
import crypto from '../src/crypto.js';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const gamepack = process.env.ESCAPE_GAMEPACK || path.join(root, '.work/gamepacks/escapevector.jar');
const zombieGamepack = process.env.ZOMBIE_DAWN_GAMEPACK || path.join(root, '.work/gamepacks/zombiedawn.jar');
const stubs = path.join(root, 'lib/dekobloko-stubs.jar');
const game = {internalName: 'escapevector', name: 'Escape Vector', assetRoot: '/game-assets/escapevector', gamecrc: 1, js5GameId: 0};

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'funorb-catalog-tcp-'));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const {privateKey} = generateKeyPairSync('rsa', {modulusLength: 512});
  const key = privateKey.export({format: 'jwk'});
  const unsigned = value => BigInt('0x' + Buffer.from(value, 'base64url').toString('hex'));
  const rsaKey = new crypto.RsaPrivateKey({n: unsigned(key.n), d: unsigned(key.d), e: unsigned(key.e)});
  const container = Buffer.alloc(1285, 65);
  container[0] = 0;
  container.writeUInt32BE(1280, 1);
  await fs.writeFile(path.join(directory, '255-255.bin'), container);
  return {game, directory, assetDirectory: directory, stateFile: path.join(directory, 'accounts.json'), rsaKey, container};
}

async function start(options) {
  const server = createCatalogTcpServer(createCatalogEndpoint(options));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

const stop = server => new Promise(resolve => server.close(resolve));

test('one live TCP write can carry a game-id preamble, JS5 handshake and framed cache request', async t => {
  const options = await fixture(t);
  const server = await start(options);
  const socket = net.createConnection(server.address());
  try {
    await once(socket, 'connect');
    const data = Buffer.concat([Buffer.of(0, 255, 0, 0, 0, 255), options.container]);
    const expected = Buffer.concat([data.subarray(0, 513), Buffer.of(255), data.subarray(513, 1024),
      Buffer.of(255), data.subarray(1024)]);
    socket.write(Buffer.of(12, 0, 0, 0, 0, 0, 0, 0, 15, 0, 0, 0, 1, 1, 255, 0, 0, 0, 255));
    let response = Buffer.alloc(0);
    for await (const chunk of socket) {
      response = Buffer.concat([response, chunk]);
      if (response.length >= expected.length) break;
    }
    assert.deepEqual(response, expected);
  } finally {
    socket.destroy();
    await stop(server);
  }
});

test('native Escape Vector profiles, saves and highscores survive a JavaScript server restart', {
  skip: !existsSync(gamepack) || !existsSync(stubs) || spawnSync('javac', ['-version']).status !== 0,
}, async t => {
  const options = await fixture(t);
  const probe = path.join(root, 'apps/server/tests/EscapeProtocolProbe.java');
  const dependencies = [gamepack, stubs].join(path.delimiter);
  await run('javac', ['--release', '8', '-cp', dependencies, '-d', options.directory, probe]);
  const classpath = options.directory + path.delimiter + dependencies;
  const ids = new Map();
  for (const restored of [false, true]) {
    const server = await start(options);
    try {
      for (const name of ['Alice', 'Bob']) {
        const args = ['-Djava.awt.headless=true', '-cp', classpath, 'EscapeProtocolProbe',
          String(server.address().port), options.rsaKey.n.toString(), name];
        if (restored) args.push('restored', ids.get(name));
        const {stdout} = await run('java', args, {timeout: 20000});
        assert.match(stdout, /EscapeProtocolProbe checks=23/);
        const id = /^playerId=(\d+)$/m.exec(stdout)?.[1];
        assert.ok(id);
        if (restored) assert.equal(id, ids.get(name));
        else ids.set(name, id);
      }
    } finally { await stop(server); }
  }
  assert.notEqual(ids.get('Alice'), ids.get('Bob'));
  const {authenticate} = openCatalogState(options.stateFile, {autoRegister: false});
  assert.equal(authenticate({username: 'Alice', password: 'bad'}), null);
  assert.equal(authenticate({username: 'Missing', password: 'pass123'}), null);
  assert.equal(authenticate({username: 'ALICE', password: 'pass123'}).playerId.toString(), ids.get('Alice'));
  assert.equal((await fs.stat(options.stateFile)).mode & 0o777, 0o600);
});

test('the original Zombie Dawn client restores campaign progress, achievements and rankings', {
  skip: !existsSync(zombieGamepack) || !existsSync(stubs) || spawnSync('javac', ['-version']).status !== 0,
}, async t => {
  const options = await fixture(t);
  options.game = {...options.game, internalName: 'zombiedawn'};
  const probe = path.join(root, 'apps/server/tests/ZombieDawnProfileProbe.java');
  const dependencies = [zombieGamepack, stubs].join(path.delimiter);
  await run('javac', ['--release', '8', '-cp', dependencies, '-d', options.directory, probe]);
  const classpath = options.directory + path.delimiter + dependencies;
  for (const restored of [false, true]) {
    const server = await start(options);
    try {
      for (const [name, score, row] of [['Bob', '250', '0'], ['Alice', '100', '1']]) {
        const args = ['-Djava.awt.headless=true', '-cp', classpath, 'ZombieDawnProfileProbe',
          String(server.address().port), options.rsaKey.n.toString(), name, score, row];
        if (restored) args.push('restored');
        const {stdout} = await run('java', args, {timeout: 10000});
        assert.match(stdout, new RegExp('verified profile and rankings for ' + name));
      }
    } finally { await stop(server); }
  }
});
