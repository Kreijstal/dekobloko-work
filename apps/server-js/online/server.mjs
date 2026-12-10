import http from 'node:http';
import {once} from 'node:events';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {WebSocketServer} from 'ws';
import {createCatalogEndpoint, createCatalogTcpServer, loadCatalogGames} from '../src/catalog-server.mjs';
import crypto from '../src/crypto.js';

const MAX_SOCKETS = 256;
const MAX_OUTPUT = 32 * 1024 * 1024;

export function createOnlineServer({catalog, assets, stateDirectory, origins, rsaKey, autoRegister}) {
  if (rsaKey?.n < (1n << 510n) || rsaKey?.n >= (1n << 512n) || rsaKey?.e !== 65537n) {
    throw new Error('Online game clients require a legacy 512-bit login key with exponent 65537');
  }
  const endpoints = new Map([...catalog].map(([slug, game]) => [slug, createCatalogEndpoint({
    game, assetDirectory: path.join(assets, game.assetRoot),
    stateFile: path.join(stateDirectory, slug + '.json'), rsaKey, autoRegister,
  })]));
  const originSet = new Set(origins);
  if (!originSet.size) throw new Error('At least one browser origin is required');
  const websocketServer = new WebSocketServer({noServer: true, perMessageDeflate: false, maxPayload: 128 * 1024});
  const nativeServers = new Map();

  const server = http.createServer((request, response) => {
    const [, slug] = /^\/games\/([a-z0-9_]+)\/config$/.exec(request.url) ?? [];
    if (request.method !== 'GET' || !endpoints.has(slug)) return response.writeHead(404).end();
    const origin = request.headers.origin;
    if (origin && !originSet.has(origin)) return response.writeHead(403).end();
    const headers = {'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Origin'};
    if (origin) headers['Access-Control-Allow-Origin'] = origin;
    response.writeHead(200, headers).end(JSON.stringify({version: 1, game: slug,
      loginModulus: rsaKey.n.toString(), loginExponent: rsaKey.e.toString(), socketPath: `/games/${slug}/socket`}));
  });

  server.on('upgrade', (request, socket, head) => {
    const [, slug] = /^\/games\/([a-z0-9_]+)\/socket$/.exec(request.url) ?? [];
    const endpoint = endpoints.get(slug);
    const failure = !endpoint ? '404 Not Found' : !originSet.has(request.headers.origin)
      ? '403 Forbidden' : websocketServer.clients.size >= MAX_SOCKETS ? '503 Service Unavailable' : null;
    if (failure) return socket.end(`HTTP/1.1 ${failure}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);

    websocketServer.handleUpgrade(request, socket, head, client => {
      const session = endpoint.connect({
        send(bytes) {
          if (client.bufferedAmount + bytes.length > MAX_OUTPUT) throw new Error('WebSocket output limit exceeded');
          client.send(bytes, {binary: true}, error => { if (error) client.terminate(); });
        },
        end: () => client.close(),
        fail: () => client.close(1008, 'Invalid game stream'),
      });
      client.on('message', (bytes, binary) => {
        if (binary) session.write(bytes);
        else client.close(1003, 'Binary game stream required');
      });
      client.on('close', session.close);
      client.on('error', () => client.terminate());
      client.responding = true;
      client.on('pong', () => { client.responding = true; });
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of websocketServer.clients) {
      if (!client.responding) client.terminate();
      else { client.responding = false; client.ping(); }
    }
  }, 30000);
  heartbeat.unref();

  return {
    server,
    createTcpListener(slug) {
      const endpoint = endpoints.get(slug);
      if (!endpoint) throw new Error('Unknown catalog game: ' + slug);
      const listener = createCatalogTcpServer(endpoint);
      const sockets = new Set();
      nativeServers.set(listener, sockets);
      listener.on('connection', socket => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
      });
      return listener;
    },
    async close() {
      clearInterval(heartbeat);
      for (const client of websocketServer.clients) client.terminate();
      const closing = [new Promise(resolve => websocketServer.close(resolve)), new Promise(resolve => server.close(resolve))];
      for (const [listener, sockets] of nativeServers) {
        closing.push(new Promise(resolve => listener.close(resolve)));
        for (const socket of sockets) socket.destroy();
      }
      await Promise.all(closing);
    },
  };
}

async function main(argv) {
  const {values} = parseArgs({args: argv, options: {
    catalog: {type: 'string'}, assets: {type: 'string'}, 'rsa-key': {type: 'string'}, 'state-dir': {type: 'string'},
    origin: {type: 'string', multiple: true}, port: {type: 'string', default: '8081'},
    tcp: {type: 'string', multiple: true},
    'no-auto-register': {type: 'boolean'}, help: {type: 'boolean'},
  }});
  if (values.help) {
    console.log('Usage: npm start -- --catalog FILE --assets PUBLIC_DIR --rsa-key FILE --state-dir DIR --origin URL [--origin URL] [--port N] [--tcp GAME=PORT] [--no-auto-register]');
    return;
  }
  for (const name of ['catalog', 'assets', 'rsa-key', 'state-dir', 'origin']) {
    if (!values[name]) throw new Error('Missing --' + name);
  }
  const port = Number(values.port);
  if (!/^\d+$/.test(values.port) || port > 65535) throw new Error('Invalid HTTP port: ' + values.port);
  const runtime = createOnlineServer({catalog: loadCatalogGames(values.catalog), assets: values.assets,
    stateDirectory: values['state-dir'], origins: values.origin,
    rsaKey: crypto.RsaPrivateKey.from_json(values['rsa-key']), autoRegister: !values['no-auto-register']});
  try {
    for (const route of values.tcp ?? []) {
      const [, slug, portText] = /^([a-z0-9_]+)=(\d+)$/.exec(route) ?? [];
      const tcpPort = Number(portText);
      if (!slug || tcpPort > 65535) throw new Error('Invalid TCP route: ' + route);
      const listener = runtime.createTcpListener(slug);
      listener.listen(tcpPort, '127.0.0.1');
      await once(listener, 'listening');
      console.log(`${slug} TCP on 127.0.0.1:${listener.address().port}`);
    }
    runtime.server.listen(port, '127.0.0.1');
    await once(runtime.server, 'listening');
    console.log(`FunOrb WebSocket server on 127.0.0.1:${runtime.server.address().port}`);
  } catch (error) {
    await runtime.close();
    throw error;
  }
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void runtime.close(); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
