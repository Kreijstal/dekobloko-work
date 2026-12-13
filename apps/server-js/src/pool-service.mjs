import {randomInt} from 'node:crypto';
import {createGameLobby} from './game-lobby.mjs';
import {openTurnGameRatings} from './turn-game-ratings.mjs';
import packets from './packets.js';
import {buildPoolOpening, POOL_OPTION_COUNTS, poolShotChecksum} from './pool-protocol.mjs';
import {canPlacePoolCue, restorePoolCue, simulatePoolShot} from './pool-physics.mjs';
import {createPoolRack} from './pool-rack.mjs';
import {eightBallTargetGroup, isEightBallSnookered, resolveEightBallShot, resolveEightBallTimeout,
  EXTRA_VISIT, CENTER_PLACEMENT, CHOOSE_GROUP} from './pool-eight-ball.mjs';
import {lowestPoolBall, resolveNineBallShot, resolveKillerShot, resolvePoolTimeout,
  KEEP_TURN, FREE_PLACEMENT, BREAK_PLACEMENT, STRIKER_WINS, STRIKER_LOSES, RESTORE_CUE, RERACK, CHANGE_TURN,
} from './pool-rules.mjs';

const {PacketBuilder} = packets;
const CLIENT_LENGTHS = {64: 0, 65: 9, 66: 0, 67: 0, 68: 0, 69: 8, 70: 8, 71: 1, 72: 8, 73: 0};
const SERVER_LENGTHS = {64: -2, 65: -2, 66: 0, 67: 7, 68: 9, 69: 1, 71: 1, 72: 1, 73: 1, 75: 5, 76: 8, 77: 1, 78: 8, 79: 0};
const TURN_CLOCKS = [3000, 2250, 1500, 1000, 750, 500];
const TICK_MS = 20;

function createPoolMatch({members, options, send, rated, rateResult, startUnratedRematch}) {
  const names = members.map(player => player.accountName);
  const seats = new Map(members.map((member, seat) => [member, seat]));
  const spectators = new Set();
  const pendingViewers = new Set();
  const viewingShots = new Map();
  const viewersMissingVisit = new Set();
  const ready = new Set();
  const votes = new Set();
  const game = options[1];
  const duration = TURN_CLOCKS[options[0]];
  const guide = options[3] === 0;
  const lives = game === 2 ? names.map(() => 3) : null;
  const killerPlaces = lives ? names.map(() => 0) : null;
  const eightBall = game === 0;
  const sideSize = names.length / 2;
  const groups = [-1, -1];
  const lastShooters = [-1, -1];
  const side = seat => Math.floor(seat / sideSize);
  let extraVisit = false;
  let groupChoice;
  let table, seed, turn, number, ballInHand, placement, pending, roundOptions;
  let deadline, timer, winner;
  let phase;
  let breaker = members.length - 1;
  let resigned = 0;
  let nextKillerPlace;

  function isActive(seat) {
    return seats.has(members[seat]) && !(resigned & (1 << seat)) && (!lives || lives[seat] > 0);
  }

  function activeSeats() {
    return names.map((_, seat) => seat).filter(isActive);
  }

  function nextSeat() {
    if (eightBall) {
      const opponent = 1 - side(turn);
      for (let distance = 1; distance <= sideSize; distance++) {
        const seat = opponent * sideSize + (lastShooters[opponent] + distance) % sideSize;
        if (isActive(seat)) return seat;
      }
      return 255;
    }
    for (let distance = 1; distance <= names.length; distance++) {
      const seat = (turn + distance) % names.length;
      if (isActive(seat)) return seat;
    }
    return 255;
  }

  function winnerByForfeit() {
    const remaining = activeSeats();
    if (remaining.length <= 1) return remaining[0] ?? 255;
    if (eightBall && remaining.every(seat => side(seat) === side(remaining[0]))) return remaining[0];
    return undefined;
  }

  function synchronizeNow(player) {
    return !viewingShots.has(player) && !pendingViewers.has(player);
  }

  function broadcast(opcode, payload, except) {
    for (const player of seats.keys()) {
      if (player !== except && synchronizeNow(player)) send(player, opcode, payload);
    }
    for (const player of spectators) {
      if (player !== except && synchronizeNow(player)) send(player, opcode, payload);
    }
  }

  function schedule(milliseconds, action) {
    clearTimeout(timer);
    timer = setTimeout(action, milliseconds);
    timer.unref?.();
  }

  function sendSnapshot(player, seat) {
    const opening = number === 0 && !placement && phase === 'intro';
    const group = eightBall ? eightBallTargetGroup(table, groups[side(turn)]) : lives ? 0 : lowestPoolBall(table);
    const eightBallState = (groups[0] === 0 ? 0 : 128) | 64 |
      ((lastShooters[1] & 7) << 3) | (lastShooters[0] & 7);
    send(player, seat === -1 ? 64 : 65, buildPoolOpening({names, options: roundOptions, seat, turn, shot: number,
      seed, rated, table: opening ? undefined : table, ballInHand, group, eightBallState,
      snookered: eightBall && !ballInHand && isEightBallSnookered(table, groups[side(turn)]),
      lives, skipIntro: seat === -1 || phase !== 'intro'}));
    if (resigned) send(player, 71, Buffer.of(resigned));
    if (extraVisit) viewersMissingVisit.add(player);
    else viewersMissingVisit.delete(player);
  }

  function syncTurn(player) {
    const clock = phase === 'aim' ? Math.min(duration, Math.max(0, Math.ceil((deadline - performance.now()) / TICK_MS))) : duration;
    send(player, 67, new PacketBuilder().u16(clock).u8(number).u8(turn).u16(seed).u8(0).finish());
    if (placement) send(player, 78, new PacketBuilder().u32(placement.x).u32(placement.y).finish());
  }

  function admitViewers() {
    for (const player of pendingViewers) {
      const seat = seats.get(player) ?? -1;
      if (seat === -1) spectators.add(player);
      sendSnapshot(player, seat);
      if (phase === 'aim') syncTurn(player);
      else if (phase === 'finished') send(player, 69, Buffer.of(winner));
    }
    pendingViewers.clear();
  }

  function beginTurn() {
    phase = 'aim';
    if (eightBall) lastShooters[side(turn)] = turn % sideSize;
    deadline = performance.now() + duration * TICK_MS;
    schedule(duration * TICK_MS, timeoutShot);
    for (const player of seats.keys()) if (synchronizeNow(player)) syncTurn(player);
    for (const player of spectators) if (synchronizeNow(player)) syncTurn(player);
    admitViewers();
  }

  function releaseIntro() {
    if (phase !== 'intro') return;
    broadcast(79, Buffer.alloc(0));
    beginTurn();
  }

  function start() {
    breaker = (breaker + 1) % names.length;
    turn = eightBall ? (breaker % 2) * sideSize + (breaker >> 1) : breaker;
    seed = randomInt(512);
    roundOptions = [...options];
    if (roundOptions[2] === 5) roundOptions[2] = seed % 5;
    table = createPoolRack(game, seed);
    number = 0;
    resigned = 0;
    lives?.fill(3);
    killerPlaces?.fill(0);
    nextKillerPlace = names.length;
    groups.fill(-1);
    lastShooters.fill(-1);
    extraVisit = false;
    groupChoice = undefined;
    ballInHand = 1;
    placement = pending = winner = undefined;
    phase = 'intro';
    ready.clear();
    votes.clear();
    viewingShots.clear();
    viewersMissingVisit.clear();
    for (const [member, seat] of seats) sendSnapshot(member, seat);
    for (const player of spectators) sendSnapshot(player, -1);
    schedule(15000, releaseIntro);
  }

  function finish(seat) {
    if (phase === 'finished') return;
    phase = 'finished';
    winner = seat;
    clearTimeout(timer);
    pending = undefined;
    groupChoice = undefined;
    if (rated) {
      if (seat === 255) rateResult([]);
      else if (lives) rateResult(members, killerPlaces);
      else rateResult(members, members.map((_, index) =>
        eightBall ? Number(side(index) !== side(seat)) : Number(index !== seat)));
    }
    broadcast(69, Buffer.of(seat));
    for (const player of viewingShots.keys()) pendingViewers.add(player);
    viewingShots.clear();
    admitViewers();
  }

  function recordKillerEliminations(seatsOut) {
    if (!killerPlaces || !rated) return;
    for (const seat of seatsOut) killerPlaces[seat] = nextKillerPlace;
    nextKillerPlace -= seatsOut.length;
  }

  function assignGroup(group) {
    groups[side(turn)] = group;
    groups[1 - side(turn)] = 1 - group;
  }

  function refreshView(player) {
    const view = viewingShots.get(player);
    if (view) view.refresh = true;
    else pendingViewers.add(player);
  }

  function endShot(resolution) {
    if (lives?.[turn] === 0 && !(resigned & (1 << turn))) recordKillerEliminations([turn]);
    const reply = new PacketBuilder().u16(duration).u24(resolution).finish();
    for (const view of viewingShots.values()) {
      if (view.number === number) view.reply = reply;
    }
    broadcast(75, reply);
    if (resolution & STRIKER_WINS) {
      const teammate = eightBall ? activeSeats().find(seat => side(seat) === side(turn)) : undefined;
      return finish(isActive(turn) ? turn : teammate ?? nextSeat());
    }
    if (resolution & STRIKER_LOSES) return finish(nextSeat());
    const survivor = winnerByForfeit();
    if (survivor !== undefined) return finish(survivor);
    if (resolution & CHOOSE_GROUP) {
      phase = 'choice';
      groupChoice = resolution;
      if (!isActive(turn)) return chooseGroup(1);
      schedule(duration * TICK_MS, () => chooseGroup(1));
      return;
    }
    advanceShot(resolution);
  }

  function chooseGroup(value, player) {
    const resolution = groupChoice;
    groupChoice = undefined;
    assignGroup(value - 1);
    for (const view of viewingShots.values()) {
      if (view.number === number) view.choice = value;
    }
    // The client that chose has already applied the decision locally.
    broadcast(77, Buffer.of(value), player);
    advanceShot(resolution);
  }

  function advanceShot(resolution) {
    const keep = Boolean(resolution & KEEP_TURN);
    const strikerLeft = !isActive(turn);
    const forcedChange = (resolution & CHANGE_TURN) || strikerLeft;
    if (strikerLeft && eightBall) {
      for (const player of [...seats.keys(), ...spectators]) refreshView(player);
    }
    if (!forcedChange && !keep && extraVisit) {
      // The snapshot's shot and table fields cannot carry an extra visit.
      // Refresh viewers after this shot consumes the visit they missed.
      for (const player of viewersMissingVisit) refreshView(player);
    }
    if (forcedChange || !keep) viewersMissingVisit.clear();
    if (forcedChange || (!keep && !extraVisit)) turn = nextSeat();
    if (eightBall) extraVisit = Boolean(resolution & EXTRA_VISIT) || (!forcedChange && keep && extraVisit);
    ballInHand = resolution & CENTER_PLACEMENT ? 3 : resolution & (BREAK_PLACEMENT | RERACK) ? 1
      : resolution & FREE_PLACEMENT ? 2 : 0;
    placement = undefined;
    seed = -1;
    if (resolution & RERACK) {
      seed = randomInt(512) + 1;
      table = createPoolRack(game, seed);
      const {x, y} = table.balls[0];
      placement = {x, y};
    } else if (resolution & RESTORE_CUE) {
      restorePoolCue(table);
    }
    number++;
    beginTurn();
  }

  function timeoutShot() {
    if (phase !== 'aim') return;
    broadcast(68, Buffer.concat([Buffer.of(number), Buffer.alloc(8)]));
    if (placement) Object.assign(table.balls[0], placement);
    const resolution = eightBall ? resolveEightBallTimeout(table, ballInHand, groups[side((turn + 1) % names.length)])
      : resolvePoolTimeout(ballInHand, lives, turn, seed >= 0);
    endShot(resolution);
  }

  function strike(payload) {
    const input = {
      angle: payload.readInt16BE(1), elevation: payload.readInt16BE(3), power: payload.readInt16BE(5),
      offsetX: payload.readInt8(7), offsetY: payload.readInt8(8),
    };
    let result;
    try { result = simulatePoolShot(table, input, {placement}); }
    catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return;
    }
    phase = 'shot';
    pending = {result, expected: poolShotChecksum(result.table, guide), checked: new Set()};
    schedule((result.frames + 1000) * TICK_MS, () => {
      const missing = activeSeats().filter(seat => !pending.checked.has(members[seat]));
      for (const seat of missing) {
        const player = members[seat];
        resigned |= 1 << seat;
        pendingViewers.add(player);
      }
      recordKillerEliminations(missing);
      broadcast(71, Buffer.of(resigned));
      const survivor = winnerByForfeit();
      if (survivor !== undefined) finish(survivor);
      else finishVerifiedShot();
    });
    broadcast(68, payload);
    for (const player of [...spectators, ...seats.keys()]) {
      if (synchronizeNow(player) && !isActive(seats.get(player))) {
        viewingShots.set(player, {number, expected: pending.expected});
      }
    }
  }

  function finishVerifiedShot() {
    if (activeSeats().some(seat => !pending.checked.has(members[seat]))) return;
    const {result} = pending;
    pending = undefined;
    let resolution;
    if (eightBall) {
      // The stock foul-snooker check uses the next seat index even in team games.
      const outcome = resolveEightBallShot(eightBallTargetGroup(table, groups[side(turn)]),
        groups[side((turn + 1) % names.length)], seed >= 0, result);
      if (outcome.group !== undefined) assignGroup(outcome.group);
      resolution = outcome.flags;
    } else {
      resolution = lives ? resolveKillerShot(lives, turn, seed >= 0, result)
        : resolveNineBallShot(lowestPoolBall(table), result);
    }
    table = result.table;
    endShot(resolution);
  }

  function forfeit(seat, rejoin = false) {
    const player = members[seat];
    if (rejoin) pendingViewers.add(player);
    resigned |= 1 << seat;
    recordKillerEliminations([seat]);
    broadcast(71, Buffer.of(resigned));
    const survivor = winnerByForfeit();
    if (survivor !== undefined) return finish(survivor);
    if (phase === 'shot') {
      finishVerifiedShot();
    } else if (phase === 'choice' && seat === turn) {
      chooseGroup(1);
    } else if (phase === 'aim' && seat === turn) {
      // Updating the existing shot keeps the client's ball-in-hand mode.
      turn = nextSeat();
      if (eightBall) {
        extraVisit = false;
        for (const viewer of [...spectators, ...seats.keys()]) refreshView(viewer);
      }
      beginTurn();
    } else if (phase === 'intro') {
      if (seat === turn) turn = nextSeat();
      if (activeSeats().every(index => ready.has(members[index]))) releaseIntro();
    }
  }

  function confirmShot(player, payload) {
    if (phase !== 'shot' || pending.checked.has(player)) return;
    if (pending.expected !== payload.readBigUInt64BE(0)) return forfeit(seats.get(player), true);
    pending.checked.add(player);
    finishVerifiedShot();
  }

  function acknowledgeView(player, opcode, bytes) {
    const observed = viewingShots.get(player);
    if (opcode !== 69 || !observed) return;
    viewingShots.delete(player);
    const sameTable = observed.expected === Buffer.from(bytes).readBigUInt64BE(0);
    if (!observed.reply && phase === 'shot' && sameTable) return;
    if (observed.reply && !observed.refresh && sameTable && phase === 'choice' && observed.number === number) {
      send(player, 75, observed.reply);
    } else if (observed.reply && !observed.refresh && sameTable && phase === 'aim' && observed.number === number - 1) {
      send(player, 75, observed.reply);
      if (observed.choice) send(player, 77, Buffer.of(observed.choice));
      if (resigned) send(player, 71, Buffer.of(resigned));
      syncTurn(player);
    } else {
      pendingViewers.add(player);
      if (phase !== 'shot' && phase !== 'choice') admitViewers();
    }
  }

  function command(player, opcode, bytes) {
    const seat = seats.get(player);
    if (seat === undefined) return false;
    const payload = Buffer.from(bytes);
    if (opcode === 67 && phase !== 'finished' && isActive(seat)) {
      if (phase === 'shot' && !pending.checked.has(player)) viewingShots.set(player, {number, expected: pending.expected});
      forfeit(seat);
    } else if (opcode === 68 && phase === 'finished' && seats.size === names.length) {
      if (!votes.delete(player)) votes.add(player);
      broadcast(72, Buffer.of([...votes].reduce((mask, member) => mask | (1 << seats.get(member)), 0)));
      if (votes.size === names.length) {
        rated = false;
        startUnratedRematch();
        start();
      }
    } else if (opcode === 73 && phase === 'intro') {
      ready.add(player);
      if (activeSeats().every(index => ready.has(members[index]))) releaseIntro();
    } else if (opcode === 69) {
      if (viewingShots.has(player)) acknowledgeView(player, opcode, payload);
      else if (isActive(seat)) confirmShot(player, payload);
    } else if (opcode === 71 && phase === 'choice' && seat === turn && isActive(seat) &&
               (payload[0] === 1 || payload[0] === 2)) {
      chooseGroup(payload[0], player);
    } else if (phase === 'aim' && seat === turn) {
      if (performance.now() >= deadline) {
        timeoutShot();
      } else if (opcode === 65 && payload[0] === (number & 255)) {
        strike(payload);
      } else if (opcode === 70 && payload.readUInt16BE(0) <= 4096 &&
                 payload.readUInt16BE(2) <= 2047 && payload.readUInt16BE(4) <= 1024 &&
                 payload.readInt8(6) ** 2 + payload.readInt8(7) ** 2 <= 9216) {
        broadcast(76, payload, player);
      } else if (opcode === 72 && ballInHand) {
        const proposed = {x: payload.readInt32BE(0), y: payload.readInt32BE(4)};
        if (canPlacePoolCue(table, proposed, ballInHand)) {
          placement = proposed;
          broadcast(78, payload, player);
        }
      }
    }
    return false;
  }

  function leave(player) {
    const seat = seats.get(player);
    const active = isActive(seat);
    seats.delete(player);
    viewingShots.delete(player);
    viewersMissingVisit.delete(player);
    pendingViewers.delete(player);
    if (phase !== 'finished' && seats.size && active) forfeit(seat);
    send(player, 66, Buffer.alloc(0));
    return seats.size === 0;
  }

  return {
    start, command, leave,
    computerStep(player) {
      if (phase === 'finished' && votes.size && !votes.has(player)) return command(player, 68, []);
      if (phase === 'intro') return command(player, 73, Buffer.alloc(0));
      if (phase === 'shot') {
        pending.checked.add(player);
        return finishVerifiedShot();
      }
      if (seats.get(player) !== turn) return;
      if (phase === 'choice') return chooseGroup(1, player);
      if (phase !== 'aim') return;
      const cue = placement ?? table.balls[0];
      const target = table.balls[lowestPoolBall(table)];
      if (!target) return;
      const angle = Math.round(Math.atan2(target.y - cue.y, target.x - cue.x) * 1024 / Math.PI) & 2047;
      command(player, 65, new PacketBuilder().u8(number & 255).u16(angle).u16(512)
        .u16(number ? 2350 : 3900).u16(0).finish());
    },
    watch(player) {
      pendingViewers.add(player);
      if (phase !== 'shot' && phase !== 'choice') admitViewers();
      return true;
    },
    unwatch(player) {
      pendingViewers.delete(player);
      viewingShots.delete(player);
      viewersMissingVisit.delete(player);
      if (spectators.delete(player)) send(player, 66, Buffer.alloc(0));
    },
    spectatorCommand: acknowledgeView,
    close() {
      clearTimeout(timer);
      for (const player of seats.keys()) send(player, 66, Buffer.alloc(0));
      for (const player of spectators) send(player, 66, Buffer.alloc(0));
    },
  };
}

function acceptsPoolTable(count, [, game]) {
  if (game === 0) return count % 2 === 0;
  return game === 2 || count === 2;
}

export function createPoolService(context, highscores) {
  return createGameLobby(context, highscores, {
    gameName: 'Pool', capacities: [2, 3, 4, 5, 6, 7, 8], optionCounts: POOL_OPTION_COUNTS,
    ratings: openTurnGameRatings(context.storage, context.accountNameForId),
    acceptsRatedTable: (count, options) => acceptsPoolTable(count, options) && (options[1] !== 1 || options[2] === 0),
    clientMatchLengths: CLIENT_LENGTHS, serverMatchLengths: SERVER_LENGTHS, keepMatchOnHostLeave: true,
    setupMessage: 'Eight-ball requires two equal teams. Nine-ball requires two players.',
    startMatch(settings) {
      if (!acceptsPoolTable(settings.members.length, settings.options)) return null;
      return createPoolMatch(settings);
    },
  });
}
