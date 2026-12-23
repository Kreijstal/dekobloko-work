import fs from 'node:fs';
import {readFile, stat} from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {createBrowserGameServer, LOBBY_GAMES} from '../../launcher/browser-loader/browser-game-server.mjs';
import {createCatalogHighscores} from './catalog-highscores.mjs';
import {createSteelService} from './steel-sentinels-service.mjs';
import {createBachelorFridgeService} from './bachelor-fridge-service.mjs';
import {createVoidHuntersMatch} from './void-hunters-match.mjs';
import {createKickaboutService} from './kickabout-service.mjs';
import {createArcanistsService} from './arcanists-service.mjs';
import {createArmiesAccountService} from '../../launcher/browser-loader/armies-account-service.mjs';
import {createArmiesLobby} from './armies-lobby.mjs';
import {createChessService} from './chess-service.mjs';
import {openCatalogState} from './catalog-state.mjs';
import {createDekoBlokoConnector} from './dekobloko-stream.mjs';
import {createDungeonAssaultService} from './dungeon-assault-service.mjs';
import {createGameLobby} from './game-lobby.mjs';
import {createTetraLinkService} from './tetralink-service.mjs';
import {createVirogridService} from './virogrid-service.mjs';
import {createBrickABracService} from './brickabrac-service.mjs';
import {createPoolService} from './pool-service.mjs';
import {createShatteredPlansService} from './shattered-plans-service.mjs';
import {createZombieDawnMultiplayer} from './zombie-dawn-multiplayer.mjs';
import {createZombieDawnProfile} from './zombie-dawn-profile.mjs';
import crypto from './crypto.js';
import login from './login.js';

const MAX_CONTAINER_BYTES = 16 * 1024 * 1024;
const MAX_INPUT_BYTES = 128 * 1024;
const MAX_PENDING_OUTPUT = 2 * MAX_CONTAINER_BYTES;

export function loadCatalogGames(file) {
  const {games} = JSON.parse(fs.readFileSync(file, 'utf8'));
  const entries = new Map();
  for (const game of games) {
    const slug = game.internalName;
    if (typeof slug !== 'string' || !/^[a-z0-9_]+$/.test(slug) || entries.has(slug)
      || !Number.isInteger(game.gamecrc) || game.gamecrc < -0x80000000 || game.gamecrc > 0xffffffff
      || !Number.isInteger(game.js5GameId) || game.js5GameId < 0 || game.js5GameId > 65535
      || typeof game.assetRoot !== 'string' || !/^(?:\/[\w-]+)+$/.test(game.assetRoot)) {
      throw new Error('Invalid catalog entry: ' + slug);
    }
    entries.set(slug, game);
  }
  if (!entries.size) throw new Error('Empty game catalog');
  return entries;
}

export function createCatalogEndpoint({game, assetDirectory, stateFile, rsaKey, autoRegister}) {
  if (!fs.statSync(path.join(assetDirectory, '255-255.bin'), {throwIfNoEntry: false})?.isFile()) {
    throw new Error('Missing signed JS5 master index in ' + assetDirectory);
  }
  if (rsaKey?.n <= 1n || rsaKey?.d <= 0n || typeof rsaKey?.decrypt_block !== 'function') {
    throw new Error('A valid server login RSA key is required');
  }
  const {storage, authenticate, accountNameForId} = openCatalogState(stateFile, {autoRegister});
  const authenticateCredentials = credentials => {
    if (!['base37/base38', 'string/base38'].includes(credentials.credential_kind)) return null;
    return authenticate(credentials);
  };
  const connectGame = game.internalName === 'dekobloko' ? createDekoBlokoConnector({
    stateDirectory: path.join(path.dirname(stateFile), 'dekobloko-lobby'), rsaKey, authenticate: authenticateCredentials,
  }) : null;
  const core = createBrowserGameServer({game, storage, maxPendingJs5Requests: 128,
    createAccountService(context) {
      if (game.internalName === 'arcanistsmulti') return createArcanistsService({...context, storage, accountNameForId}, assetDirectory);
      if (game.internalName === 'chess') return createChessService({...context, storage, accountNameForId});
      if (game.internalName === 'tetralink') return createTetraLinkService({...context, storage, accountNameForId});
      if (game.internalName === 'virogrid') return createVirogridService({...context, storage, accountNameForId});
      if (game.internalName === 'shatteredplans') return createShatteredPlansService({...context, storage, accountNameForId}, assetDirectory);
      if (game.internalName === 'kickabout') return createKickaboutService({...context, storage, accountNameForId});
      if (game.internalName === 'voidhunters') return createGameLobby(context, null, {
        gameName: 'Void Hunters',
        capacities: [2, 3, 4, 6, 8],
        optionCounts: [3],
        // The game type selector limits War, Blueprints and Sandbox to 8, 6 and 4 players.
        acceptsRoom: (capacity, [type]) => capacity <= [8, 6, 4][type],
        startOpcode: 57, keepMatchOnHostLeave: true, startMatch: createVoidHuntersMatch,
        clientMatchLengths: {57: 0, 59: 0, 60: 0, 61: 0, 62: -1, 64: 8, 65: -2, 66: -1, 69: 1, 70: -1, 71: 0},
        serverMatchLengths: {57: -2, 58: -2, 59: 0, 62: 1, 63: 1, 64: 1, 65: 1, 66: 1, 68: -1, 69: -1, 70: 4, 71: -1},
      });
      if (game.internalName === 'steelsentinels') return createSteelService(context, assetDirectory);
      if (game.internalName === 'bachelorfridge') return createBachelorFridgeService({...context, storage, accountNameForId}, assetDirectory);
      if (game.internalName === 'dungeonassault') return createDungeonAssaultService({...context, storage});
      if (game.internalName === 'zombiedawnmulti') return createZombieDawnMultiplayer({...context, storage, accountNameForId}, assetDirectory);
      if (game.internalName === 'armiesofgielinor') {
        const accountContext = {...context, storage, accountNameForId};
        return createArmiesLobby(accountContext, createArmiesAccountService(accountContext), assetDirectory);
      }
      const {send} = context;
      const highscores = createCatalogHighscores({game, storage, send});
      if (game.internalName === 'pool') return createPoolService({...context, storage, accountNameForId}, highscores);
      if (game.internalName === 'brickabrac') {
        return createBrickABracService({...context, storage, accountNameForId}, highscores, assetDirectory);
      }
      // Keep contacts and chat available even for games without a match engine.
      if (LOBBY_GAMES.has(game.internalName)) {
        return createGameLobby(context, highscores, {
          gameName: game.name, capacities: [], optionCounts: [], clientMatchLengths: {},
        });
      }
      if (game.internalName !== 'zombiedawn') return highscores;
      const profile = createZombieDawnProfile({storage, send});
      return {handle(player, opcode, payload) {
        return profile(player, opcode, payload) || highscores.handle(player, opcode, payload);
      }};
    },
    async fetchAsset(url) {
      const file = url.slice(game.assetRoot.length + 1).split('?')[0];
      if (!/^\d{1,3}-\d{1,10}\.bin$/.test(file)) return {ok: false};
      const entry = path.join(assetDirectory, file);
      try {
        const info = await stat(entry);
        if (!info.isFile() || info.size > MAX_CONTAINER_BYTES) return {ok: false};
        const bytes = await readFile(entry);
        return {ok: bytes.length <= MAX_CONTAINER_BYTES, arrayBuffer: async () => bytes};
      } catch (error) {
        if (error.code === 'ENOENT') return {ok: false};
        throw error;
      }
    },
    authenticate(body, challenge) {
      let parsed;
      try { parsed = login.parse_login_body(Buffer.from(body), rsaKey, challenge); }
      catch { return null; }
      if (!parsed.challenge_matches) return null;
      const identity = authenticateCredentials(parsed.credentials);
      if (!identity) return null;
      return {...identity, login: {clientSeed: parsed.client_seed}};
    },
  });

  function connectShared({send, end, fail}) {
    let stopped = false;
    const challenge = randomBytes(8).readBigUInt64BE();
    const state = core.createSocket({challenge, onReadable() {
      if (stopped) return;
      if (state.error) return terminate(state.error);
      try {
        for (const chunk of core.takeSocketChunks(state)) send(chunk);
        if (state.closed) {
          stopped = true;
          end();
        }
      } catch (error) { terminate(error); }
    }});

    function terminate(error) {
      stopped = true;
      core.close(state);
      core.takeSocketChunks(state);
      if (error) fail(error);
    }

    return {
      write(bytes) {
        if (stopped) return;
        try {
          if (state.outgoing.length + bytes.length > MAX_INPUT_BYTES) throw new Error('Game socket input limit exceeded');
          for (const byte of bytes) state.outgoing.push(byte);
          core.processWrites(state);
        } catch (error) { terminate(error); }
      },
      close: () => terminate(),
    };
  }

  return {
    connect(io) {
      if (!connectGame) return connectShared(io);
      let head = Buffer.alloc(0);
      let session;
      let closed = false;
      return {
        write(bytes) {
          if (closed) return;
          if (session) return session.write(bytes);
          if (head.length + bytes.length > MAX_INPUT_BYTES) {
            closed = true;
            io.fail(new Error('Game socket input limit exceeded'));
            return;
          }
          head = Buffer.concat([head, bytes]);
          const opcodeOffset = head[0] === 12 ? 8 : 0;
          if (head.length <= opcodeOffset) return;
          if (opcodeOffset && head.readUInt16BE(3) !== game.js5GameId) {
            closed = true;
            io.fail(new Error('Game handshake id mismatch for ' + game.internalName));
            return;
          }
          const opcode = head[opcodeOffset];
          const onGameStream = opcode === 14 || opcode === 16 || opcode === 18;
          session = onGameStream ? connectGame(io, opcode) : connectShared(io);
          session.write(onGameStream ? head.subarray(opcodeOffset + 1) : head);
          head = null;
        },
        close() {
          closed = true;
          head = null;
          session?.close();
        },
      };
    },
  };
}

export function createCatalogTcpServer(endpoint, {onProtocolError = () => {}} = {}) {
  const server = net.createServer(socket => {
    const session = endpoint.connect({
      send(bytes) {
        if (socket.writableLength + bytes.length > MAX_PENDING_OUTPUT) throw new Error('Game socket output limit exceeded');
        socket.write(bytes);
      },
      end: () => socket.end(),
      fail(error) {
        socket.destroy();
        onProtocolError(error);
      },
    });
    socket.setTimeout(120000, () => socket.destroy());
    socket.on('data', session.write);
    socket.on('close', session.close);
    socket.on('error', () => socket.destroy());
  });
  server.maxConnections = 128;
  return server;
}

function main(argv) {
  const {values} = parseArgs({args: argv, options: {
    catalog: {type: 'string'}, assets: {type: 'string'}, game: {type: 'string'},
    'rsa-key': {type: 'string'}, 'state-dir': {type: 'string'}, port: {type: 'string', default: '43594'},
    'no-auto-register': {type: 'boolean'}, help: {type: 'boolean'},
  }});
  if (values.help) {
    console.log('Usage: node apps/server-js/src/catalog-server.mjs --catalog FILE --assets PUBLIC_DIR --game SLUG --rsa-key FILE --state-dir DIR [--port N] [--no-auto-register]');
    return;
  }
  for (const name of ['catalog', 'assets', 'game', 'rsa-key', 'state-dir']) {
    if (!values[name]) throw new Error('Missing --' + name);
  }
  const port = Number(values.port);
  if (!/^\d+$/.test(values.port) || port > 65535) throw new Error('Invalid TCP port: ' + values.port);
  const game = loadCatalogGames(values.catalog).get(values.game);
  if (!game) throw new Error('Unknown catalog game: ' + values.game);
  const endpoint = createCatalogEndpoint({game,
    assetDirectory: path.join(values.assets, game.assetRoot),
    stateFile: path.join(values['state-dir'], game.internalName + '.json'),
    rsaKey: crypto.RsaPrivateKey.from_json(values['rsa-key']), autoRegister: !values['no-auto-register'],
  });
  const server = createCatalogTcpServer(endpoint, {onProtocolError: error => console.error(error.message)});
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`${game.internalName} TCP ${server.address().port}`));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
