// Exercise the launcher's config and binary asset connection without creating accounts.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {WebSocket} from 'ws';
import {loadCatalogGames} from '../../src/catalog-server.mjs';
import {createBrowserGameServer} from '../../../launcher/browser-loader/browser-game-server.mjs';
import {resolveOnlineGame} from '../../../launcher/browser-loader/online-game-endpoint.mjs';

const [serverUrl, origin, assets] = process.argv.slice(2);
if (!assets || new URL(origin).origin !== origin || new URL(serverUrl).origin !== serverUrl) {
  throw new Error('Usage: node verify.mjs GATEWAY_ORIGIN BROWSER_ORIGIN PUBLIC_DIRECTORY');
}
const catalog = loadCatalogGames(path.join(assets, 'game-catalog.json'));
class BrowserSocket extends WebSocket {
  constructor(url) {
    super(url, {origin, handshakeTimeout: 8000});
  }
}

async function fetchConfig(url, options) {
  const response = await fetch(url, {...options, headers: {Origin: origin}});
  if (response.headers.get('access-control-allow-origin') !== origin) {
    throw new Error('Gateway did not allow the browser origin (HTTP ' + response.status + ')');
  }
  return response;
}

async function check(game) {
  const endpoint = await resolveOnlineGame({game, serverUrl, fetchConfig, WebSocketClass: BrowserSocket});
  const index = await readFile(path.join(assets, game.assetRoot, '255-255.bin'));
  const {frameJs5Response} = createBrowserGameServer({game});
  const expected = Buffer.concat([Buffer.of(0), frameJs5Response(255, 255, index, false)]);
  const request = Buffer.of(12, 0, 0, 0, 0, 0, 0, 0, 15, 0, 0, 0, 0, 1, 255, 0, 0, 0, 255);
  request.writeUInt16BE(game.js5GameId, 3);
  request.writeUInt32BE(game.gamecrc >>> 0, 9);
  let offset = 0;
  const {promise, resolve, reject} = Promise.withResolvers();
  const socket = endpoint.connect({
    receive(bytes) {
      if (!expected.subarray(offset, offset + bytes.length).equals(bytes)) {
        return reject(new Error('JS5 master index mismatch'));
      }
      offset += bytes.length;
      if (offset === expected.length) resolve();
    },
    end: () => reject(new Error('Socket closed before receiving the JS5 master index')),
    fail: reject,
  });
  const timer = setTimeout(() => reject(new Error('JS5 request timed out')), 10000);
  try {
    socket.write(request);
    await promise;
  } finally {
    clearTimeout(timer);
    socket.close();
  }
}

for (const [slug, game] of catalog) {
  try {
    await check(game);
  } catch (error) {
    throw new Error(slug + ': ' + error.message, {cause: error});
  }
}
console.log('Verified configuration, WebSockets and JS5 indexes for ' + catalog.size + ' games');
