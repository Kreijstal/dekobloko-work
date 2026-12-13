import {randomInt} from 'node:crypto';
import packets from './packets.js';
import {loadBrickABracLevels} from './brickabrac-levels.mjs';
import {brickOpening, createBrickABracBoards} from './brickabrac-board.mjs';
import {createGameLobby} from './game-lobby.mjs';
import {openTurnGameRatings} from './turn-game-ratings.mjs';

const {PacketBuilder} = packets;
const LEVEL_COUNTS = [1, 3, 5, 255]; // The signed repeat flag is -1.
const CLIENT_LENGTHS = {64: 0, 66: 0, 67: 0, 68: 2, 69: 6};
const SERVER_LENGTHS = {64: -2, 65: -2, 66: 0, 67: -1, 69: 4, 70: 1, 73: 5, 74: 9, 75: 2, 76: 6, 77: 4, 78: 5};
const BATCH_INTERVAL_MS = 100;
const MAX_BURST = 20;
const MAX_REPLAY_PACKETS = 30000;
const POWER_UP_LEAD_TICKS = 60; // The stock client can be 50 ticks ahead of an acknowledgement.
const SELF_TARGETED_POWERS = new Set([4, 5, 10, 12, 14, 17, 18]);
const POSITION_SPACING = 30;
const OVERTAKEN_TICKS = 500;

function createBrickABracMatch({members, options, send, rated, rateResult, startUnratedRematch}, levels, rotation) {
  const period = LEVEL_COUNTS[options[0]];
  const positions = members.map(() => 0);
  const overtaken = members.map(() => 0);
  const players = new Set(members);
  const active = new Set();
  const spectators = new Set();
  const completed = [];
  const eliminated = [];
  const eliminationOpcodes = new Map();
  let seed;
  let boards;
  let inputBudgets;
  let history;
  let finished;
  let rematchVotes;

  function startPacket(seat) {
    const packet = new PacketBuilder().u8(rated ? 1 : 0).u8(members.length).u8(seat);
    for (const player of members) packet.jagex_string(player.accountName);
    return packet.u32(seed).u8(period).u8(0).finish();
  }

  function startRound() {
    seed = randomInt(0x7fffffff);
    if (rotation && levels) {
      let next = brickOpening(seed, members.length, levels.length);
      // Selector zero rolls a second, client-only background. Pick an
      // explicit background so two consecutive starts visibly differ.
      for (let tries = 0; tries < 64 && (!next.background || next.level === rotation.level ||
        next.background === rotation.background); tries++) {
        seed = randomInt(0x7fffffff);
        next = brickOpening(seed, members.length, levels.length);
      }
      Object.assign(rotation, next);
    }
    boards = levels ? createBrickABracBoards(levels, seed, members.length, period === 255 ? 0 : period) : [];
    inputBudgets = members.map(() => ({tokens: MAX_BURST, at: performance.now()}));
    positions.fill(0);
    overtaken.fill(0);
    completed.length = 0;
    eliminated.length = 0;
    eliminationOpcodes.clear();
    history = [];
    finished = false;
    rematchVotes = 0;
    for (const seat of members.keys()) {
      active.add(seat);
      send(members[seat], 64, startPacket(seat));
    }
    for (const spectator of spectators) send(spectator, 65, startPacket(255));
  }

  function broadcast(opcode, payload, except) {
    if (history?.length === MAX_REPLAY_PACKETS) history = null;
    history?.push([opcode, payload]);
    for (const player of players) if (player !== except) send(player, opcode, payload);
    for (const player of spectators) send(player, opcode, payload);
  }

  function leave(player) {
    if (!players.delete(player)) return players.size === 0;
    const seat = members.indexOf(player);
    if (!finished && active.delete(seat)) {
      recordElimination(seat, 69);
      finishIfDecided();
    } else if (finished && rematchVotes) {
      rematchVotes = 0;
      broadcast(70, Buffer.of(0));
    }
    send(player, 66, []);
    return players.size === 0;
  }

  function recordPlace(seat) {
    active.delete(seat);
    completed.push(seat);
  }

  function recordElimination(seat, opcode) {
    eliminationOpcodes.set(seat, opcode);
    eliminated.push(seat);
    broadcast(opcode, Buffer.of(seat, 0, 0, 0));
  }

  function finishIfDecided() {
    if (active.size > 1) return;
    if (active.size === 1) recordPlace(active.values().next().value);
    finished = true;
    const order = [...completed, ...eliminated.slice().reverse()];
    const changes = rated ? rateResult(order.map(seat => members[seat])) : undefined;
    for (const [place, seat] of order.entries()) {
      const packet = new PacketBuilder().u8(seat).u24(changes?.[place] ?? 0);
      if (place < completed.length) broadcast(78, packet.u8(place + 1).finish());
      else if (changes?.[place]) broadcast(eliminationOpcodes.get(seat), packet.finish());
    }
    broadcast(67, Buffer.of(...order));
  }

  function updateOvertakes(seat) {
    const reversed = new Set();
    for (const previous of active) {
      let next = (previous + 1) % members.length;
      while (next !== previous && !active.has(next)) next = (next + 1) % members.length;
      if (next === previous) continue;
      const gap = (next - previous + members.length) % members.length * POSITION_SPACING;
      if (positions[next] + gap < positions[previous]) reversed.add(next);
    }
    for (const index of active) if (!reversed.has(index)) overtaken[index] = 0;
    if (reversed.has(seat) && (overtaken[seat] += 5) >= OVERTAKEN_TICKS) {
      active.delete(seat);
      recordElimination(seat, 77);
    }
  }

  function distributePower(seat, type) {
    for (const recipient of active) {
      if ((recipient === seat) !== SELF_TARGETED_POWERS.has(type)) continue;
      const board = boards[recipient];
      const at = board.tick() + POWER_UP_LEAD_TICKS;
      board.schedulePower(type, at);
      broadcast(76, new PacketBuilder().u8(recipient).u8(type).u32(at).finish());
    }
  }

  function takeInputToken(seat) {
    const budget = inputBudgets[seat];
    const now = performance.now();
    budget.tokens = Math.min(MAX_BURST, budget.tokens + (now - budget.at) / BATCH_INTERVAL_MS);
    budget.at = now;
    if (budget.tokens < 1) return false;
    budget.tokens--;
    return true;
  }

  return {
    start: startRound,
    computerStep(player) {
      const seat = members.indexOf(player);
      if (finished && rematchVotes && !(rematchVotes & (1 << seat))) return this.command(player, 67);
      if (!active.has(seat) || finished || !boards[seat]) return;
      const mask = boards[seat].computerInput();
      const controls = mask * 0x2492;
      this.command(player, 68, Buffer.of(controls >> 8, controls));
    },
    command(player, opcode, payload) {
      if (!players.has(player)) return false;
      if (opcode === 66) return leave(player);
      const seat = members.indexOf(player);
      if (opcode === 67 && finished && players.size === members.length) {
        rematchVotes ^= 1 << seat;
        broadcast(70, Buffer.of(rematchVotes));
        if (rematchVotes === (1 << members.length) - 1) {
          if (rated) {
            rated = false;
            startUnratedRematch();
          }
          startRound();
        }
        return false;
      }
      if (finished || (opcode !== 68 && opcode !== 69) || payload.length !== CLIENT_LENGTHS[opcode]) return false;
      if (!active.has(seat)) return false;
      if (!takeInputToken(seat)) return leave(player);
      const board = boards[seat];
      if (board) {
        const batch = Buffer.from(payload);
        const controls = batch.readUInt16BE(0);
        for (let shift = 13; shift >= 1; shift -= 3) board.advance((controls >>> shift) & 7);
        if (opcode === 69 && board.maskedChecksum() !== batch.readUInt32BE(2)) return leave(player);
        positions[seat] = board.position();
      }
      const position = positions[seat] & 65535;
      send(player, 75, new PacketBuilder().u16(position).finish());
      const input = new PacketBuilder().u8(seat).u16(position).raw(payload).finish();
      broadcast(opcode === 69 ? 74 : 73, input, player);
      if (board) {
        if (board.complete()) {
          recordPlace(seat);
          const runners = [...active].sort((a, b) => positions[b] - positions[a] || a - b);
          for (const runner of runners) recordPlace(runner);
        } else {
          for (const type of board.takeCollected()) distributePower(seat, type);
          updateOvertakes(seat);
        }
        finishIfDecided();
      }
      return false;
    },
    leave,
    watch(player) {
      if (!history) return false;
      spectators.add(player);
      send(player, 65, startPacket(255));
      for (const [opcode, payload] of history) send(player, opcode, payload);
      return true;
    },
    unwatch(player) {
      if (spectators.delete(player)) send(player, 66, []);
    },
    close() {
      for (const player of players) send(player, 66, []);
      for (const player of spectators) send(player, 66, []);
      players.clear();
      spectators.clear();
      history = null;
    },
  };
}

export function createBrickABracService(context, accounts, assetDirectory) {
  const levels = loadBrickABracLevels(assetDirectory);
  const ratings = levels ? openTurnGameRatings(context.storage, context.accountNameForId) : undefined;
  return createGameLobby(context, accounts, {
    gameName: 'Brick-a-Brac',
    capacities: [2, 3, 4, 5],
    optionCounts: [LEVEL_COUNTS.length],
    clientMatchLengths: CLIENT_LENGTHS,
    serverMatchLengths: SERVER_LENGTHS,
    ratings,
    startMatch: match => createBrickABracMatch(match, levels, context.rotation),
  });
}
