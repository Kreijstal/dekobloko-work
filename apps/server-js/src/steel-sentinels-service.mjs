import {randomInt} from 'node:crypto';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {createGameLobby} from './game-lobby.mjs';

const gamepack = path.resolve(process.env.STEEL_SENTINELS_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/steelsentinels.jar'));
const toolsDirectory = path.resolve(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools'));
const workers = new Set();
const limit = Number(process.env.STEEL_SENTINELS_MAX_MATCHES);
const maxWorkers = Number.isSafeInteger(limit) && limit > 0 ? limit : 1;

export function createSteelService(context, assetDirectory) {
  const designs = new WeakMap();
  const service = {
    clientLengths: {63: -1},
    handle(player, opcode, payload) {
      if (opcode !== 63) return false;
      if (payload[0] === payload.length - 1) designs.set(player, Buffer.from(payload.subarray(1)));
      return true;
    },
  };
  return createGameLobby(context, service, {
    gameName: 'Steel Sentinels',
    capacities: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    optionCounts: [2, 3, 6],
    startOpcode: 57, keepMatchOnHostLeave: true,
    setupMessage: 'Co-op requires exactly two players.',
    startMatch(room) {
      if (room.options[2] === 5 && room.members.length !== 2) return null;
      return createBattle(room, assetDirectory, room.members.map(p => designs.get(p) ?? Buffer.alloc(0)));
    },
    clientMatchLengths: {57: 0, 59: 0, 60: 0, 61: 0, 64: 18, 65: 0, 66: 2, 68: 0, 69: 36, 70: 0, 71: 19},
    serverMatchLengths: {57: -2, 58: -2, 59: 0, 62: 4, 63: 1, 64: 1, 65: 1, 66: 1, 69: 19, 71: 12, 76: 5},
  });
}

function integer(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(value);
  return bytes;
}

export function steelOpening({seed, speed, mode, tier, names, designs}, seat, tick) {
  const parts = [integer(seed), Buffer.of(speed, mode, tier, 0, 0, names.length)];
  names.forEach((name, i) => parts.push(Buffer.of(0), Buffer.from(name, 'latin1'), Buffer.of(0, designs[i].length), designs[i]));
  return Buffer.concat([...parts, Buffer.of(seat), integer(tick)]);
}

export function steelCommand(payload, seat, slots, count, reserved) {
  if (payload.length !== 18) return;
  const data = Buffer.from(payload);
  const type = data[0], slot = data.readInt8(1), tick = data.readInt32BE(2);
  // Commands execute after incrementing the game tick. Never allow a
  // participant to schedule the server's forfeit command (type 10).
  if (tick <= reserved || tick > reserved + 500) return;
  switch (type) {
    case 0: if (!slots.includes(slot) || slot < 0) return; break;
    case 5: if (slot < 0 || slot >= count) return; break;
    case 6: if (slot < -1 || slot > 1) return; break;
    case 7: if (slot < 0 || slot > 3) return; break;
    case 3: case 8: case 9: case 11: case 12: if (slot !== 0) return; break;
    default: return;
  }
  const x = data.readInt32BE(6), y = data.readInt32BE(10), angle = data.readInt32BE(14);
  if (Math.abs(x) > 2000000 || Math.abs(y) > 2000000 || Math.abs(angle) > 65536) return;
  return [seat, type, slot, tick, x, y, angle];
}

function createBattle({members, options, send, abortMatch, finishMatch, startUnratedRematch}, assetDirectory, designs) {
  const [speed, tier, map] = options;
  const mode = map === 5 ? 3 : map === 1 || map === 4 ? 1 : 0;
  const names = members.map(p => p.accountName);
  const players = new Set(members), watchers = new Set();
  const everyone = (1 << members.length) - 1;
  const history = [], pending = [];
  const last = members.map(() => [0, 0]);
  let worker, timer, watchdog, settings, latest, slots, startedAt;
  let reserved = 0, forfeited = 0, draws = 0, rematch = 0, departed = 0;
  let finished = false, drawing = false, opened = false;

  function broadcast(opcode, payload) {
    for (const player of [...players, ...watchers]) send(player, opcode, payload);
  }
  function stop() {
    clearInterval(timer);
    clearTimeout(watchdog);
    if (worker) {
      workers.delete(worker);
      worker.terminate();
      worker = undefined;
    }
  }
  function fail(error) {
    console.error('Steel Sentinels simulation', error.message || error.jvmGuestLocation);
    abortMatch('Steel Sentinels simulation stopped. Please try again.');
  }
  function request(packet) {
    watchdog = setTimeout(() => fail(Error('Match worker timed out')), 60000);
    worker.postMessage(packet);
  }
  function clock() {
    return Buffer.concat([integer(latest.tick), integer(latest.checksum), integer(latest.tick)]);
  }
  function open(player, seat) {
    send(player, seat < 0 ? 58 : 57, steelOpening(settings, seat, latest.tick));
    for (const [opcode, payload] of history) send(player, opcode, payload);
    if (draws) send(player, 63, Buffer.of(draws));
    if (forfeited) send(player, 64, Buffer.of(forfeited));
    if (rematch) send(player, 65, Buffer.of(rematch));
    if (departed) send(player, 66, Buffer.of(departed));
    send(player, 71, clock());
  }
  function advance() {
    if (watchdog || finished) return;
    const ticks = Math.min(15, Math.floor((performance.now() - startedAt) / 20) - reserved);
    if (ticks < 5) return;
    reserved += ticks;
    request({ticks, events: pending.splice(0)});
  }
  function receive(result) {
    clearTimeout(watchdog);
    watchdog = undefined;
    latest = result;
    if (result.designs) {
      opened = true;
      settings.designs = result.designs;
      slots = result.slots;
      players.forEach(p => open(p, members.indexOf(p)));
      watchers.forEach(p => open(p, -1));
      startedAt = performance.now();
      timer = setInterval(advance, 20);
      return;
    }
    if (!result.ended && result.tick !== reserved) throw Error('Steel Sentinels clock drift');
    broadcast(71, clock());
    if (result.ended) {
      finished = true;
      stop();
      broadcast(62, integer(latest.tick));
      finishMatch();
    }
  }
  function start() {
    if (!existsSync(gamepack) || !existsSync(path.join(toolsDirectory, 'src/core/jvm.js'))) {
      return abortMatch('This room requires the Steel Sentinels gamepack and JavaScript JVM.');
    }
    if (workers.size >= maxWorkers) return abortMatch('All Steel Sentinels simulations are busy. Please try again shortly.');
    finished = drawing = false;
    latest = undefined;
    reserved = forfeited = draws = rematch = 0;
    for (const pair of last) pair.fill(0);
    history.length = pending.length = 0;
    const seed = randomInt(2, 0x7ffffff) * 16 + map;
    settings = {seed, speed, mode, tier, names, designs};
    const active = new Worker(new URL('./steel-sentinels-engine.mjs', import.meta.url),
      {workerData: {steel: {gamepack, toolsDirectory, assetDirectory}}});
    worker = active;
    workers.add(active);
    active.on('message', result => {
      if (worker !== active) return;
      try { receive(result); } catch (error) { fail(error); }
    });
    active.on('error', error => { if (worker === active) fail(error); });
    active.on('exit', code => {
      workers.delete(active);
      if (worker === active) fail(Error('Worker exited with code ' + code));
    });
    request(settings);
  }
  function schedule(event, opcode, payload) {
    pending.push(event);
    history.push([opcode, payload]);
    broadcast(opcode, payload);
  }
  function retire(seat) {
    const tick = reserved + 1;
    schedule([seat, 10, 0, tick, 0, 0, 0], 76, Buffer.concat([Buffer.of(seat), integer(tick)]));
  }
  function checkDraw() {
    if (drawing || !draws || (draws | forfeited) !== everyone) return;
    drawing = true;
    // The client tests for remaining players before showing the result.
    for (let i = 0; i < members.length; i++) if (!(forfeited & (1 << i))) retire(i);
  }
  function forfeit(seat) {
    if (finished || drawing || (forfeited & (1 << seat))) return;
    forfeited |= 1 << seat;
    broadcast(64, Buffer.of(forfeited));
    retire(seat);
    checkDraw();
  }
  function command(player, opcode, payload) {
    if (!latest || !players.has(player)) return;
    const seat = members.indexOf(player), bit = 1 << seat;
    if (opcode === 61 && !departed) {
      rematch ^= bit;
      broadcast(65, Buffer.of(rematch));
      if (rematch === everyone) {
        startUnratedRematch();
      }
      return;
    }
    if (finished || drawing || (forfeited & bit)) return;
    if (opcode === 60) return forfeit(seat);
    if (opcode === 59) {
      draws ^= bit;
      broadcast(63, Buffer.of(draws));
      checkDraw();
      return;
    }
    if (opcode !== 64) return;
    const event = steelCommand(payload, seat, slots[seat], members.length, reserved);
    if (!event) return;
    const channel = event[1] === 6 || event[1] === 3 ? 1 : 0;
    if (event[3] <= last[seat][channel]) return;
    last[seat][channel] = event[3];
    schedule(event, 69, Buffer.concat([Buffer.of(seat), payload]));
  }
  return {
    start, command,
    leave(player) {
      if (!players.delete(player)) return false;
      if (opened) send(player, 59, []);
      if (!latest || players.size < 2) return true;
      const seat = members.indexOf(player);
      departed |= 1 << seat;
      rematch = 0;
      broadcast(65, Buffer.of(0));
      broadcast(66, Buffer.of(departed));
      forfeit(seat);
      return false;
    },
    watch(player) {
      if (finished) return false;
      watchers.add(player);
      if (latest) open(player, -1);
      return true;
    },
    unwatch(player) {
      if (watchers.delete(player) && opened) send(player, 59, []);
    },
    close() {
      stop();
      if (opened) broadcast(59, []);
      players.clear();
      watchers.clear();
    },
  };
}
