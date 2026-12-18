import {arcanistsMaps, arcanistsRoomMaps, localSimulations, openLocalSimulation} from './local-computer.mjs';
// Browser-local FunOrb JS5 and account server. Wire layouts follow
// dekobloko-work/docs/protocol.md; no external game socket is opened.
import {accountRecordCrc, createEscapeAccountService, localPlayerId} from './escape-account-service.mjs';
import {createArmiesAccountService} from './armies-account-service.mjs';
import {createLocalPrivateChat, computerSeats, createComputerTable, createLocalProfile, createLocalRatings, hasComputerTable, lobbySocial, MatchRecovery} from './catalog-profiles-generated.mjs';

// Clients with the common FunOrb lobby protocol. Dungeon Assault has its own
// asynchronous player directory. Deko Bloko uses the older lobby handshake.
export const LOBBY_GAMES = new Set([
  'arcanistsmulti', 'armiesofgielinor', 'bachelorfridge', 'brickabrac', 'chess', 'dekobloko',
  'kickabout', 'pixelate', 'pool', 'shatteredplans', 'steelsentinels', 'tetralink', 'tombracer',
  'vertigo2', 'virogrid', 'voidhunters', 'zombiedawnmulti',
]);

const GEOBLOX_LOGIN_MODULUS =
  "11973412243201758229960950560686127507773492912549650743509000901608172722598946199955197779881834924802077886527584849063419486935491686535661281977348827";
const GEOBLOX_LOGIN_PRIVATE_EXPONENT =
  8109553727684203492859097509616488820285484587366737830582381433702848327062763166760854493136782393824062638162497760964400970638269465352157742135950977n;

// Games whose members-only JS5 group is XTEA-encrypted with a key only the
// original server knew (escapevector 5:0, holdtheline 10:0, torquing 13:0).
// A member client requests that key (opcode 2) and waits for it forever, so
// these accounts are free-to-play; members' content stays locked.
const ENCRYPTED_MEMBER_DATA = new Set(["escapevector", "holdtheline", "torquing"]);

export { GEOBLOX_LOGIN_MODULUS as LOGIN_MODULUS, ENCRYPTED_MEMBER_DATA };
export function createBrowserGameServer({ game, storage = globalThis.localStorage, fetchAsset = globalThis.fetch,
  diagnostics = {}, authenticate, maxPendingJs5Requests = Infinity, connectRemote, createAccountService }) {
if (game.internalName === 'escapevector') diagnostics.accountProtocol = 'escapevector-local-v1';
const escape = game.internalName === 'escapevector' ? createEscapeAccountService({
  storage, send: frameAccountPacket, close,
}) : null;
const local = !connectRemote && !authenticate && !createAccountService;
const localLobby = local && LOBBY_GAMES.has(game.internalName);
const localRecovery = localLobby && game.internalName === 'dekobloko' ? new MatchRecovery() : null;
const computerMatch = localLobby && hasComputerTable(game.internalName);
const localAiMode = computerMatch ? 'match' : null;
const localAiMaps = localLobby && game.internalName === 'arcanistsmulti' ? arcanistsMaps : null;
let localAiMap = -1;
function setLocalAiMap(index) {
  if (!localAiMaps || !Number.isInteger(index) || index < -1 || index >= localAiMaps.length) return;
  localAiMap = index;
}
let aiLobby = null, rosterListener;
const maxAi = computerMatch ? computerSeats(game.internalName) : 0;
const available = Array.from({length: maxAi}, (_, i) => ({
  playerId: BigInt(i + 2), accountName: i ? 'Computer ' + (i + 1) : 'Computer AI',
  // Steel Sentinels chooses computer designs for the selected technology tier.
  lobbyOptions: game.internalName === 'steelsentinels' ? 7 : 0,
}));
const computers = [];
const privateChat = createLocalPrivateChat(computers, frameAccountPacket, game.name || game.internalName, localAiMaps ?? []);
const lobbyWorld = game.name || (game.internalName === 'dekobloko' ? 'Deko Bloko' : game.internalName);
// Keep the last draw across room changes and rematches. Explicit host
// selections are never rerolled. No game state is written to the ladder.
const rotation = {
  pick(key, count) {
    const last = this[key];
    let value = Math.floor(Math.random() * (count - (last < count && count > 1 ? 1 : 0)));
    if (count > 1 && value >= last) value++;
    return this[key] = value;
  },
};
const nativeResults = localLobby && localSimulations.has(game.internalName);
let ratingListener;
function onLocalRating(listener) { ratingListener = listener; }
const ratings = localLobby && createLocalRatings(game.internalName, storage, available[0], result => ratingListener?.(result));
const accountService = createAccountService?.({game, storage, send: frameAccountPacket, close}) ?? defaultAccountService();

function defaultAccountService() {
  const armies = game.internalName === 'armiesofgielinor';
  if (!local) return armies ? createArmiesAccountService({storage, send: frameAccountPacket}) : null;
  const profileStorage = {
    // All profile records are JSON. Treat an incomplete write as a missing record.
    getItem(key) {
      try {
        const value = storage?.getItem(key) ?? null;
        JSON.parse(value);
        return value;
      } catch { return null; }
    },
    setItem: (key, value) => storage.setItem(key, value),
  };
  const context = {game, storage: profileStorage, send: frameAccountPacket};
  if (armies) return createArmiesAccountService(context);
  return createLocalProfile({...context, legacyScores(player) {
    const {scores} = embeddedAccountData(player);
    return Array.isArray(scores) ? scores : [];
  }});
}

function wakeSocketReaders(state) {
  for (const wake of state.waiters.splice(0)) wake();
  state.onReadable?.();
}

function close(state) {
  if (state.closed) return;
  if (aiLobby === state) aiLobby = null;
  if (!state.loggedOut && localRecovery && state.computerTable?.suspend?.() &&
      localRecovery.hold(state, next => resumeComputerMatch(state, next), () => stopComputerMatch(state))) {
    notifyRoster();
  } else stopComputerMatch(state);
  state.closed = true;
  clearInterval(state.keepalive);
  accountService?.disconnect?.(state, !state.loggedOut);
  state.remote?.close();
  wakeSocketReaders(state);
}

function takeSocketChunks(state) {
  state.size = 0;
  return state.chunks.splice(0);
}

function queueSocketBytes(state, bytes) {
  if (state.closed) return;
  state.chunks.push(bytes);
  state.size += bytes.length;
  wakeSocketReaders(state);
}

function readSocketBytes(state, target, offset, length) {
  let copied = 0;
  while (copied < length && state.size > 0) {
    const chunk = state.chunks[0];
    const take = Math.min(chunk.length, length - copied);
    for (let index = 0; index < take; index += 1) {
      target[offset + copied + index] = (chunk[index] << 24) >> 24;
    }
    state.chunks[0] = chunk.subarray(take);
    if (state.chunks[0].length === 0) state.chunks.shift();
    state.size -= take;
    copied += take;
  }
  return copied;
}

async function waitForSocketBytes(state) {
  while (state.size === 0 && !state.closed && !state.error) {
    await new Promise((resolve) => state.waiters.push(resolve));
  }
  if (state.error) throw state.error;
}

function frameJs5Response(archive, group, container, priority) {
  const unframed = new Uint8Array(5 + container.length);
  unframed[0] = archive;
  unframed[1] = group >>> 24;
  unframed[2] = group >>> 16;
  unframed[3] = group >>> 8;
  unframed[4] = group;
  unframed.set(container, 5);
  if (priority) unframed[5] |= 0x80;
  if (unframed.length <= 512) return unframed;

  const separators = Math.ceil((unframed.length - 512) / 511);
  const framed = new Uint8Array(unframed.length + separators);
  let sourceOffset = 0;
  let targetOffset = 0;
  let blockRemaining = 512;
  while (sourceOffset < unframed.length) {
    const take = Math.min(blockRemaining, unframed.length - sourceOffset);
    framed.set(unframed.subarray(sourceOffset, sourceOffset + take), targetOffset);
    sourceOffset += take;
    targetOffset += take;
    blockRemaining -= take;
    if (blockRemaining === 0 && sourceOffset < unframed.length) {
      framed[targetOffset++] = 0xff;
      blockRemaining = 511;
    }
  }
  return framed;
}

function bytesToBigInt(bytes) {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte & 0xff);
  return value;
}

function bigIntToBytes(value) {
  if (value === 0n) return new Uint8Array([0]);
  const bytes = [];
  while (value > 0n) {
    bytes.push(Number(value & 255n));
    value >>= 8n;
  }
  return Uint8Array.from(bytes.reverse());
}

function modPow(base, exponent, modulus) {
  let result = 1n;
  base %= modulus;
  while (exponent > 0n) {
    if (exponent & 1n) result = (result * base) % modulus;
    base = (base * base) % modulus;
    exponent >>= 1n;
  }
  return result;
}

function readU16(bytes, offset) {
  return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0;
}

function readU32(bytes, offset) {
  return (
    bytes[offset] * 0x1000000 +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  ) >>> 0;
}

function readU64(bytes, offset) {
  return (BigInt(readU32(bytes, offset)) << 32n) |
    BigInt(readU32(bytes, offset + 4));
}

function decodeBase37(value) {
  const alphabet = "_abcdefghijklmnopqrstuvwxyz0123456789";
  const characters = [];
  while (value > 0n) {
    characters.push(alphabet[Number(value % 37n)]);
    value /= 37n;
  }
  return characters.reverse().join("").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function decryptGeobloxXtea(bytes, keys) {
  const output = Uint8Array.from(bytes);
  for (let offset = 0; offset + 7 < output.length; offset += 8) {
    let v0 = readU32(output, offset);
    let v1 = readU32(output, offset + 4);
    let sum = 0xc6ef3720;
    for (let round = 0; round < 32; round += 1) {
      v1 = (v1 - (((sum + keys[(sum & 0x1bc4) >>> 11]) >>> 0) ^
        ((v0 + (((v0 << 4) ^ (v0 >>> 5)) >>> 0)) >>> 0))) >>> 0;
      sum = (sum - 0x9e3779b9) >>> 0;
      v0 = (v0 - (((sum + keys[sum & 3]) >>> 0) ^
        (((((v1 >>> 5) ^ (v1 << 4)) >>> 0) + v1) >>> 0))) >>> 0;
    }
    for (let index = 0; index < 4; index += 1) {
      output[offset + index] = v0 >>> (24 - index * 8);
      output[offset + 4 + index] = v1 >>> (24 - index * 8);
    }
  }
  return output;
}

class GeobloxIsaac {
  constructor(seed) {
    this.mem = new Uint32Array(256);
    this.results = new Uint32Array(256);
    this.a = 0;
    this.b = 0;
    this.c = 0;
    this.count = 0;
    this.results.set(seed.slice(0, 256));
    this.initialize();
  }

  mix(values) {
    let [a, b, c, d, e, f, g, h] = values;
    a ^= b << 11; d = (d + a) >>> 0; b = (b + c) >>> 0;
    b ^= c >>> 2; e = (e + b) >>> 0; c = (c + d) >>> 0;
    c ^= d << 8; f = (f + c) >>> 0; d = (d + e) >>> 0;
    d ^= e >>> 16; g = (g + d) >>> 0; e = (e + f) >>> 0;
    e ^= f << 10; h = (h + e) >>> 0; f = (f + g) >>> 0;
    f ^= g >>> 4; a = (a + f) >>> 0; g = (g + h) >>> 0;
    g ^= h << 8; b = (b + g) >>> 0; h = (h + a) >>> 0;
    h ^= a >>> 9; c = (c + h) >>> 0; a = (a + b) >>> 0;
    return [a >>> 0, b >>> 0, c >>> 0, d >>> 0, e >>> 0, f >>> 0, g >>> 0, h >>> 0];
  }

  initialize() {
    let values = Array(8).fill(0x9e3779b9);
    for (let round = 0; round < 4; round += 1) values = this.mix(values);
    for (let offset = 0; offset < 256; offset += 8) {
      values = values.map((value, index) => (value + this.results[offset + index]) >>> 0);
      values = this.mix(values);
      this.mem.set(values, offset);
    }
    for (let offset = 0; offset < 256; offset += 8) {
      values = values.map((value, index) => (value + this.mem[offset + index]) >>> 0);
      values = this.mix(values);
      this.mem.set(values, offset);
    }
    this.generate();
    this.count = 256;
  }

  generate() {
    this.c = (this.c + 1) >>> 0;
    this.b = (this.b + this.c) >>> 0;
    for (let index = 0; index < 256; index += 1) {
      const x = this.mem[index];
      if ((index & 2) === 0) this.a ^= (index & 1) === 0 ? this.a << 13 : this.a >>> 6;
      else this.a ^= (index & 1) === 0 ? this.a << 2 : this.a >>> 16;
      this.a = (this.a + this.mem[(index + 128) & 255]) >>> 0;
      const y = (this.mem[(x & 0x3fc) >>> 2] + this.a + this.b) >>> 0;
      this.mem[index] = y;
      this.b = (x + this.mem[(y >>> 10) & 255]) >>> 0;
      this.results[index] = this.b;
    }
  }

  next() {
    if (this.count === 0) {
      this.generate();
      this.count = 256;
    }
    return this.results[--this.count] >>> 0;
  }
}

function frameAccountPacket(state, opcode, payload) {
  if (state.closed) return;
  const lengths = { 0: 0, 1: 16, 2: -2, 3: -1, 4: -1, 5: -1, 6: -2, 7: -1, 8: -2, 9: -1, 10: -1, 11: -1, 12: -1, 13: -1, 14: 0, 15: 0, 16: -1, 17: -1, 18: 1 };
  const framing = state.computerTable?.serverLengths?.[opcode] ?? accountService?.serverLengths?.[opcode] ?? lengths[opcode] ?? (payload.length ? -1 : 0);
  const bytes = [(opcode + state.outboundIsaac.next()) & 255];
  if (framing === -1) bytes.push(payload.length & 255);
  if (framing === -2) bytes.push(payload.length >>> 8, payload.length & 255);
  bytes.push(...payload);
  queueSocketBytes(state, Uint8Array.from(bytes));
}

function embeddedAccountData(state) {
  const account = state.accountName || "Browser Player";
  const key = `funorb.account.${game.internalName}.${account.toLowerCase()}`;
  try {
    return JSON.parse(storage.getItem(key) || (game.internalName === "geoblox" ? storage.getItem(`geoblox.account.data.${account.toLowerCase()}`) : null)) || {};
  } catch {
    return {};
  }
}

function saveEmbeddedAccountData(state, data) {
  const account = state.accountName || "Browser Player";
  storage.setItem(
    `funorb.account.${game.internalName}.${account.toLowerCase()}`,
    JSON.stringify(data),
  );
}

function notifyRoster() {
  rosterListener?.({count: computers.length, limit: maxAi, inLobby: !!aiLobby,
    watching: !!aiLobby?.watching, playing: !!aiLobby?.playing});
}

function onLocalAiChange(listener) {
  rosterListener = listener;
  notifyRoster();
}

// Seated computers leave the available-player list but stay online in Friends.
function friendLocation(name) {
  const key = lobbySocial.key(name);
  return computers.some(bot => lobbySocial.key(bot.accountName) === key) ? lobbyWorld : '';
}

function updateComputerFriend(state, bot) {
  const key = lobbySocial.key(bot.accountName);
  const friend = state.contacts?.friends.find(name => lobbySocial.key(name) === key);
  if (friend) frameAccountPacket(state, 13, lobbySocial.friend(friend, friendLocation(friend)));
}

function addLocalAiPlayer() {
  if (aiLobby?.playing || computers.length >= maxAi) return false;
  const bot = {...available[computers.length]};
  computers.push(bot);
  if (aiLobby) {
    frameAccountPacket(aiLobby, 10, ratings.roster(bot));
    updateComputerFriend(aiLobby, bot);
    if (!aiLobby.playing) aiLobby.computerTable?.setComputer?.(bot, true);
  }
  notifyRoster();
  return true;
}

function removeLocalAiPlayer() {
  if (aiLobby?.playing || !computers.length) return false;
  const bot = computers.pop();
  if (aiLobby) {
    updateComputerFriend(aiLobby, bot);
    const seated = aiLobby.seated?.has(bot.playerId);
    if (!aiLobby.playing) aiLobby.computerTable?.setComputer?.(bot, false);
    if (!seated) frameAccountPacket(aiLobby, 10, [6, 0, 0, 0, 0, 0, 0, 0, Number(bot.playerId), 0]);
  }
  notifyRoster();
  return true;
}

// Compatibility for older launchers with a checkbox.
function setLocalAiPlayer(enabled) {
  if (enabled && !computers.length) addLocalAiPlayer();
  if (!enabled) while (removeLocalAiPlayer()) {}
}

function observeWizard(seat, action) {
  const match = aiLobby?.chatBattle;
  if (!match || !aiLobby.playing || !Number.isInteger(seat) || seat < 0 || seat >= match.ids.length) return;
  match.actions.set(match.ids[seat], action);
}

function beginTable(state, rated, watching = false) {
  state.watching = watching;
  state.seated = new Set();
  let connection = state;
  if (localRecovery) state.bindConnection = next => { connection = next; };
  state.localMatch = ratings.begin(state, rated, () => {
    frameAccountPacket(connection, 10, ratings.personal(connection));
    for (const peer of [connection, ...computers]) {
      if (connection.seated.has(peer.playerId)) frameAccountPacket(connection, 10, ratings.roster(peer, true));
    }
  });
  // Only game traffic from this table can start play. Account replies such
  // as Steel Sentinels mission progress also use opcodes above 50.
  function sendMatchPacket(to, opcode, payload) {
    if (!connection.localMatch) return;
    if (opcode === 10 && (payload[0] === 6 || payload[0] === 5)) {
      const id = readU64(payload, 1);
      if (payload[0] === 6) connection.seated.add(id);
      else {
        connection.seated.delete(id);
        const peer = id === connection.playerId ? connection : computers.find(bot => bot.playerId === id);
        if (!peer) return; // Removed from the local roster altogether.
        payload = ratings.roster(peer);
      }
    }
    if (localAiMaps && opcode === 57) connection.chatArena = localAiMaps[payload[0]];
    if (!connection.playing && opcode >= 50) {
      connection.playing = true;
      notifyRoster();
    }
    frameAccountPacket(to === state ? connection : to, opcode, payload);
    if (opcode === 11 && to === state) privateChat.broadcast(connection, payload);
  }
  function onRematch() {
    const match = connection.localMatch;
    if (!match) return;
    if (match.rated && game.internalName === 'dekobloko') {
      frameAccountPacket(connection, 10, [23, ...connection.localLobbyPlayer.id]);
    }
    match.close();
    match.rated = false;
    connection.chatBattle = null;
    connection.playing = false;
    notifyRoster();
  }
  const openSimulation = (options, bots, watch, returnToRoom) => {
    if (localAiMaps) {
      const seats = watch ? bots : [connection, ...bots];
      connection.chatBattle = {ids: seats.map(peer => peer.playerId), actions: new Map()};
    }
    return openLocalSimulation(game.internalName,
      state.localLobbyPlayer.name, encodeCp1252(bots[0].accountName),
      (op, bytes) => sendMatchPacket(state, op, bytes), connection.localMatch.rated,
      localAiMap, options, bots.length, watch, rotation, returnToRoom);
  };
  state.computerTable = createComputerTable(game, state, computers, accountService,
    sendMatchPacket, state.localMatch, openSimulation, rotation, watching, onRematch);
  if (!rated && game.internalName === 'dekobloko') frameAccountPacket(state, 10, [23, ...state.localLobbyPlayer.id]);
  return localAiMaps ? arcanistsRoomMaps.indexOf(localAiMap) : undefined;
}

function resumeComputerMatch(previous, state) {
  state.seated = previous.seated;
  state.localMatch = previous.localMatch;
  state.computerTable = previous.computerTable;
  state.watching = previous.watching;
  state.bindConnection = previous.bindConnection;
  state.bindConnection(state);
  previous.computerTable = previous.localMatch = previous.bindConnection = null;
  if (!state.localMatch.rated) frameAccountPacket(state, 10, [23, ...state.localLobbyPlayer.id]);
  state.computerTable.resume();
  return true;
}

function spectateLocalAi() {
  const state = aiLobby;
  if (!state || state.playing || computers.length < 2) return false;
  if (game.internalName === 'zombiedawnmulti' && computers.length === 3) return false;
  const selected = state.computerTable?.options;
  if (selected) {
    // Leave the host seat before accepting the separate spectator opening.
    state.computerTable.handle(11, Uint8Array.of(9, 0, 1));
    stopComputerMatch(state);
  }
  const arena = beginTable(state, false, true);
  const started = state.computerTable.spectate(arena, selected);
  if (!started) stopComputerMatch(state);
  notifyRoster();
  return started;
}

function sendLocalRating(state) {
  frameAccountPacket(state, 10, ratings.personal(state));
  for (const peer of [state, ...computers]) {
    if (!state.seated?.has(peer.playerId)) frameAccountPacket(state, 10, ratings.roster(peer));
  }
}

function stopComputerMatch(state, restore = true) {
  if (state.watching) frameAccountPacket(state, 10, [9, 0, 1, 0]);
  if (game.internalName === 'dekobloko' && state.localMatch && !state.localMatch.rated) {
    // Restore the no-player sentinel before the old client exits the lobby.
    frameAccountPacket(state, 10, [23, ...Array(8).fill(255)]);
  }
  state.localMatch?.close();
  state.localMatch = null;
  state.computerTable?.close();
  state.computerTable = null;
  // Spectating and replacing a table can dispose of the entire local
  // service, so there may be no individual room departure packets.
  if (restore && state === aiLobby && state.seated?.size) {
    for (const peer of [state, ...computers]) {
      if (state.seated.has(peer.playerId)) frameAccountPacket(state, 10, ratings.roster(peer));
    }
  }
  state.chatBattle = null;
  state.seated = null;
  state.bindConnection = null;
  state.playing = state.watching = false;
  notifyRoster();
}

function handleLocalLobby(state, opcode, payload) {
  if (opcode === 9) {
    stopComputerMatch(state, false);
    if (game.internalName === 'steelsentinels') state.lobbyOptions ??= 7;
    // Mirror the online lobby's entry sequence, with the computer opt-in.
    const id = new Uint8Array(8);
    new DataView(id.buffer).setBigUint64(0, state.playerId);
    const name = encodeCp1252(state.accountName.slice(0, 117));
    state.localLobbyPlayer = {id, name};
    frameAccountPacket(state, 14, []);
    const {rating, games} = ratings.read().get(state);
    ratingListener?.({rating, games});
    // Deko Bloko needs its identity only while in a room.
    if (game.internalName !== 'dekobloko') frameAccountPacket(state, 10, [23, ...id]);
    aiLobby = state;
    notifyRoster();
    const resuming = localRecovery?.has(state);
    if (!resuming) sendLocalRating(state);
    state.contacts = lobbySocial.profile(embeddedAccountData(state).contacts ??
      {visibility: 0});
    lobbySocial.initialize(state.contacts, body => frameAccountPacket(state, 13, body), lobbyWorld, friendLocation);
    if (resuming) {
      localRecovery.resume(state);
      sendLocalRating(state);
    }
  } else if (opcode === 13 && state.localLobbyPlayer && state.contacts) {
    if (lobbySocial.update(state.contacts, state.accountName, payload,
        body => frameAccountPacket(state, 13, body), friendLocation)) {
      saveEmbeddedAccountData(state, {...embeddedAccountData(state), contacts: state.contacts});
    }
  } else if (opcode === 12 || opcode === 15) {
    // Clients wait for a broadcast even for their own text and quick chat.
    if (!state.localLobbyPlayer || payload[0] !== 0) return true;
    const quick = opcode === 15;
    if (quick ? payload.length !== 3 : payload.length < 3 || !payload[1] || payload[1] > 80) return true;
    const {id, name} = state.localLobbyPlayer;
    const message = [0, 0, ...id, 0, ...name, 0, ...payload.subarray(1)];
    if (message.length <= 255) {
      frameAccountPacket(state, quick ? 12 : 11, message);
      if (!quick) privateChat.broadcast(state, message);
    }
  } else if (opcode === 10) {
    if (aiLobby === state) aiLobby = null;
    state.localLobbyPlayer = null;
    notifyRoster();
    frameAccountPacket(state, 15, []);
  } else if (opcode === 11 && (payload[0] === 0 || payload[0] === 4)) {
    const rated = payload[0] === 0;
    if (aiLobby === state && computerMatch) {
      const arena = beginTable(state, rated);
      if (rated) state.computerTable.prepareRated(arena);
      else state.computerTable.host(payload, arena);
      return true;
    }
    if (aiLobby === state) aiLobby = null;
    state.localLobbyPlayer = null;
    notifyRoster();
    frameAccountPacket(state, 15, []);
    frameAccountPacket(state, 9, [...encodeCp1252('Multiplayer games require an online server. This lobby is local to your browser.'), 0]);
  } else {
    return false;
  }
  return true;
}

function handleEmbeddedAccountPacket(state, opcode, payload) {
  if (escape) return escape.handle(state, opcode, payload);
  if (opcode === 0) { frameAccountPacket(state, 0, []); return; }
  if ((local || authenticate) && (opcode === 1 || opcode === 17)) {
    state.loggedOut = true;
    close(state);
    return;
  }
  if (opcode === 2 && payload.length === 3) { answerArchiveKeyRequest(state, payload[0], readU16(payload, 1)); return; }
  if (local && state.accountName && state.playerId == null) state.playerId = localPlayerId(state.accountName);
  // 243 is the end of a practice match without a ladder result.
  if (nativeResults && opcode >= 240 && opcode <= 243) {
    if (game.internalName === 'voidhunters' && opcode !== 243) return;
    if (state.playing && !state.watching) {
      if (opcode !== 243) state.localMatch?.result(opcode === 242 ? -1 : opcode - 240);
      state.computerTable?.handle(opcode, payload);
    }
    return;
  }
  // Private chat belongs to the account even while a table handles room chat.
  if (localLobby && (opcode === 12 || opcode === 15) && payload[0] === 2) {
    if (state.localLobbyPlayer && state.contacts) privateChat(state, opcode, payload);
    return;
  }
  if (state.localMatch) {
    // An automatic reconnect may be followed by the normal request for the
    // room list. It must not dispose of the table we just reattached.
    if (state.resumedOnLogin && opcode === 9) {
      state.resumedOnLogin = false;
      return;
    }
    if (opcode >= 58) state.resumedOnLogin = false;
    if (state.playing && game.internalName === 'pixelate' && opcode === 60) state.localMatch.result(1);
    // A new room can be requested directly from the results screen.
    if (opcode === 9 || opcode === 10 || (opcode === 11 && (payload[0] === 0 || payload[0] === 4))) {
      stopComputerMatch(state, opcode === 11);
    } else if (state.computerTable?.handle(opcode, payload)) {
      if (state.computerTable.left) stopComputerMatch(state);
      return;
    }
  }
  if (accountService?.handle(state, opcode, payload)) return;
  if (local && opcode === 7) {
    // Rankings are a blocking request even for clients without a lobby.
    frameAccountPacket(state, 6, ratings && payload[0] === 0
      ? ratings.read().leaderboard(state, payload[1]) : [payload[0], 0]);
    return;
  }
  if (localLobby && handleLocalLobby(state, opcode, payload)) return;
  const data = embeddedAccountData(state);
  data.achievements ??= [];
  data.scores ??= [];
  // CRC-checked user preferences, shared by the FunOrb account clients: a
  // read ([0]) is answered with [0, length, bytes, crc]; a write is
  // acknowledged with its crc. Clients gate their logged-in state on the read
  // (Zombie Dawn stayed at "Logging in..." while it was answered for AOG only).
  if (opcode === 6) {
    const intBytes = value => [value >>> 24, value >>> 16, value >>> 8, value];
    if (payload.length === 1 && payload[0] === 0) {
      const preferences = Array.isArray(data.preferences) && data.preferences.length <= 249 ? data.preferences : [];
      const reply = [0, preferences.length, ...preferences];
      frameAccountPacket(state, 5, [...reply, ...intBytes(accountRecordCrc(reply))]);
    } else if (payload[0] === 1 && payload[1] <= 249 && payload.length === payload[1] + 6 &&
      accountRecordCrc(payload.subarray(0, -4)) === readU32(payload, payload.length - 4)) {
      data.preferences = Array.from(payload.subarray(2, -4));
      saveEmbeddedAccountData(state, data);
      frameAccountPacket(state, 5, [1, ...payload.subarray(-4)]);
    }
    return;
  }
  if (opcode === 4) {
    if (payload.length === 23 && payload[0] === 1) {
      if (local && accountRecordCrc(payload.subarray(0, -4)) !== readU32(payload, 19)) return;
      if (!data.achievements.includes(payload[1])) data.achievements.push(payload[1]);
      data.achievements.sort((a, b) => a - b);
      saveEmbeddedAccountData(state, data);
      // Older Deko Bloko disconnects on an unsolicited achievement acknowledgement.
      if (local && game.internalName !== 'dekobloko') frameAccountPacket(state, 3, [1]);
      return;
    }
    const masks = new Int32Array(Math.max(1, Math.ceil((Math.min(255, Math.max(-1, ...data.achievements)) + 1) / 32)));
    for (const index of data.achievements) if (index >= 0 && index < 256) masks[index >>> 5] |= 1 << (index & 31);
    const reply = [0, masks.length];
    for (const mask of masks) reply.push(mask >>> 24, mask >>> 16, mask >>> 8, mask);
    frameAccountPacket(state, 3, reply);
    return;
  }
  if (opcode === 3 && payload[0] === 5 && payload.length >= 6) {
    const key = readU16(payload, 2);
    const rows = payload[4];
    const valueColumns = payload[5];
    const result = [0, key >>> 8, key, 1];
    // Submission ids acknowledge a record; they are not leaderboard keys.
    const scores = data.scores.slice().sort((a, b) => b.score - a.score).slice(0, rows);
    result.push(scores.length);
    for (const entry of scores) {
      const score = Math.max(0, Number(entry.score) || 0);
      result.push(0);
      let bigScore = BigInt(score);
      for (let shift = 56n; shift >= 0n; shift -= 8n) result.push(Number(bigScore >> shift) & 255);
      for (let column = 0; column < valueColumns; column += 1) {
        const raw = Number(entry.values?.[column] ?? (column === 0 ? entry.raw : 0)) || 0;
        result.push(raw >>> 24, raw >>> 16, raw >>> 8, raw);
      }
    }
    frameAccountPacket(state, 2, result);
    return;
  }
  if (opcode === 3 && payload[0] === 1 && payload.length >= 3) {
    const key = readU16(payload, 1);
    const variant = readU16(payload, 3);
    const count = payload[23];
    if (count > 0 && payload.length >= 28 + count * 4) {
      const raw = readU32(payload, 24);
      const score = variant === 1 ? raw >>> 8 : variant === 0 ? Math.floor(raw / 8) : 0;
      if (score >= 0) {
        const values = [];
        for (let i = 0; i < count && 28 + i * 4 <= payload.length; i++) values.push(readU32(payload, 24 + i * 4));
        data.scores.unshift({ key, variant, score: ["geoblox", "dekobloko"].includes(game.internalName) ? score : raw, raw, values, savedAt: Date.now() });
        data.scores = data.scores.slice(0, 100);
        saveEmbeddedAccountData(state, data);
      }
    }
    frameAccountPacket(state, 2, [1, key >>> 8, key, 0, 0, 0, 0, 0, 0, 0, 0]);
    return;
  }
  if (opcode === 5 && payload[0] === 1 && payload.length >= 3) {
    if (local && game.internalName !== 'dekobloko') {
      // The client queues signed-smart level indices by pack. Only a matching
      // ack unlinks the queued result, and the next level is index + 1.
      const width = payload[2] < 128 ? 1 : 2;
      if (payload.length !== 22 + width ||
          accountRecordCrc(payload.subarray(0, -4)) !== readU32(payload, payload.length - 4)) return;
      const level = width === 1 ? payload[2] - 64 : readU16(payload, 2) - 49152;
      if (level >= 0) {
        const pack = payload[1];
        data.levelsByPack ??= {};
        data.levelsByPack[pack] = Math.max(data.levelsByPack[pack] ?? 0, level + 1);
        saveEmbeddedAccountData(state, data);
      }
      frameAccountPacket(state, 4, payload.subarray(0, 2 + width));
      return;
    }
    const tag = payload[2];
    const stage = (tag & 0xc0) === 0x40 ? tag & 63
      : (tag & 0xc0) === 0xc0 && payload.length >= 4 ? ((tag & 63) << 8) | payload[3] : null;
    if (stage !== null) { data.progress = Math.max(Number(data.progress) || 0, stage); saveEmbeddedAccountData(state, data); }
    return;
  }
  if (opcode === 5 && payload[0] === 2) {
    const requestId = payload[2] || 0;
    const progress = Math.max(Number(data.progress) || 0, data.levelsByPack?.[requestId] ?? 0);
    // Int-array reply: kind 0, the request id, then the little-endian values.
    // Kind 1 is a level-result ack; a client reading it with no matching
    // pending result closes and reconnects (Brick-A-Brac uses request id 1).
    frameAccountPacket(state, 4, [0, requestId, progress, progress >>> 8, progress >>> 16, progress >>> 24]);
  }
}

// The client waits for this reply before it reads the group. Sixteen zero
// bytes mean "not encrypted". A group that is XTEA-encrypted with a key only
// the original server knew must not get a zero key (the client would parse
// ciphertext and crash), so it stays unanswered; see ENCRYPTED_MEMBER_DATA.
function answerArchiveKeyRequest(state, archive, group) {
  const url = `${game.assetRoot}/${archive}-${group}.bin${game.assetVersion ? `?v=${game.assetVersion}` : ""}`;
  state.requestChain = state.requestChain.then(async () => {
    if (state.closed) return;
    const response = await fetchAsset(url);
    if (!response.ok) return;
    const container = new Uint8Array(await response.arrayBuffer());
    if (!plainJs5Container(container)) return;
    frameAccountPacket(state, 1, Array(16).fill(0));
  }).catch(error => { state.error = error; wakeSocketReaders(state); });
}

function plainJs5Container(container) {
  if (container.length < 5) return false;
  const kind = container[0];
  if (kind === 0) return true;
  if (container.length < 15) return false;
  // Compressed payloads start after the 9-byte header: bzip2 "1AY&SY"
  // (headerless stream) or the gzip magic. Ciphertext has neither.
  if (kind === 1) return container[9] === 0x31 && container[10] === 0x41 && container[11] === 0x59 &&
    container[12] === 0x26 && container[13] === 0x53 && container[14] === 0x59;
  if (kind === 2) return container[9] === 0x1f && container[10] === 0x8b;
  return false;
}

function processEmbeddedAccountPackets(state) {
  const fixedLengths = new Map([[0, 0], [1, 0], [7, 2], [9, 0], [10, 0], [17, 0], [58, 0], [59, 1], [61, 0], [62, 0], [63, 0]]);
  // Opcode 2 is the archive key request: archive byte, group short.
  fixedLengths.set(2, 3);
  if (nativeResults) for (const result of [240, 241, 242, 243]) fixedLengths.set(result, 0);
  // Void Hunters reports entering and leaving offline play while connected.
  // Its empty status packet can arrive before the first lobby request.
  if (local && game.internalName === 'voidhunters') {
    fixedLengths.set(57, 0);
    fixedLengths.set(69, 1);
    fixedLengths.set(71, 0);
  }
  while (state.outgoing.length > 0 && !state.closed) {
    const pending = state.pendingAccountPacket;
    const decodedOpcode = pending?.decodedOpcode ??
      ((state.outgoing[0] - (state.inboundIsaac.next() & 255)) & 255);
    let header = 1;
    let length;
    if (decodedOpcode === 3) {
      if (state.outgoing.length < 2) {
        state.pendingAccountPacket = { decodedOpcode };
        return;
      }
      length = state.outgoing[1] === 5 ? 6 : state.outgoing[1];
      header = state.outgoing[1] === 5 ? 1 : 2;
    } else if (decodedOpcode === 5) {
      if (state.outgoing.length < 2) {
        state.pendingAccountPacket = { decodedOpcode };
        return;
      }
      length = state.outgoing[1] === 2 ? 3 : state.outgoing[1];
      header = state.outgoing[1] === 2 ? 1 : 2;
    } else {
      length = state.computerTable?.clientLengths?.[decodedOpcode] ?? accountService?.clientLengths?.[decodedOpcode] ?? fixedLengths.get(decodedOpcode) ?? -1;
      if (length < 0) {
        header = 1 - length;
        if (state.outgoing.length < header) {
          state.pendingAccountPacket = { decodedOpcode };
          return;
        }
        length = header === 2 ? state.outgoing[1] : readU16(state.outgoing, 1);
      }
    }
    if (state.outgoing.length < header + length) {
      state.pendingAccountPacket = { decodedOpcode, header, length };
      return;
    }
    state.pendingAccountPacket = null;
    state.outgoing.splice(0, header);
    const payload = Uint8Array.from(state.outgoing.splice(0, length));
    handleEmbeddedAccountPacket(state, decodedOpcode, payload);
  }
}

function parseEmbeddedLogin(body) {
  if (body.length < 16) throw new Error("Truncated login prefix");
  let offset = 13;
  while (offset < body.length && body[offset++] !== 0) {}
  if (body[12] & 0x10) {
    if (body[offset++] !== 0) throw new Error("Invalid login token marker");
    while (offset < body.length && body[offset++] !== 0) {}
  }
  const rsaLength = readU16(body, offset);
  offset += 2;
  const cipher = body.slice(offset, offset + rsaLength);
  offset += rsaLength;
  if (!rsaLength || offset > body.length) throw new Error("Truncated RSA login block");
  const modulus = BigInt(GEOBLOX_LOGIN_MODULUS);
  const plain = bigIntToBytes(
    modPow(bytesToBigInt(cipher), GEOBLOX_LOGIN_PRIVATE_EXPONENT, modulus),
  );
  if (plain[0] !== 10) throw new Error(`Invalid embedded login RSA marker ${plain[0]}`);
  const keys = [1, 5, 9, 13].map((position) => readU32(plain, position));
  const decrypted = decryptGeobloxXtea(body.slice(offset), keys);
  const declaredLength = readU16(plain, 17);
  if (plain.length < 19 || declaredLength > decrypted.length) throw new Error("Truncated login payload");
  const inner = decrypted.slice(0, declaredLength);
  if (inner.length < 42 || readU16(plain, 17) > inner.length) throw new Error("Truncated login payload");
  const clientSeed = [0, 4, 8, 12].map((position) => readU32(inner, position));
  let username = "Browser Player";
  let usernameRaw = null;
  const credentialsOffset = 42;
  let stringName = null;
  if (inner[credentialsOffset] === 0) {
    const end = inner.indexOf(0, credentialsOffset + 1);
    if (end > credentialsOffset + 1 && inner.length - end - 1 >= 14) {
      const candidate = new TextDecoder("windows-1252").decode(inner.slice(credentialsOffset + 1, end));
      if ([...candidate].every(char => char.charCodeAt(0) >= 32)) stringName = candidate;
    }
  }
  if (stringName) username = stringName;
  else if (inner.length >= credentialsOffset + 22) {
    usernameRaw = readU64(inner, credentialsOffset);
    username = decodeBase37(usernameRaw) || username;
  } else throw new Error("Truncated login credentials");
  return { keys, clientSeed, inner, username, usernameRaw };
}

function createBrowserJs5Socket({challenge = 0x47454f424c4f5801n, onReadable} = {}) {
  const state = {
    chunks: [],
    size: 0,
    waiters: [],
    closed: false,
    error: null,
    handshakeComplete: false,
    outgoing: [],
    requestChain: Promise.resolve(),
    protocol: null,
    challenge,
    onReadable,
    pendingJs5Requests: 0,
    login: null,
  };
  if (!onReadable) {
    diagnostics.sockets ??= [];
    diagnostics.sockets.push(state);
  }
  return state;
}

function processBrowserJs5Writes(state) {
  if (state.closed) throw new Error("Socket is closed");
  if (!state.handshakeComplete) {
    const hasPreamble = state.outgoing[0] === 12;
    const opcodeOffset = hasPreamble ? 8 : 0;
    if (state.outgoing.length <= opcodeOffset) return;
    const opcode = state.outgoing[opcodeOffset];
    if (hasPreamble && game.js5GameId !== undefined && readU16(state.outgoing, 3) !== game.js5GameId) {
      throw new Error(`Game handshake id mismatch for ${game.internalName}`);
    }
    if (opcode === 15) {
      if (state.outgoing.length < opcodeOffset + 5) return;
      const crc = readU32(state.outgoing, opcodeOffset + 1);
      if (crc !== (game.gamecrc >>> 0)) throw new Error(`JS5 game CRC mismatch for ${game.internalName}`);
      state.outgoing.splice(0, opcodeOffset + 5);
      state.protocol = "js5";
      state.handshakeComplete = true;
      queueSocketBytes(state, new Uint8Array([0]));
    } else if (opcode === 17 && !hasPreamble) {
      state.outgoing.shift();
      state.protocol = "jaggrab";
      state.handshakeComplete = true;
    } else if (opcode === 14) {
      if (state.outgoing.length < opcodeOffset + 2) return;
      state.outgoing.splice(0, opcodeOffset + 2);
      state.protocol = "account";
      state.handshakeComplete = true;
      const challenge = bigIntToBytes(state.challenge);
      const reply = new Uint8Array(9);
      reply.set(challenge, reply.length - challenge.length);
      queueSocketBytes(state, reply);
    } else {
      throw new Error(`Unexpected embedded server handshake opcode ${opcode}`);
    }
  }

  if (state.protocol === "jaggrab") {
    if (state.outgoing.length > 2048) throw new Error("Oversized JAGGRAB request");
    const request = new TextDecoder().decode(Uint8Array.from(state.outgoing));
    if (!request.endsWith("\n\n")) return;
    const path = /^JAGGRAB ([^\r\n]+)\n\n$/.exec(request)?.[1]?.split("?")[0];
    if (path !== "/countrylist.ws" && path !== "/motd") throw new Error(`Unsupported local JAGGRAB resource ${path}`);
    // Offline profiles have no country routing or server announcements. EOF
    // is a valid empty document, and avoids a background native exception.
    state.outgoing.length = 0;
    close(state);
    return;
  }

  if (state.protocol === "account") {
    while (state.outgoing.length >= 3 && !state.login) {
      const opcode = state.outgoing[0];
      if (opcode !== 16 && opcode !== 18) {
        throw new Error(`Unexpected GeoBlox login opcode ${opcode}`);
      }
      const length = readU16(state.outgoing, 1);
      if (state.outgoing.length < length + 3) return;
      state.outgoing.splice(0, 3);
      const body = Uint8Array.from(state.outgoing.splice(0, length));
      const authenticated = authenticate?.(body, state.challenge, opcode);
      if (authenticate && !authenticated) {
        const message = encodeCp1252('Invalid username or password.');
        queueSocketBytes(state, Uint8Array.from([3, message.length + 1, ...message, 0]));
        close(state);
        return;
      }
      state.login = authenticated?.login ?? parseEmbeddedLogin(body);
      state.inboundIsaac = new GeobloxIsaac(state.login.clientSeed);
      state.outboundIsaac = new GeobloxIsaac(
        state.login.clientSeed.map((value) => (value + 50) >>> 0),
      );
      const previousName = authenticate ? null : storage.getItem("funorb.account.name") || storage.getItem("geoblox.account.name");
      const reconnectId = state.login.usernameRaw;
      if (authenticated) escape?.registerProfile(authenticated.name);
      const identity = authenticated ?? escape?.login(state.login, previousName, opcode);
      const name = identity?.name || (opcode === 18 && previousName && reconnectId !== null &&
        (reconnectId <= 0xffffn || reconnectId === localPlayerId(previousName))
        ? previousName
        : state.login.username || previousName || "Browser Player");
      state.accountName = name;
      state.playerId = identity?.playerId ?? (local ? localPlayerId(name) : 1n);
      if (!authenticate) storage.setItem("funorb.account.name", name);
      const nameBytes = encodeCp1252(name);
      // Membership days (365, the u16 after two flag bytes). A member of an
      // ENCRYPTED_MEMBER_DATA game would wait forever for the unknown key.
      const memberDays = authenticated?.memberDays ?? (ENCRYPTED_MEMBER_DATA.has(game.internalName) ? 0 : 365);
      const payload = Uint8Array.from([
        ...Array.from({length: 8}, (_, index) => Number(state.playerId >> BigInt(56 - index * 8) & 255n)),
        0, 0, memberDays >>> 8, memberDays & 255,
        0, 0,
        // Login flag 4 requests two status bytes, a counter and a length-prefixed
        // unlock mask. An empty mask must still precede the display name.
        ...(body[12] & 4 ? [0, 0, 0, 0, 0, 0, 0, 0] : []),
        ...nameBytes, 0,
        0,
      ]);
      queueSocketBytes(state, Uint8Array.from([0, payload.length, ...payload]));
      accountService?.onLogin?.(state, opcode);
      if (opcode === 18 && localRecovery?.has(state)) {
        handleLocalLobby(state, 9, []);
        state.resumedOnLogin = true;
      }
      diagnostics.account = { name, connected: true, game: game.internalName };
      state.keepalive = setInterval(() => {
        if (!state.closed && !state.error) frameAccountPacket(state, 0, []);
      }, 10000);
      state.keepalive.unref?.();
    }
    // Packet decoding is installed next; retaining bytes here is important
    // because the client can send its first ISAAC packet in the same write.
    if (state.login && state.outgoing.length) processEmbeddedAccountPackets(state);
    return;
  }

  while (state.outgoing.length >= 6) {
    const request = state.outgoing.splice(0, 6);
    const opcode = request[0];
    if (opcode === 4) { state.xorKey = request[1]; continue; }
    if (opcode === 7) { state.closed = true; wakeSocketReaders(state); return; }
    if (opcode === 2 || opcode === 3 || opcode === 6) continue;
    if (opcode !== 0 && opcode !== 1) {
      throw new Error(`Unexpected JS5 request opcode ${opcode}`);
    }
    if (state.pendingJs5Requests >= maxPendingJs5Requests) throw new Error('Too many queued JS5 requests');
    state.pendingJs5Requests += 1;
    const archive = request[1];
    const group = (
      request[2] * 0x1000000 +
      (request[3] << 16) +
      (request[4] << 8) +
      request[5]
    ) >>> 0;
    diagnostics.requests ??= [];
    diagnostics.requests.push(`${archive}/${group}`);
    if (diagnostics.requests.length > 200) diagnostics.requests.shift();
    state.requestChain = state.requestChain.then(async () => {
      if (state.closed) return;
      const response = await fetchAsset(`${game.assetRoot}/${archive}-${group}.bin${game.assetVersion ? `?v=${game.assetVersion}` : ""}`);
      if (!response.ok) {
        throw new Error(`Missing ${game.name} JS5 archive ${archive}:${group}`);
      }
      let container = new Uint8Array(await response.arrayBuffer());
      if (archive !== 255 && container.length >= 5) {
        const view = new DataView(
          container.buffer,
          container.byteOffset,
          container.byteLength,
        );
        const compressedLength = view.getUint32(1);
        const containerLength = (container[0] === 0 ? 5 : 9) + compressedLength;
        if (container.length < containerLength) {
          throw new Error(
            `Truncated ${game.name} JS5 archive ${archive}:${group}`,
          );
        }
        container = container.subarray(0, containerLength);
      }
      queueSocketBytes(
        state,
        frameJs5Response(archive, group, container, opcode === 0).map(byte => byte ^ (state.xorKey || 0)),
      );
    }).catch((error) => {
      state.error = error;
      wakeSocketReaders(state);
    }).finally(() => {
      state.pendingJs5Requests -= 1;
    });
  }
}

function install(jvm) {
  const handleException = jvm.handleException.bind(jvm);
  jvm.handleException = (error, pc, thread) => {
    diagnostics.exceptions ??= [];
    const entry = {type: error?.type, message: String(error?.message || ""), pc,
      stack: thread?.callStack?.items?.slice(-5).map(frame => ({class: frame.className, method: frame.method?.name, pc: frame.pc}))};
    const previous = diagnostics.exceptions.at(-1);
    if (previous && previous.type === entry.type && previous.message === entry.message && previous.pc === entry.pc && JSON.stringify(previous.stack) === JSON.stringify(entry.stack)) {
      previous.count = (previous.count || 1) + 1;
    } else {
      diagnostics.exceptions.push(entry);
      if (diagnostics.exceptions.length > 100) diagnostics.exceptions.shift();
    }
    return handleException(error, pc, thread);
  };
  const inetAddressMethods = jvm.jre["java/net/InetAddress"].staticMethods;
  const socketMethods = jvm.jre["java/net/Socket"].methods;
  const inputMethods = jvm.jre["java/net/SocketInputStream"].methods;
  const outputMethods = jvm.jre["java/net/SocketOutputStream"].methods;
  inetAddressMethods["getByName(Ljava/lang/String;)Ljava/net/InetAddress;"] = (
    _jvm,
    _object,
    args,
  ) => {
    const address = [127, 0, 0, 1];
    address.type = "[B";
    address.elementType = "byte";
    return {
      type: "java/net/InetAddress",
      hostName: args[0],
      address,
    };
  };
  const createGuestSocket = () => {
    const state = createBrowserJs5Socket();
    if (connectRemote) state.remote = connectRemote({
      receive: bytes => queueSocketBytes(state, bytes),
      end: () => close(state),
      fail(error) { state.error = error; close(state); },
    });
    return state;
  };
  const initializeSocket = (_jvm, object) => {
    object.browserSocket = createGuestSocket();
    object.isClosed = false;
  };
  socketMethods["<init>(Ljava/net/InetAddress;I)V"] = initializeSocket;
  socketMethods["<init>(Ljava/lang/String;I)V"] = initializeSocket;
  socketMethods["connect(Ljava/net/SocketAddress;)V"] = (_jvm, object) => {
    object.browserSocket ??= createGuestSocket();
  };
  socketMethods["setSoTimeout(I)V"] = () => {};
  socketMethods["setTcpNoDelay(Z)V"] = () => {};
  socketMethods["close()V"] = (_jvm, object) => {
    object.isClosed = true;
    if (!object.browserSocket) return;
    close(object.browserSocket);
  };
  socketMethods["getOutputStream()Ljava/io/OutputStream;"] = (_jvm, object) => {
    return {
      type: "java/net/SocketOutputStream",
      browserSocket: object.browserSocket,
    };
  };
  socketMethods["getInputStream()Ljava/io/InputStream;"] = (_jvm, object) => {
    return {
      type: "java/net/SocketInputStream",
      browserSocket: object.browserSocket,
    };
  };

  inputMethods["available()I"] = (_jvm, object) => object.browserSocket.size;
  inputMethods["read()I"] = (_jvm, object) => {
    const state = object.browserSocket;
    return waitForSocketBytes(state).then(() => {
      if (state.size === 0) return -1;
      const byte = state.chunks[0][0];
      readSocketBytes(state, [0], 0, 1);
      return byte;
    });
  };
  const readArray = (_jvm, object, args) => {
    const state = object.browserSocket;
    const target = args[0] || [];
    const offset = args.length > 1 ? args[1] | 0 : 0;
    const requestedLength = args.length > 2 ? args[2] | 0 : target.length;
    // Preserve the update protocol's 512-byte framing. Returning a larger
    // coalesced browser buffer makes the guest consume a continuation marker
    // as payload and reject an otherwise valid reference table.
    const length = Math.min(requestedLength, 512);
    if (length === 0) return 0;
    const readAvailable = () => {
      if (state.error) throw state.error;
      if (length === 0) return 0;
      if (state.size === 0) return -1;
      const copied = readSocketBytes(state, target, offset, length);
      return copied;
    };
    if (state.size > 0 || state.closed || state.error) return readAvailable();
    return waitForSocketBytes(state).then(readAvailable);
  };
  inputMethods["read([B)I"] = readArray;
  inputMethods["read([BII)I"] = readArray;
  inputMethods["close()V"] = () => {};

  const writeArray = (object, bytes) => {
    const state = object.browserSocket;
    try {
      if (state.remote) return state.remote.write(Uint8Array.from(bytes));
      for (const byte of bytes) state.outgoing.push(byte & 0xff);
      processBrowserJs5Writes(state);
    } catch (error) {
      state.error = error;
      console.error("Embedded GeoBlox server error:", error);
      wakeSocketReaders(state);
    }
  };
  outputMethods["write(I)V"] = (_jvm, object, args) => {
    writeArray(object, [args[0]]);
  };
  outputMethods["write([B)V"] = (_jvm, object, args) => {
    writeArray(object, args[0] || []);
  };
  outputMethods["write([BII)V"] = (_jvm, object, args) => {
    const source = args[0] || [];
    writeArray(object, source.slice(args[1] | 0, (args[1] | 0) + (args[2] | 0)));
  };
  outputMethods["flush()V"] = () => {};
  outputMethods["close()V"] = () => {};
}


return { install, observeWizard, localAiMode, setLocalAiPlayer, addLocalAiPlayer, removeLocalAiPlayer, onLocalAiChange, spectateLocalAi, localAiMaps, setLocalAiMap, onLocalRating, createSocket: createBrowserJs5Socket, processWrites: processBrowserJs5Writes, close,
  takeSocketChunks, frameJs5Response, parseLogin: parseEmbeddedLogin, Isaac: GeobloxIsaac,
  handleAccountPacket: handleEmbeddedAccountPacket, processAccountPackets: processEmbeddedAccountPackets };
}

function encodeCp1252(text) {
  const decoder = new TextDecoder("windows-1252");
  const map = new Map(Array.from({length: 256}, (_, byte) => [decoder.decode(Uint8Array.of(byte)), byte]));
  return Array.from(text, char => map.get(char) ?? 63);
}
