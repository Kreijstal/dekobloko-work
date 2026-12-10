const MAX_QUEUED_BYTES = 128 * 1024;

export async function resolveOnlineGame({game, serverUrl, fetchConfig = globalThis.fetch,
  WebSocketClass = globalThis.WebSocket}) {
  const base = new URL(serverUrl);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if ((base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback)) || base.username || base.password) {
    throw new Error('Online game server must use HTTPS');
  }
  const slug = game.internalName;
  if (!/^[a-z0-9_]+$/.test(slug)) throw new Error('Invalid online game name');
  const socketPath = `/games/${slug}/socket`;
  const response = await fetchConfig(new URL(`/games/${slug}/config`, base), {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Online game configuration returned HTTP ${response.status}`);
  const config = await response.json();
  const modulus = typeof config.loginModulus === 'string' && /^[1-9]\d{153,154}$/.test(config.loginModulus)
    ? BigInt(config.loginModulus) : 0n;
  if (config.version !== 1 || config.game !== slug || config.socketPath !== socketPath
    || config.loginExponent !== '65537' || modulus < (1n << 510n) || modulus >= (1n << 512n)) {
    throw new Error('Invalid online game configuration');
  }
  const socketUrl = new URL(socketPath, base);
  socketUrl.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';

  return {
    loginModulus: config.loginModulus,
    connect({receive, end, fail}) {
      const ws = new WebSocketClass(socketUrl);
      ws.binaryType = 'arraybuffer';
      const pending = [];
      let queuedBytes = 0;
      ws.addEventListener('open', () => {
        for (const bytes of pending.splice(0)) ws.send(bytes);
        queuedBytes = 0;
      });
      ws.addEventListener('message', event => receive(new Uint8Array(event.data)));
      ws.addEventListener('error', () => fail(new Error('Online game socket failed')));
      ws.addEventListener('close', end);
      return {
        write(bytes) {
          if (queuedBytes + ws.bufferedAmount + bytes.length > MAX_QUEUED_BYTES) throw new Error('Online game output limit exceeded');
          if (ws.readyState === 0) {
            pending.push(bytes);
            queuedBytes += bytes.length;
          } else if (ws.readyState === 1) ws.send(bytes);
          else throw new Error('Online game socket is closed');
        },
        close() {
          pending.length = 0;
          if (ws.readyState < 2) ws.close();
        },
      };
    },
  };
}
