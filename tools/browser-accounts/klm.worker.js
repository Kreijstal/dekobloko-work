// Serialized as a classic worker. Only public, immutable artifacts are fetched.
// The conversation and generated answer stay inside this worker and its owner.
const cdn = 'https://cdn.jsdelivr.net/npm/@litertjs/core@2.6.0/';
async function asset(url, hash) {
  const cache = await self.caches?.open('funorb-klm-v1').catch(() => null);
  const cached = await cache?.match(url);
  const response = cached || (await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }));
  if (!response.ok) throw Error('KLM download failed');
  const bytes = await response.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join('') !== hash) {
    await cache?.delete(url);
    throw Error('Unexpected KLM artifact');
  }
  if (!cached && cache) await cache.put(url, new Response(bytes)).catch(() => {});
  return bytes;
}
async function load() {
  const rt = await import(cdn + '+esm');
  self.Module = { locateFile: (name) => cdn + 'wasm/' + name };
  await rt.loadLiteRt(cdn + 'wasm/');
  const tok = await asset(
    'https://huggingface.co/MinimaLabs/KLM-1.6-Chat/resolve/8fb7672abf4334913d92627c1bd2b568e0c7e5c1/tokenizer.json',
    'ae751ad0bb6c5ace7056bddc8ed00246cf7477583f0ac6b8217fb5f61deac91a',
  );
  const file = await asset(
    'https://huggingface.co/litert-community/KLM-1.6-Chat/resolve/99a01750b5ea7b67549778d644f0dfe2a030b55f/KLM-1.6-Chat_int8.litertlm',
    'a0e8ed0a77f4cb92a0b79ad77dcaa609cfba68bece12ff8b5d290f91164dacff',
  );
  const model = await rt.loadAndCompile(convert(file), { accelerator: 'wasm' });
  return { rt, model, codec: tokenizer(JSON.parse(new TextDecoder().decode(tok))) };
}
let engine;
self.onmessage = async ({ data: { text, context, history, expires } }) => {
  try {
    const { rt, model, codec } = await (engine ??= load());
    self.postMessage({ reply: await generate(rt, model.signatures.decode, codec, text, context, history, expires) });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
// The pinned LiteRT-LM container stores int8 weights in a separate section.
// LiteRT.js expects an inline TFLite FlatBuffer. Reuse the external table
// space for a larger buffer vector and append each shared weight only once.
function convert(file) {
  const base = 98304,
    weights = 12533760;
  const d = new DataView(file, base),
    u = (p) => d.getUint32(p, true),
    v = (p) => p - d.getInt32(p, true),
    addr = (p) => p + u(p),
    field = (p, n) => d.getUint16(v(p) + 4 + 2 * n, true);
  const array = (p) => Array.from({ length: u(addr(p)) }, (_, j) => addr(addr(p) + 4 + 4 * j));
  const original = array(56),
    external = array(40);
  const bytes = new Uint8Array(file.byteLength - base + external.length * 16);
  bytes.set(new Uint8Array(file, base, weights - base));
  const out = new DataView(bytes.buffer),
    write = (p, x) => out.setUint32(p, x, true);
  out.setUint16(12, 20, true);
  write(56, 76 - 56);
  write(76, original.length + external.length);
  original.forEach((p, i) => write(80 + i * 4, p - 80 - i * 4));
  // ExternalBuffer tables occupy bytes 76..34652 in this verified graph.
  // Replace them with standard Buffer tables and preserve the original indices.
  const vt = 80 + 4 * (original.length + external.length);
  write(vt, 0x80006);
  write(vt + 4, 4);
  let next = weights - base;
  const offsets = new Map();
  external.forEach((t, i) => {
    const p = vt + 8 + 8 * i,
      off = field(t, 2) ? u(t + field(t, 2)) : 0,
      len = u(t + field(t, 3)),
      id = u(t + field(t, 0)) & 0x7fffffff;
    const slot = 80 + 4 * (original.length + id);
    write(slot, p - slot);
    write(p, p - vt);
    if (offsets.has(off)) {
      write(p + 4, offsets.get(off) - p - 4);
      return;
    }
    offsets.set(off, next);
    write(p + 4, next - p - 4);
    write(next, len);
    bytes.set(new Uint8Array(file, weights + off, len), next + 4);
    next += len + 4;
  });
  // Redirect Tensor.external_buffer to Tensor.buffer via the shared vtable.
  for (const s of array(64))
    for (const t of array(s + field(s, 0))) {
      if (d.getUint16(v(t), true) < 26 || !field(t, 10)) continue;
      out.setUint16(v(t) + 8, 4, true);
      out.setUint16(v(t) + 24, 0, true);
      write(t + 4, original.length + (u(t + 4) & 0x7fffffff));
    }
  return bytes.subarray(0, next);
}
function tokenizer({ model: { vocab, merges } }) {
  const ranks = new Map(merges.map(([a, b], i) => [a + ' ' + b, i]));
  const table = [];
  for (const [s, id] of Object.entries(vocab)) table[id] = s;
  let extra = 256;
  const chars = Array.from({ length: 256 }, (_, i) =>
    String.fromCharCode((i >= 33 && i <= 126) || (i >= 161 && i <= 172) || i >= 174 ? i : extra++),
  );
  const split =
    /'s|'t|'re|'ve|'m|'ll|'d|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+/giu;
  return {
    encode(text) {
      return (text.match(split) ?? []).flatMap((word) => {
        const parts = Array.from(new TextEncoder().encode(word), (b) => chars[b]);
        for (;;) {
          let best = Infinity,
            at = -1;
          for (let j = 1; j < parts.length; j++) {
            const rank = ranks.get(parts[j - 1] + ' ' + parts[j]);
            if (rank < best) {
              best = rank;
              at = j;
            }
          }
          if (at < 0) break;
          parts.splice(at - 1, 2, parts[at - 1] + parts[at]);
        }
        return parts.map((x) => vocab[x]);
      });
    },
    decode(ids) {
      const bytes = Uint8Array.from(ids.map((i) => table[i]).join(''), (c) => chars.indexOf(c));
      return new TextDecoder().decode(bytes);
    },
  };
}
async function generate(rt, runner, codec, text, context, history, expires) {
  // The host may have delivered the fallback while the model was loading.
  if (Date.now() >= expires) return '';
  const encode = codec.encode;
  // KLM ChatML template with thinking disabled. Only the template supplies special IDs.
  const message = (role, body) => [4096, ...encode(role + '\n' + body), 4097, ...encode('\n')];
  // Each prompt token costs a full decode. Keep complete recent exchanges.
  const prior = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = [...message('user', history[i].text), ...message('assistant', history[i].reply)];
    if (prior.length + turn.length > 48) break;
    prior.unshift(...turn);
  }
  const ids = [
    ...message('system', context + ' Chat in one short line under 70 characters.\n\n/no_think'),
    ...prior,
    ...message('user', text),
    4096,
    ...encode('assistant\n'),
    4098,
    ...encode('\n\n'),
    4099,
    ...encode('\n\n'),
  ];
  const tokens = [];
  let cache = {};
  const inputs = runner.getInputDetails();
  const outputs = runner.getOutputDetails();
  for (let pos = 0; pos < ids.length; pos++) {
    if (Date.now() >= expires) {
      tokens.length = 0;
      break;
    }
    const mask = new Float32Array(4096).fill(-1e9, pos + 1);
    const args = inputs.map(({ name, shape }) => {
      if (cache[name]) return cache[name];
      const values =
        name === 'tokens'
          ? Int32Array.of(ids[pos])
          : name === 'input_pos'
            ? Int32Array.of(pos)
            : name === 'mask'
              ? mask
              : new Float32Array(shape.reduce((a, b) => a * b, 1));
      return new rt.Tensor(values, Array.from(shape));
    });
    const results = await runner.run(args);
    args.forEach((a) => a.delete());
    cache = Object.fromEntries(outputs.map((d, i) => [d.name, results[i]]));
    const logits = cache.logits;
    delete cache.logits;
    if (pos === ids.length - 1) {
      const data = await logits.data();
      let best = 0;
      for (let i = 1; i < data.length; i++) if (data[i] > data[best]) best = i;
      logits.delete();
      if (best < 3 || best >= 4096) break;
      tokens.push(best);
      if (tokens.length >= 26 || /[.!?\n]/.test(codec.decode(tokens))) break;
      ids.push(best);
    } else logits.delete();
  }
  Object.values(cache).forEach((t) => t.delete());
  return codec.decode(tokens);
}
