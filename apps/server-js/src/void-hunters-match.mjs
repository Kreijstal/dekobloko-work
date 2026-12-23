import {randomInt} from 'node:crypto';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {gameChunks, leaveAction, pingTimes, readAction, serverTick} from './void-hunters-packets.mjs';

const engine = {
  gamepack: path.resolve(process.env.VOID_HUNTERS_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/voidhunters.jar')),
  toolsDirectory: path.resolve(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools')),
};
const workers = new Set();
const limit = Number(process.env.VOID_HUNTERS_MAX_MATCHES);
const maxWorkers = Number.isSafeInteger(limit) && limit > 0 ? limit : 1;
const tickMs = 20;
const prediction = 100;

export function createVoidHuntersMatch({members, options, send, abortMatch, finishMatch, startUnratedRematch}) {
  const match = {names: members.map(player => player.accountName), mode: options[0]};
  const players = new Set(members), watchers = new Set(), joining = new Set();
  const everyone = (1 << members.length) - 1;
  const ping = members.map(() => 0), lastAction = members.map(() => -1);
  const queued = new Map(), pendingPings = new Set();
  let worker, timer, watchdog, lastStep, pingSent, latest;
  let nextTick = 0, disconnected = 0, draws = 0, rematch = 0;
  let started = false, opened = false, finished = false, closed = false;

  function broadcast(opcode, payload) {
    for (const player of [...players, ...watchers]) send(player, opcode, payload);
  }
  function stop() {
    clearInterval(timer);
    clearTimeout(watchdog);
    watchdog = undefined;
    if (worker) {
      workers.delete(worker);
      worker.terminate();
      worker = undefined;
    }
  }
  function fail(error) {
    console.error('Void Hunters simulation', error.message);
    abortMatch('Void Hunters simulation stopped. Please try again.');
  }
  function request(message) {
    watchdog = setTimeout(() => fail(Error('Match worker timed out')), 60000);
    worker.postMessage(message);
  }
  function finish() {
    stop();
    finished = true;
    broadcast(62, Buffer.of(0));
    finishMatch();
  }
  function queue(tick, packet) {
    if (!queued.has(tick)) queued.set(tick, []);
    queued.get(tick).push(packet);
    broadcast(68, packet);
  }
  function open(player, seat, snapshot) {
    for (const chunk of gameChunks(match, seat, snapshot)) send(player, seat < 0 ? 58 : 57, chunk);
    if (disconnected) send(player, 64, Buffer.of(disconnected));
    if (draws) send(player, 63, Buffer.of(draws));
    if (rematch) send(player, 65, Buffer.of(rematch));
    if (snapshot) {
      for (const packets of queued.values()) for (const packet of packets) send(player, 68, packet);
    }
    send(player, 69, serverTick(latest, true));
  }
  function pingClients() {
    pingSent = performance.now();
    const token = Buffer.alloc(4);
    token.writeUInt32BE(pingSent >>> 0);
    for (const player of [...players, ...watchers]) pendingPings.add(player);
    broadcast(70, token);
  }
  function receivePing(player, payload) {
    if (!pendingPings.has(player)) return;
    const packet = Buffer.from(payload);
    if (packet.readUInt32BE() !== (pingSent >>> 0)) return;
    pendingPings.delete(player);
    const elapsed = Math.min(5000, Math.round(performance.now() - pingSent));
    const seat = members.indexOf(player);
    if (seat >= 0) ping[seat] = elapsed;
    // Carousel players predict two seconds ahead. Spectators follow the
    // authoritative clock. Correct drift gradually using the client's offset.
    const expected = latest.tick + (seat >= 0 ? prediction : 0) - Math.round(elapsed / (2 * tickMs));
    const offset = Math.max(-100, Math.min(100, expected - packet.readInt32BE(4)));
    send(player, 71, pingTimes(offset, elapsed, ping));
  }
  function advance() {
    if (closed || finished || watchdog) return;
    const now = performance.now();
    if (now - pingSent >= 1000) pingClients();
    const ticks = Math.min(15, Math.floor((now - lastStep) / tickMs));
    if (ticks < 5 && !joining.size) return;
    const events = [];
    // Reserve the entire step before dispatch. No later input can change
    // a tick already being simulated, even while the worker is busy.
    for (let i = 0; i < ticks; i++, nextTick++) {
      if (queued.has(nextTick)) events.push(...queued.get(nextTick));
      queued.delete(nextTick);
    }
    lastStep += ticks * tickMs;
    request({ticks, events, snapshot: joining.size > 0});
  }
  function received(result) {
    clearTimeout(watchdog);
    watchdog = undefined;
    latest = result;
    if (!started) {
      started = opened = true;
      for (const player of players) open(player, members.indexOf(player));
      for (const player of watchers) open(player, -1);
      lastStep = performance.now();
      pingClients();
      timer = setInterval(advance, 20);
      return;
    }
    broadcast(69, serverTick(result));
    if (result.snapshot) {
      for (const player of joining) {
        open(player, -1, result.snapshot);
        watchers.add(player);
      }
      joining.clear();
    }
    // Normal round changes are handled by MissionState, including the next
    // vote. Stop before the 24-bit event tick can wrap.
    if (result.tick >= 0xffff00) return finish();
    advance();
  }
  function start() {
    if (!existsSync(engine.gamepack) || !existsSync(path.join(engine.toolsDirectory, 'src/core/jvm.js'))) {
      return abortMatch('This room requires the Void Hunters gamepack and JavaScript JVM.');
    }
    if (workers.size >= maxWorkers) return abortMatch('All Void Hunters simulations are busy. Please try again shortly.');
    started = finished = false;
    draws = rematch = nextTick = 0;
    lastAction.fill(-1);
    queued.clear();
    pendingPings.clear();
    match.seed = randomInt(0x7fffffff);
    const active = new Worker(new URL('./void-hunters-engine.mjs', import.meta.url), {workerData: {voidHunters: engine}});
    worker = active;
    workers.add(active);
    active.on('message', response => {
      if (worker !== active) return;
      try { received(response); } catch (error) { fail(error); }
    });
    active.on('error', error => { if (worker === active) fail(error); });
    active.on('exit', code => {
      workers.delete(active);
      if (worker === active) fail(Error('Match worker exited with code ' + code));
    });
    request(match);
  }
  function command(player, opcode, payload) {
    if (!players.has(player) || !started) return;
    const seat = members.indexOf(player);
    if (opcode === 61 && !disconnected) {
      rematch ^= 1 << seat;
      broadcast(65, Buffer.of(rematch));
      if (rematch === everyone) {
        startUnratedRematch();
      }
      return;
    }
    if (finished) return;
    if (opcode === 64) return receivePing(player, payload);
    if (opcode === 59) {
      draws ^= 1 << seat;
      broadcast(63, Buffer.of(draws));
      if ((draws | disconnected) === everyone) finish();
      return;
    }
    if (opcode !== 62) return;
    const action = readAction(payload, seat);
    if (!action || action.ready) return;
    const {tick, packet} = action;
    if (tick < nextTick || tick > nextTick + 2 * prediction || tick <= lastAction[seat]) {
      // Cancel a local prediction without relaying rejected input to peers.
      if (tick >= nextTick - 50 && tick <= nextTick + 300 && tick !== lastAction[seat]) {
        send(player, 68, action.cancel());
      }
      return;
    }
    lastAction[seat] = tick;
    queue(tick, packet);
  }
  function leave(player) {
    if (!players.delete(player)) return false;
    if (opened) send(player, 59, []);
    if (!started || players.size < 2) return true;
    const seat = members.indexOf(player);
    disconnected |= 1 << seat;
    draws &= ~(1 << seat);
    rematch = 0;
    broadcast(64, Buffer.of(disconnected));
    broadcast(65, Buffer.of(0));
    broadcast(66, Buffer.of(disconnected));
    if (!finished) {
      // Keep ordered inputs from that participant ahead of their departure.
      const tick = Math.max(nextTick, lastAction[seat] + 1);
      queue(tick, leaveAction(tick, seat));
      if ((draws | disconnected) === everyone) finish();
    }
    return false;
  }
  return {
    start, command, leave,
    watch(player) {
      if (closed || finished) return false;
      if (started) joining.add(player);
      else watchers.add(player);
      return true;
    },
    spectatorCommand(player, opcode, payload) {
      if (opcode === 64 && watchers.has(player)) receivePing(player, payload);
    },
    unwatch(player) {
      pendingPings.delete(player);
      joining.delete(player);
      if (watchers.delete(player) && opened) send(player, 59, []);
    },
    close() {
      closed = true;
      stop();
      if (opened) broadcast(59, []);
      players.clear();
      watchers.clear();
      joining.clear();
    },
  };
}
