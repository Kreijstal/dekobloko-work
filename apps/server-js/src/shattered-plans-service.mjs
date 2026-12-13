import {randomInt} from 'node:crypto';
import {createGameLobby} from './game-lobby.mjs';
import {openTurnGameRatings} from './turn-game-ratings.mjs';
import {createShatteredMap, loadShatteredNameCount} from './shattered-plans-map.mjs';
import {clientMatchLengths, openingPacket, orderChecksum, readOrders, serverMatchLengths, turnPacket, TURN_TICKS,
  writeOrders} from './shattered-plans-protocol.mjs';
import {newShatteredGame, resignShatteredSeat, resolveShatteredTurn, shatteredChecksum,
  shatteredObjectiveLeaders, validOrders} from './shattered-plans-rules.mjs';

const TICK_MS = 20;
const MAX_TURN_ORDERS = 990; // At most five bytes each in the client's 5,000-byte packet buffer.
const DRAW = -1;

function newMap(size, playerCount, nameCount, gameType) {
  // Tiny Derelicts galaxies often lack enough separated four-lane homeworlds.
  const attempts = gameType === 3 ? 128 : 50;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const seed = randomInt(0x100000000) | 0;
    const map = createShatteredMap(seed, size, playerCount, nameCount, gameType);
    if (map) return map;
  }
  throw new Error('Unable to generate a Shattered Plans map');
}

function orderKey({kind, source, target, type}) {
  if (kind === 'project') return `project:${type}`;
  if (kind === 'build') return `build:${target}`;
  return `move:${source}:${target}`;
}

function allianceMask(pacts) {
  let mask = 0;
  for (const [seat, times] of pacts.entries()) {
    for (let other = seat + 1; other < pacts.length; other++) mask = (mask << 1) | Number(times[other] > 0);
  }
  return mask;
}

export function createShatteredMatch({members, options, send, rated, rateResult, startUnratedRematch}, nameCount) {
  const [, clock, gameType, size] = options;
  const draftLimit = Math.floor(MAX_TURN_ORDERS / members.length);
  const total = (1 << members.length) - 1;
  const viewers = new Set(members);
  const spectators = new Set();
  const submitted = new Set();
  let drafts, state, timer, deadline, winner, rematchVotes, left, finishingGroups;
  let spectatorReplay;

  function broadcast(opcode, payload) {
    if (spectatorReplay && [62, 63, 66, 67, 68].includes(opcode)) spectatorReplay.push([opcode, payload]);
    for (const viewer of viewers) send(viewer, opcode, payload);
    for (const viewer of spectators) send(viewer, opcode, payload);
  }

  function ticksLeft() {
    return winner === undefined ? Math.max(0, Math.ceil((deadline - performance.now()) / TICK_MS)) : 0;
  }

  function scheduleTurn() {
    clearTimeout(timer);
    deadline = performance.now() + TURN_TICKS[clock] * TICK_MS;
    timer = setTimeout(advance, TURN_TICKS[clock] * TICK_MS);
    timer.unref?.();
  }

  function living() {
    return members.flatMap((_, seat) => state.defeated & (1 << seat) ? [] : [seat]);
  }

  function waiting() {
    broadcast(69, Buffer.of(living().filter(seat => !submitted.has(seat)).length));
  }

  function currentTurnPacket() {
    return turnPacket(state, allianceMask(state.pacts), 0, shatteredChecksum(state), ticksLeft());
  }

  function snapshotPackets(seat) {
    const packets = [[58, openingPacket(state, seat, rated, submitted.has(seat))]];
    if (state.resigned) packets.push([63, Buffer.of(state.resigned)]);
    if (state.drawVotes) packets.push([62, Buffer.of(state.drawVotes)]);
    packets.push([66, currentTurnPacket()]);
    return packets;
  }

  function publishOpening(player, seat) {
    const replay = seat < 0 && spectatorReplay;
    for (const [opcode, payload] of replay || snapshotPackets(seat)) send(player, opcode, payload);
    if (replay) send(player, 66, currentTurnPacket());
    if (left) send(player, 65, Buffer.of(left));
    send(player, 69, Buffer.of(living().filter(index => !submitted.has(index)).length));
    if (winner !== undefined) send(player, 61, Buffer.of(winner));
    if (rematchVotes) send(player, 64, Buffer.of(rematchVotes));
  }

  function startRound() {
    state = newShatteredGame(newMap(size, members.length, nameCount, gameType), members, options);
    drafts = members.map(() => new Map());
    spectatorReplay = null;
    finishingGroups = [];
    submitted.clear();
    winner = undefined;
    rematchVotes = left = 0;
    scheduleTurn();
    members.forEach((player, seat) => publishOpening(player, seat));
    for (const player of spectators) publishOpening(player, -1);
  }

  function finish(result, leaders = result === DRAW ? [] : [result]) {
    if (winner !== undefined) return;
    winner = result;
    clearTimeout(timer);
    if (rated) {
      const placements = members.map(() => 0);
      if (leaders.length) {
        const remaining = living();
        const otherSeats = remaining.filter(seat => !leaders.includes(seat));
        for (const seat of otherSeats) {
          placements[seat] = leaders.length + otherSeats.filter(other =>
            state.players[other].points > state.players[seat].points).length;
        }
        let place = remaining.length;
        for (const group of finishingGroups) {
          for (const seat of group) placements[seat] = place;
          place += group.length;
        }
      }
      rateResult(members, placements, result === DRAW);
    }
    broadcast(61, Buffer.of(result));
  }

  function updateSurvivors(before) {
    const alive = living();
    const lost = before.filter(seat => !alive.includes(seat));
    if (lost.length) finishingGroups.unshift(lost);
    if (alive.length < 2) finish(alive[0] ?? DRAW);
    else {
      const leaders = shatteredObjectiveLeaders(state, alive);
      if (leaders) finish(leaders.length === 1 ? leaders[0] : DRAW, leaders);
    }
  }

  function advance() {
    if (winner !== undefined) return;
    const before = living();
    const orders = before.flatMap(seat => {
      const draft = [...drafts[seat].values()];
      if (validOrders(state, seat, draft)) return draft;
      const legal = [];
      for (const kind of ['build', 'project', 'move']) {
        for (const order of draft) {
          if (order.kind === kind && validOrders(state, seat, [...legal, order])) legal.push(order);
        }
      }
      return legal;
    });
    const seed = randomInt(0x100000000) | 0;
    const alliances = allianceMask(state.pacts);
    // The Derelicts reader retains the seeded central net and appends extra
    // lanes out of index order. Replay from a snapshot the client can decode.
    if (gameType === 3 && !spectatorReplay && orders.some(order =>
      order.kind === 'project' && (order.type === 3 || (order.type === 2 && order.target === state.map.systems.length - 1)))) {
      spectatorReplay = snapshotPackets(-1);
    }
    broadcast(67, writeOrders(orders));
    resolveShatteredTurn(state, orders, seed);
    if (spectatorReplay && state.map.systems.at(-1).net && !state.links.length) spectatorReplay = null;
    const checksum = shatteredChecksum(state);
    // Both year-name indexes must be in range for the original client.
    state.year = [(7 * state.turn) % 19, (11 * state.turn) % 13];
    for (const draft of drafts) draft.clear();
    submitted.clear();
    scheduleTurn();
    broadcast(66, turnPacket(state, alliances, seed, checksum, ticksLeft()));
    updateSurvivors(before);
    if (state.turn === 255) finish(DRAW);
    if (winner === undefined) waiting();
  }

  function maybeAdvance() {
    if (living().every(seat => submitted.has(seat))) advance();
    else waiting();
  }

  function offerPact(seat, receiver) {
    if (state.defeated & (1 << receiver) || state.pacts[seat][receiver]) return;
    const from = state.players[seat];
    const to = state.players[receiver];
    from.offers |= 1 << receiver;
    if (to.offers & (1 << seat)) {
      state.pacts[seat][receiver] = state.pacts[receiver][seat] = 3;
      from.offers &= ~(1 << receiver);
      to.offers &= ~(1 << seat);
      broadcast(68, Buffer.of(1, seat, receiver));
    } else {
      const incoming = state.players.reduce((mask, player, index) =>
        player.offers & (1 << receiver) ? mask | (1 << index) : mask, 0);
      send(members[receiver], 68, Buffer.of(0, incoming));
    }
  }

  function updateOrders(seat, payload, replace) {
    const decoded = readOrders(payload.subarray(1), state.map.systems.length, seat, members.length);
    if (!decoded || decoded.length > draftLimit) return;
    const next = new Map(replace ? undefined : drafts[seat]);
    for (const order of decoded) {
      if (order.kind === 'pact') continue;
      const key = orderKey(order);
      if (order.quantity === 0 || order.target === null) next.delete(key);
      else next.set(key, order);
    }
    if (next.size > draftLimit) return;
    drafts[seat] = next;
    if (!replace) for (const order of decoded) if (order.kind === 'pact') offerPact(seat, order.receiver);
  }

  function resign(seat) {
    if (winner !== undefined || state.defeated & (1 << seat)) return;
    const before = living();
    resignShatteredSeat(state, seat);
    drafts[seat].clear();
    submitted.delete(seat);
    broadcast(63, Buffer.of(state.resigned));
    updateSurvivors(before);
    if (winner === undefined) maybeAdvance();
  }

  return {
    start: startRound,
    computerStep(player) {
      const seat = members.indexOf(player);
      if (winner !== undefined && rematchVotes && !(rematchVotes & (1 << seat))) return this.command(player, 65);
      if (winner !== undefined || submitted.has(seat) || !living().includes(seat)) return;
      const systems = state.map.systems;
      const orders = drafts[seat];
      const add = order => {
        if (validOrders(state, seat, [...orders.values(), order])) orders.set(orderKey(order), order);
      };
      for (const force of state.players[seat].territories) {
        const border = force.systems.find(id => systems[id].neighbors.some(n => systems[n].owner !== seat));
        if (border === undefined) continue;
        if (force.production) add({kind: 'build', target: border, quantity: force.production});
        const target = systems[border].neighbors.filter(n => systems[n].owner !== seat)
          .sort((a, b) => systems[a].garrison - systems[b].garrison)[0];
        const quantity = systems[border].garrison + force.production - 1;
        if (quantity > systems[target].garrison) add({kind: 'move', source: border, target, quantity});
      }
      submitted.add(seat);
      maybeAdvance();
    },
    command(player, opcode, bytes) {
      const seat = members.indexOf(player);
      if (!viewers.has(player)) return;
      if (winner !== undefined) {
        if (opcode !== 65 || viewers.size !== members.length) return;
        rematchVotes ^= 1 << seat;
        broadcast(64, Buffer.of(rematchVotes));
        if (rematchVotes === total) {
          rated = false;
          startUnratedRematch();
          startRound();
        }
        return;
      }
      if (state.defeated & (1 << seat)) return;
      if (opcode === 63) {
        state.drawVotes ^= 1 << seat;
        broadcast(62, Buffer.of(state.drawVotes));
        if ((state.drawVotes | state.defeated) === total) finish(DRAW);
        return;
      }
      if (opcode === 64) return resign(seat);
      if (bytes[0] !== state.turn) return;
      const payload = Buffer.from(bytes);
      if (opcode === 62) {
        if (submitted.delete(seat)) waiting();
      } else if (opcode === 61) {
        const orders = [...drafts[seat].values()];
        if (payload.readInt32BE(1) === orderChecksum(orders) && validOrders(state, seat, orders)) {
          submitted.add(seat);
          maybeAdvance();
        } else {
          submitted.delete(seat);
          send(player, 72, []);
        }
      } else if ((opcode === 59 || opcode === 60) && !submitted.has(seat)) {
        updateOrders(seat, payload, opcode === 60);
      }
    },
    leave(player) {
      if (!viewers.delete(player)) return viewers.size === 0;
      const seat = members.indexOf(player);
      left |= 1 << seat;
      broadcast(65, Buffer.of(left));
      if (rematchVotes) {
        rematchVotes = 0;
        broadcast(64, Buffer.of(0));
      }
      resign(seat);
      send(player, 60, []);
      return viewers.size === 0;
    },
    watch(player) {
      spectators.add(player);
      publishOpening(player, -1);
      return true;
    },
    unwatch(player) {
      if (spectators.delete(player)) send(player, 60, []);
    },
    close() {
      clearTimeout(timer);
      broadcast(60, []);
      viewers.clear();
      spectators.clear();
    },
  };
}

export function createShatteredPlansService(context, assetDirectory) {
  let nameCount;
  return createGameLobby(context, undefined, {
    gameName: 'Shattered Plans',
    capacities: [2, 3, 4, 5, 6],
    optionCounts: [5, 7, 4, 5, 2],
    ratings: openTurnGameRatings(context.storage, context.accountNameForId),
    keepMatchOnHostLeave: true,
    startOpcode: 58,
    clientMatchLengths,
    serverMatchLengths,
    startMatch(settings) {
      nameCount ??= loadShatteredNameCount(assetDirectory);
      return createShatteredMatch(settings, nameCount);
    },
  });
}
