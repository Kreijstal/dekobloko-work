import {randomInt} from 'node:crypto';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {createArcanistsRoomObserver} from './arcanists-position.mjs';
import packets from './packets.js';
import {arcanistsRoomMaps} from '../../launcher/browser-loader/local-computer.mjs';

const {PacketBuilder} = packets;
const durations = [6000, 4500, 3000, 2250, 1500, 1000, 500];
const tickMs = 20;
const maxReplay = 16000;
const configuredWorkers = Number(process.env.ARCANISTS_MAX_BATTLES);
const maxWorkers = Number.isSafeInteger(configuredWorkers) && configuredWorkers > 0 ? configuredWorkers : 2;
const workers = new Set();
const empty = Buffer.alloc(0);

function readAction(bytes) {
  const unit = bytes.readUInt16BE(1);
  const x = bytes.readInt16BE(3), y = bytes.readInt16BE(5);
  const a = bytes.readInt16BE(7), b = bytes.readInt16BE(9);
  const spell = bytes[11], power = bytes[12];
  if (spell === 158) {
    // Movement batches contain a sequence number, direction and up to 51 ticks.
    if (a < 0 || a > 5 || power < 1 || power > (a < 2 ? 51 : 1)) return null;
  } else if (spell === 159) {
    if (power !== 1) return null;
  } else if (spell >= 156 || (![4, 87, 116].includes(spell) && (power < 1 || power > 56))) {
    return null;
  }
  return [unit, x, y, a, b, spell, power];
}

export function canSimulateArcanists({gamepack, assetDirectory, toolsDirectory}) {
  return existsSync(gamepack) && existsSync(path.join(assetDirectory, '1-0.bin')) &&
    existsSync(path.join(assetDirectory, '255-1.bin')) && existsSync(path.join(toolsDirectory, 'src/core/jvm.js'));
}

export function createArcanistsMatch({members, options, send, finishMatch, startUnratedRematch, abortMatch,
  rated, rateResult}, profiles, ratings, engine) {
  if (!canSimulateArcanists(engine)) return null;
  const players = new Set(members);
  const watchers = new Set();
  const playbacks = new Map();
  const names = members.map(player => player.accountName);
  let outfits, prestige, averageRating, drawRequested;
  const [clock, map, teams] = options;
  const theme = arcanistsRoomMaps[map] === -1 ? randomInt(9) : arcanistsRoomMaps[map];
  const teamGame = teams === 1 && [4, 6].includes(members.length);
  const full = (1 << members.length) - 1;
  let worker, pending, timeout, timer, settling, deadline, history, seed, first, state;
  let closed = false, finished, started, resignations, left, draws, rematches;
  let inputQueue, endRequested, lastMove, lastCast, movementTicks;
  let lastChecksum, moveGeneration;
  const replayRequests = new Map();

  function startPacket(seat, resuming = false) {
    const packet = new PacketBuilder().u8(clock).u8(theme).u8(Number(teamGame)).u8(Number(rated))
      .u16(averageRating).u8(members.length).u8(seat);
    for (const [i, name] of names.entries()) packet.jagex_string(name).raw(outfits[i]).u8(prestige[i]).u8(0);
    // The high bit skips the introductory screen. The simulation uses the
    // low seven bits as the original starting seat, even halfway into play.
    return packet.u32(seed).u8(first | (resuming ? 128 : 0)).finish();
  }

  function broadcast(opcode, payload = empty) {
    // End the recording at the result. Later room departures and rematch
    // votes belong to the lobby, not to the battle being watched.
    if (!finished || opcode === 67) {
      if (history?.length === maxReplay) history = null;
      history?.push([opcode, payload, performance.now()]);
    }
    for (const player of players) send(player, opcode, payload);
    for (const watcher of watchers) if (!playbacks.has(watcher)) send(watcher, opcode, payload);
  }

  function playFinishedBattle(player) {
    // A spectator joining a concluded room needs the original clocks to
    // leave fast-forward and see each turn. Use a single timer per viewer,
    // relative to the first event so worker startup isn't part of the wait.
    send(player, 58, startPacket(255));
    const offset = performance.now() - history[0][2];
    let index = 0;
    function advance() {
      while (index < history.length && watchers.has(player)) {
        const [opcode, payload, time] = history[index];
        const delay = time + offset - performance.now();
        if (delay > 0) {
          playbacks.set(player, setTimeout(advance, Math.ceil(delay)).unref());
          return;
        }
        index++;
        send(player, opcode, payload);
      }
      playbacks.delete(player);
    }
    advance();
  }

  function replay(player, seat, resuming = false) {
    send(player, seat === 255 ? 58 : 57, startPacket(seat, resuming));
    // Packet 62 ends fast-forward in BattleScreen. Only send the live clock,
    // after all accepted moves and end-of-turn checksums, never old timers.
    for (const [opcode, payload] of history) if (opcode !== 62) send(player, opcode, payload);
    if (started) {
      if (seat === state.current) {
        // A new BattleScreen restarts its movement sequence. Keep elapsed
        // movement ticks, pending inputs and the original deadline.
        moveGeneration++;
        lastMove = null;
      }
      const remaining = Math.max(1, Math.ceil((deadline - performance.now()) / tickMs));
      send(player, 62, new PacketBuilder().u16(remaining).finish());
    }
  }

  function canResume(player, returningSpectator = false) {
    if (closed || finished || !history) return false;
    if (returningSpectator || watchers.has(player)) return true;
    return players.has(player) && !(resignations & (1 << members.indexOf(player)));
  }

  function reportMismatch(player, opcode, payload) {
    if (opcode !== 67 || payload.length !== 4 || lastChecksum == null || !canResume(player)) return;
    // The client reports only its own checksum, without a turn number.
    // Never use it to change the battle, decide a result or restart a clock.
    const received = Buffer.from(payload).readInt32BE();
    if (received === lastChecksum) return;
    resync(player, received);
  }

  function resync(player, received) {
    if (!canResume(player)) return;
    const now = performance.now();
    if (now < (replayRequests.get(player.playerId) ?? 0)) return;
    replayRequests.set(player.playerId, now + 5000);
    const seat = watchers.has(player) ? 255 : members.indexOf(player);
    if (received != null) console.warn('Arcanists checksum mismatch', {seat, received, latest: lastChecksum, round: state.round});
    // The stock client closes after reporting. If it has already gone away,
    // the same replay is delivered when its authenticated connection returns.
    replay(player, seat, true);
  }

  function stopWorker() {
    clearTimeout(settling);
    clearTimeout(timer);
    clearTimeout(timeout);
    pending = null;
    worker?.terminate();
    worker = null;
  }

  function fail(error) {
    if (closed || finished) return;
    console.error('Arcanists simulation failed', error.message ?? error.type);
    abortMatch();
  }

  function step(opcode, input, next) {
    if (pending) throw new Error('Concurrent Arcanists simulation step');
    pending = next;
    timeout = setTimeout(() => fail(new Error('Simulation timed out')), 120000);
    worker.postMessage({opcode, input, names: opcode === 57 ? names : undefined});
  }

  function launchWorker() {
    const active = new Worker(new URL('./arcanists-engine.mjs', import.meta.url), {workerData: {arcanists: engine}});
    worker = active;
    workers.add(active);
    active.on('error', error => { if (worker === active) fail(error); });
    active.on('exit', code => {
      workers.delete(active);
      if (worker !== active) return;
      worker = null;
      fail(new Error('Worker exited with code ' + code));
    });
    active.on('message', result => {
      if (worker !== active) return;
      clearTimeout(timeout);
      const next = pending;
      pending = null;
      state = result;
      next();
    });
  }

  function start() {
    clearTimeout(timer);
    if (!worker) {
      if (workers.size >= maxWorkers) return abortMatch('All Arcanists battles are busy. Please try again shortly.');
      launchWorker();
    }
    state = null;
    history = [];
    lastChecksum = null;
    moveGeneration = 0;
    replayRequests.clear();
    started = finished = drawRequested = false;
    outfits = members.map(profiles.loadout);
    prestige = members.map(player => profiles.get(player).prestige);
    averageRating = Math.floor(members.reduce((sum, player) => sum + ratings.get(player).rating, 0) / members.length);
    draws = resignations = left = rematches = 0;
    seed = randomInt(0x100000000);
    first = randomInt(members.length);
    for (const [seat, player] of members.entries()) send(player, 57, startPacket(seat));
    for (const watcher of watchers) send(watcher, 58, startPacket(255));
    const input = [clock, theme, Number(teamGame), seed, first, averageRating];
    for (const outfit of outfits) {
      input.push(...outfit.subarray(0, 18));
      for (const spell of outfit.subarray(18)) input.push(spell === 255 ? -1 : spell);
    }
    input.push(...prestige);
    step(57, input, () => {
      broadcast(60, Buffer.of(50));
      beginTurn();
    });
  }

  function finish(winner) {
    finished = true;
    started = false;
    // The host can spend an arbitrary time changing the room options.
    stopWorker();
    broadcast(67, Buffer.of(winner, resignations));
    if (rated) {
      // The client identifies a surviving wizard, or -1 for a draw. Alternating
      // seats form each team. A shared victory gives every teammate first place.
      const places = members.map((_, seat) => {
        if (winner < 0) return (state.live & ~resignations & (1 << seat)) ? 0 : 1;
        return Number(teamGame ? (seat & 1) !== (winner & 1) : seat !== winner);
      });
      if (rateResult(members, places, winner < 0)) profiles.award(members, state.awards, resignations);
    } else {
      finishMatch();
    }
  }

  function beginTurn() {
    step(61, [resignations], () => {
      broadcast(61);
      if (state.over) return finish(state.current);
      inputQueue = [];
      lastMove = lastCast = null;
      movementTicks = 0;
      started = true;
      endRequested = Boolean(resignations & (1 << state.current)) || lastOpponent();
      deadline = performance.now() + durations[clock] * tickMs;
      broadcast(62, new PacketBuilder().u16(durations[clock]).finish());
      timer = setTimeout(requestEnd, durations[clock] * tickMs);
      pump();
    });
  }

  function requestEnd() {
    endRequested = true;
    pump();
  }

  function endTurn() {
    clearTimeout(timer);
    started = false;
    step(64, [], () => {
      broadcast(64);
      const mask = resignations;
      step(65, [mask], () => {
        broadcast(65, Buffer.of(mask));
        if (state.over) return finish(state.current);
        step(66, [], () => {
          lastChecksum = state.checksum;
          broadcast(66, new PacketBuilder().u32(state.checksum).finish());
          beginTurn();
        });
      });
    });
  }

  function pump() {
    if (pending || settling || !started || finished || closed) return;
    if (drawRequested) {
      started = false;
      clearTimeout(timer);
      return step(67, [resignations], () => finish(-1));
    }
    if (state.ended) return endTurn();
    let action;
    while ((action = inputQueue.shift())) {
      const {fields, bytes} = action;
      if (fields[5] < 158) {
        // BattleScreen resends a spell once per second until the round changes.
        if (lastCast?.equals(bytes)) continue;
      } else {
        const sequence = fields[1] & 0xffff;
        if (action.generation === moveGeneration && lastMove !== null) {
          const delta = (sequence - lastMove) & 0xffff;
          if (!delta || delta > 0x7fff) continue;
        }
        // The client accumulates at most 51 movement ticks before flushing.
        const elapsed = durations[clock] - Math.ceil((deadline - performance.now()) / tickMs);
        if (movementTicks + fields[6] > elapsed + 51) continue;
      }
      break;
    }
    if (!action) {
      if (endRequested) endTurn();
      return;
    }
    step(63, [...action.fields, resignations], () => {
      if (state.accepted) {
        if (action.fields[5] >= 158) {
          if (action.generation === moveGeneration) lastMove = action.fields[1] & 0xffff;
          movementTicks += action.fields[6];
        } else {
          lastCast = action.bytes;
        }
        broadcast(63, new PacketBuilder().u32(state.round).raw(action.bytes.subarray(1)).finish());
        // The worker fast-forwards to rest. Give clients that many live
        // ticks for the projectile, fuse, explosions and falling units.
        if (action.fields[5] < 158 && state.animationTicks > 0) {
          settling = setTimeout(() => {
            settling = null;
            afterAction();
          }, state.animationTicks * tickMs);
          return;
        }
      }
      afterAction();
    });
  }

  function afterAction() {
    if (closed || finished) return;
    if (!state.over) return pump();
    // A fatal cast already finalized the engine. The client still needs
    // both turn delimiters before results. Do not run game-over twice.
    broadcast(64);
    broadcast(65, Buffer.of(resignations));
    finish(state.current);
  }

  function lastOpponent() {
    const remaining = state.live & ~resignations;
    if (teamGame) return !(remaining & 0x15) || !(remaining & 0x2a);
    return (remaining & (remaining - 1)) === 0;
  }

  function resign(seat) {
    resignations |= 1 << seat;
    broadcast(69, Buffer.of(resignations));
    if (started && (seat === state.current || lastOpponent())) {
      requestEnd();
    }
  }

  function command(player, opcode, payload) {
    const seat = members.indexOf(player);
    const bit = 1 << seat;
    if (!players.has(player)) return;
    if (opcode === 67) return reportMismatch(player, opcode, payload);
    if (finished) {
      if (opcode !== 61) return;
      if (left) {
        startUnratedRematch();
        return;
      }
      rematches ^= bit;
      broadcast(70, Buffer.of(rematches));
      if (rematches === full) {
        startUnratedRematch();
      }
      return;
    }
    if (drawRequested || (resignations & bit)) return;
    if (opcode === 60) {
      resign(seat);
    } else if (opcode === 59 && started && (state.live & bit)) {
      draws ^= bit;
      broadcast(68, Buffer.of(draws));
      if ((state.live & ~(draws | resignations)) === 0) {
        drawRequested = true;
        pump();
      }
    } else if (started && !endRequested && seat === state.current && payload[0] === (state.round & 255)) {
      if (opcode === 63) {
        requestEnd();
        return;
      }
      if (opcode !== 58 || inputQueue.length >= 32 || performance.now() >= deadline) return;
      const bytes = Buffer.from(payload);
      const fields = readAction(bytes);
      if (!fields) return;
      inputQueue.push({fields, bytes, generation: moveGeneration});
      pump();
    }
  }

  return {
    start, command, canResume, resync, spectatorCommand: reportMismatch,
    // Available to a trusted local caller only. There is no client opcode.
    observe: createArcanistsRoomObserver(seat => {
      if (!worker || !started || pending || closed || finished || drawRequested || endRequested ||
          inputQueue.length || state.current !== seat || state.over || state.ended ||
          (resignations & (1 << seat))) return null;
      return {worker, state, ticksRemaining: Math.ceil((deadline - performance.now()) / tickMs)};
    }),
    resume(previous, player) {
      const seat = members.indexOf(previous);
      players.delete(previous);
      players.add(player);
      members[seat] = player;
      replay(player, seat, true);
    },
    leave(player) {
      if (!players.delete(player)) return false;
      const seat = members.indexOf(player);
      left |= 1 << seat;
      send(player, 59, empty);
      broadcast(71, Buffer.of(left));
      if (finished) stopWorker();
      else resign(seat);
      return !players.size;
    },
    watch(player, resuming = false) {
      if (!history || closed) return false;
      if (watchers.has(player)) return true;
      watchers.add(player);
      if (finished) playFinishedBattle(player);
      else replay(player, 255, resuming);
      return true;
    },
    unwatch(player) {
      clearTimeout(playbacks.get(player));
      playbacks.delete(player);
      if (watchers.delete(player)) send(player, 59, empty);
    },
    close() {
      closed = true;
      stopWorker();
      for (const timer of playbacks.values()) clearTimeout(timer);
      playbacks.clear();
      for (const player of [...players, ...watchers]) send(player, 59, empty);
      watchers.clear();
      players.clear();
    },
  };
}
