import {existsSync} from 'node:fs';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {openTurnGameRatings} from './turn-game-ratings.mjs';
import {createGameLobby} from './game-lobby.mjs';
import {createFridgeProfiles, encodeCreature, starterCreature} from './bachelor-fridge-profile.mjs';

const gamepack = path.resolve(process.env.BACHELOR_FRIDGE_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/bachelorfridge.jar'));
const toolsDirectory = path.resolve(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools'));
const workers = new Set();
const limit = Number(process.env.BACHELOR_FRIDGE_MAX_MATCHES);
const maxWorkers = Number.isSafeInteger(limit) && limit > 0 ? limit : 1;
const turnTimes = [6500, 5000, 3500, 2750, 2000];

export function createBachelorFridgeService(context, assetDirectory) {
  const profiles = createFridgeProfiles(context, assetDirectory);
  return createGameLobby(context, profiles, {
    gameName: 'Bachelor Fridge', capacities: [2, 3, 4], optionCounts: [5, 3, 4, 3, 4],
    ratings: openTurnGameRatings(context.storage, context.accountNameForId),
    startOpcode: 57, keepMatchOnHostLeave: true,
    startMatch: room => arena(room, profiles, assetDirectory),
    clientMatchLengths: {57: 0, 58: -1, 59: 0, 60: 0, 61: 0, 68: 1, 93: 0, 96: 0, 97: -2},
    serverMatchLengths: {57: -2, 58: -2, 59: 0, 60: 7, 61: 4, 62: -1, 63: 1, 64: 1, 65: 1, 66: 1, 67: 1,
      68: -1, 69: -2, 70: 8, 73: -2, 74: -2, 75: 2, 76: -2, 78: -2, 79: -2, 80: -2, 82: -2, 84: 1},
  });
}

function short(value) {
  return Buffer.of(value >> 8, value);
}

// Orders are in click order. A packed reference identifies the acting
// player and roster slot independently of its position in the packet.
export function fridgeOrders(data, seat, turn, count) {
  if (data[0] !== turn) return;
  const actions = [];
  let pos = 1, seen = 0;
  for (let i = 0; i < 7; i++) {
    const kind = data[pos++];
    if (kind === 255) continue;
    if (pos + 4 > data.length) return;
    const move = data[pos++] * 256 + data[pos++];
    const actor = data[pos++], slot = actor & 31;
    if (actor >> 5 !== seat || slot >= 7 || (seen & (1 << slot))) return;
    seen |= 1 << slot;
    const target = data[pos++];
    let x, y, direction = 0, flag = 0;
    if (kind === 1 || kind === 2) {
      x = target & 7;
      y = target >> 3;
      if (x > 4 || (kind === 2 && (!x || !y))) return;
    } else if (kind === 4) {
      // These specials send a creature reference instead of two tile coordinates.
      if ([93, 104, 108, 115, 124, 135, 137].includes(move)) {
        x = target >> 5;
        y = target & 31;
        if (x >= count || y >= 7) return;
      } else {
        x = target;
        y = data[pos++];
      }
      direction = data[pos++];
      flag = data[pos++];
      if (direction > 4 || flag > 1 || pos > data.length) return;
    } else return;
    actions.push(seat, slot, kind, move, x, y, direction, flag);
  }
  if (pos === data.length) return actions;
}

export function fridgeResult(winner, stats) {
  const result = [winner];
  stats.forEach((value, i) => {
    if (![4, 5, 7, 17].includes(i % 18)) result.push(value >> 8);
    result.push(value);
  });
  return Buffer.from(result);
}

function arena({members, options, send, abortMatch, finishMatch, rated, rateResult, startUnratedRematch}, profiles, assetDirectory) {
  const [time, theme, size, mode, length] = options;
  const settings = [time, theme, size + 3, mode + 1, length];
  const names = members.map(p => p.accountName);
  const players = new Set(members), watchers = new Set();
  const everyone = (1 << members.length) - 1;
  let worker, timer, watchdog, latest, phase, available, deadline;
  let resigned, departed, draws, rematch, ready, eliminated, submissions;

  function broadcast(opcode, payload) {
    for (const p of [...players, ...watchers]) send(p, opcode, payload);
  }
  function stop() {
    clearTimeout(timer);
    clearTimeout(watchdog);
    if (worker) {
      workers.delete(worker);
      worker.terminate();
      worker = undefined;
    }
  }
  function fail(error) {
    console.error('Bachelor Fridge simulation', error.message || error.jvmGuestLocation);
    abortMatch('The arena simulation stopped. Please try again.');
  }
  function request(packet) {
    clearTimeout(timer);
    phase = 'computing';
    watchdog = setTimeout(() => fail(Error('Match worker timed out')), 60000);
    worker.postMessage(packet);
  }
  function open(p, seat) {
    const remaining = Math.max(0, Math.ceil((deadline - performance.now()) / 20));
    const checksum = Buffer.alloc(4);
    checksum.writeInt32BE(latest.checksum);
    const parts = [Buffer.of(...settings, members.length, seat)];
    for (const name of names) parts.push(Buffer.of(0), Buffer.from(name, 'latin1'), Buffer.of(0));
    parts.push(short(remaining), latest.snapshot);
    if (seat >= 0 && !latest.turn) parts.push(Buffer.of(available[seat].length), ...available[seat]);
    send(p, seat < 0 ? 58 : 57, Buffer.concat([...parts, checksum]));
    if (draws) send(p, 63, Buffer.of(draws));
    if (resigned) send(p, 64, Buffer.of(resigned));
    if (eliminated) send(p, 65, Buffer.of(eliminated));
    if (rematch) send(p, 66, Buffer.of(rematch));
    if (departed) send(p, 67, Buffer.of(departed));
    if (phase === 'orders') send(p, 75, short(remaining));
  }
  function finish(winner) {
    phase = 'finished';
    stop();
    broadcast(62, fridgeResult(winner, latest.stats));
    if (rated) {
      const places = members.map((_, seat) => {
        if (winner >= 0) return seat === winner ? 0 : 1;
        return (resigned | eliminated) & (1 << seat) ? 1 : 0;
      });
      rateResult(members, places, winner === -1);
      rated = false;
    } else finishMatch();
  }
  function checkResult() {
    const active = everyone & ~(resigned | eliminated);
    if (!active || (draws & active) === active) finish(-1);
    else if (!(active & (active - 1))) finish(Math.log2(active));
    else if (latest.owner >= 0 && latest.control === 0 && (active & (1 << latest.owner))) finish(latest.owner);
    else return false;
    return true;
  }
  function begin(next, ticks, onTimeout) {
    phase = next;
    ready = 0;
    submissions = new Map();
    deadline = performance.now() + 20 * ticks;
    timer = setTimeout(onTimeout, ticks * 20);
  }
  function select() {
    const teams = available.map((choices, seat) => {
      const lineup = submissions.get(seat) ?? choices.slice(0, settings[2]);
      return Buffer.concat([...lineup, Buffer.alloc(7 - lineup.length, 255)]);
    });
    request({teams});
  }
  function advance() {
    const orders = members.flatMap((_, i) => submissions.get(i) ?? []);
    request({orders, resigned});
  }
  function beginOrders() {
    clearTimeout(timer);
    begin('orders', turnTimes[time], advance);
    broadcast(75, short(turnTimes[time]));
  }
  function receive(result) {
    clearTimeout(watchdog);
    latest = result;
    if (latest.turn === 0) {
      begin('selection', 3000, select);
      players.forEach(p => open(p, members.indexOf(p)));
      watchers.forEach(p => open(p, -1));
      return;
    }
    const {turn, alternate, owner, control, living, data} = latest;
    if (turn === 1) broadcast(73, data);
    broadcast(60, Buffer.concat([short(turn), Buffer.of(alternate, owner, control), short(turnTimes[time])]));
    if (turn > 1) broadcast(74, data);
    if (eliminated !== (everyone & ~living)) {
      eliminated = everyone & ~living;
      broadcast(65, Buffer.of(eliminated));
    }
    if (checkResult()) return;
    if (turn === 1) beginOrders();
    else begin('animations', 1500, beginOrders);
  }
  function start() {
    if (!existsSync(gamepack) || !existsSync(path.join(toolsDirectory, 'src/core/jvm.js')) ||
        !existsSync(path.join(assetDirectory, '255-15.bin'))) {
      return abortMatch('This room requires the Bachelor Fridge gamepack, cache and JavaScript JVM.');
    }
    if (workers.size >= maxWorkers) return abortMatch('All Bachelor Fridge arenas are busy. Please try again shortly.');
    resigned = departed = draws = rematch = eliminated = 0;
    latest = undefined;
    available = members.map(p => {
      const choices = profiles.get(p).live.map(encodeCreature);
      // Temporary starters let a new account play without changing its fridge.
      while (choices.length < settings[2]) choices.push(encodeCreature(starterCreature(choices.length, -1 - choices.length)));
      return choices;
    });
    const active = new Worker(new URL('./bachelor-fridge-engine.mjs', import.meta.url),
      {workerData: {fridge: {gamepack, toolsDirectory, assetDirectory}}});
    worker = active;
    workers.add(active);
    active.on('message', result => {
      if (worker !== active) return;
      try { receive(result); } catch (error) { fail(error); }
    });
    active.on('error', error => { if (worker === active) fail(error); });
    active.on('exit', () => { if (worker === active) fail(Error('Worker exited')); });
    request({settings, names});
  }
  function checkReady() {
    if ((ready | eliminated | resigned) !== everyone) return;
    if (phase === 'selection') select();
    else if (phase === 'animations') beginOrders();
    else if (phase === 'orders') advance();
  }
  function resign(seat) {
    if (phase === 'finished' || (resigned & (1 << seat))) return;
    resigned |= 1 << seat;
    submissions.delete(seat);
    broadcast(64, Buffer.of(resigned));
    if (!checkResult()) checkReady();
  }
  function command(player, opcode, payload) {
    if (!latest || !players.has(player)) return;
    const seat = members.indexOf(player), bit = 1 << seat;
    if (opcode === 61 && !departed && !rated) {
      rematch ^= bit;
      broadcast(66, Buffer.of(rematch));
      if (rematch === everyone) {
        startUnratedRematch();
      }
      return;
    }
    if (phase === 'finished' || ((resigned | eliminated) & bit)) return;
    if (opcode === 60) return resign(seat);
    if (opcode === 59) {
      draws ^= bit;
      broadcast(63, Buffer.of(draws));
      checkResult();
      return;
    }
    if (ready & bit) return;
    if (phase === 'selection' && opcode === 68) {
      const choices = available[seat];
      const team = choices.filter((_, i) => payload[0] & (1 << i));
      if (team.length !== settings[2] || (payload[0] >> choices.length)) return;
      submissions.set(seat, team);
    } else if (phase === 'orders' && opcode === 58) {
      const orders = fridgeOrders(payload, seat, latest.turn, members.length);
      if (!orders) return;
      submissions.set(seat, orders);
    } else if (phase !== 'animations' || opcode !== 96) return;
    ready |= bit;
    checkReady();
  }
  return {
    start, command,
    leave(player) {
      if (!players.delete(player)) return false;
      if (latest) send(player, 59, []);
      if (!latest) return true;
      const seat = members.indexOf(player);
      departed |= 1 << seat;
      rematch = 0;
      broadcast(66, Buffer.of(0));
      broadcast(67, Buffer.of(departed));
      resign(seat);
      return players.size < 2;
    },
    watch(player) {
      if (phase === 'finished') return false;
      watchers.add(player);
      if (latest) open(player, -1);
      return true;
    },
    unwatch(player) {
      if (watchers.delete(player) && latest) send(player, 59, []);
    },
    close() {
      stop();
      if (latest) broadcast(59, []);
      players.clear();
      watchers.clear();
    },
  };
}
