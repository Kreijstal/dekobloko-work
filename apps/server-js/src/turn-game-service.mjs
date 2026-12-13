import packets from './packets.js';
import {createLobbyChat} from './lobby-chat.mjs';
import {openTurnGameRatings} from './turn-game-ratings.mjs';
import {readRatedFilters} from './rated-filters.mjs';

const {PacketBuilder} = packets;
export const DRAW = -1;
export const PLAYING = -2;

export function createTurnGameService(context, rules) {
  const {send, close, storage, accountNameForId} = context;
  const players = new Map();
  const rooms = new Map();
  const memberRooms = new Map();
  const chat = createLobbyChat(context, players, memberRooms, player => {
    const room = memberRooms.get(player);
    if (room?.members[0] === player && room.policy === 2) updateTable(room);
  });
  const watchedRooms = new Map();
  const ratedSetup = new Set();
  const ratedQueue = new Map();
  const ratings = openTurnGameRatings(storage, accountNameForId);
  const optionCounts = [rules.clockTicks.length, ...(rules.extraOptionCounts ?? [])];
  const defaultOptions = [rules.defaultTimeControl, ...(rules.defaultExtraOptions ?? [])];
  let roomId = 0;

  function createRoom(options, policy, allowSpectators, rated = false) {
    if (rooms.size >= 65535) return null;
    do { roomId = (roomId % 65535) + 1; } while (rooms.has(roomId));
    const room = {id: roomId, members: [], watchers: new Set(), invites: new Set(), match: null,
      options, policy, allowSpectators, rated};
    rooms.set(room.id, room);
    return room;
  }

  function canJoin(room, player) {
    return room.policy === 4 || room.invites.has(player.playerId) ||
      (room.policy === 2 && chat.isFriend(room.members[0], player));
  }

  function roomDetails(room, packet, viewer) {
    const active = room.match?.winner === PLAYING;
    const completed = room.match && !active && room.members.length === 2;
    let flags = active ? 64 : 8;
    if (room.allowSpectators) flags |= 16;
    if (room.rated) flags |= 32;
    if (!room.rated && !active && !completed && (!viewer || canJoin(room, viewer))) flags |= 128;
    if (completed) flags |= 4;
    const elapsed = room.match ? Math.floor((room.match.endedAt ?? performance.now()) - room.match.startedAt) : 0;
    const rating = room.rated ? Math.round(room.members.reduce((sum, player) => sum + ratings.get(player).rating, 0) / room.members.length) : 0;
    packet.u8(2).u8(room.policy).u8(flags).raw(room.options).u16(rating).u32(elapsed);
    if (completed) packet.u32(elapsed);
    return packet.u64(room.members[0].playerId).cstring(room.members[0].accountName).finish();
  }

  function tableRow(room, viewer) {
    return roomDetails(room, new PacketBuilder().u8(8).u16(room.id).u8(room.members.length), viewer);
  }

  function updateTable(room) {
    if (rooms.get(room.id) !== room) return;
    const settings = roomDetails(room, new PacketBuilder().u8(20));
    for (const player of players.values()) send(player, 10, tableRow(room, player));
    for (const member of room.members) send(member, 10, settings);
  }

  function playerRow(player, inTable = false) {
    const {rating, games} = ratings.get(player);
    return inTable
      ? packets.build_player_joined_room(player.playerId, player.accountName, {rating, rated_games: games})
      : packets.build_lobby_player(player.playerId, player.accountName, rating, {rated_games: games});
  }

  function sendRating(player) {
    const {rating, games} = ratings.get(player);
    send(player, 10, new PacketBuilder().u8(22).u16(rating).varint7(games).finish());
  }

  function enterLobby(player) {
    const previous = players.get(player.playerId);
    if (previous === player) return;
    if (previous) close(previous);
    send(player, 14, []);
    send(player, 10, packets.build_local_player_id(player.playerId));
    sendRating(player);
    const row = playerRow(player);
    for (const peer of players.values()) {
      send(peer, 10, row);
      send(player, 10, playerRow(peer));
    }
    players.set(player.playerId, player);
    send(player, 10, row);
    chat.enter(player);
    for (const room of rooms.values()) send(player, 10, tableRow(room, player));
  }

  function stopWatching(player) {
    const room = watchedRooms.get(player);
    if (!room) return;
    room.watchers.delete(player);
    watchedRooms.delete(player);
    send(player, 59, []);
  }

  function joinTable(player, room) {
    if (!room || memberRooms.has(player) || room.members.length >= 2 || room.match?.winner === PLAYING) return;
    stopWatching(player);
    ratedSetup.delete(player);
    ratedQueue.delete(player);
    for (const watcher of room.watchers) stopWatching(watcher);
    room.match = null;
    const joined = room.members.slice();
    room.members.push(player);
    memberRooms.set(player, room);
    send(player, 10, roomDetails(room, new PacketBuilder().u8(4).u16(room.id)));
    if (room.invites.delete(player.playerId)) {
      send(joined[0], 10, packets.build_host_invitation_removed(player.playerId, 0));
    }
    const row = playerRow(player, true);
    for (const peer of joined) {
      send(peer, 10, row);
      send(player, 10, playerRow(peer, true));
    }
    send(player, 10, row);
    updateTable(room);
  }

  function leaveTable(player, reply = packets.build_leave_room_reply()) {
    const room = memberRooms.get(player);
    if (!room) return;
    if (room.match?.winner === PLAYING) finish(room, 1 - room.match.seats.indexOf(player));
    const hostLeft = room.members[0] === player;
    room.members.splice(room.members.indexOf(player), 1);
    memberRooms.delete(player);
    send(player, 10, reply);
    send(player, 59, []);
    if (room.rated || hostLeft || !room.members.length) {
      rooms.delete(room.id);
      for (const member of room.members) {
        memberRooms.delete(member);
        send(member, 10, packets.build_leave_room_reply());
        send(member, 59, []);
      }
      for (const watcher of room.watchers) stopWatching(watcher);
      for (const peer of players.values()) send(peer, 10, packets.build_remove_room(room.id));
      return;
    }
    for (const member of room.members) send(member, 10, packets.build_player_left_room(player.playerId));
    updateTable(room);
  }

  function disconnect(player) {
    if (players.get(player.playerId) !== player) return;
    players.delete(player.playerId);
    chat.leave(player);
    ratedSetup.delete(player);
    ratedQueue.delete(player);
    stopWatching(player);
    leaveTable(player);
    for (const room of rooms.values()) room.invites.delete(player.playerId);
    for (const peer of players.values()) send(peer, 10, packets.build_lobby_player_left(player.playerId));
  }

  function broadcastMatch(room, opcode, payload) {
    for (const member of room.members) send(member, opcode, payload);
    for (const watcher of room.watchers) send(watcher, opcode, payload);
  }

  function remainingTicks(match, now = performance.now()) {
    return Math.max(0, Math.ceil((match.deadline - now) / 20));
  }

  function finish(room, winner, reason = 0) {
    const match = room.match;
    if (match.winner !== PLAYING) return;
    clearTimeout(match.timer);
    match.winner = winner;
    match.endedAt = performance.now();
    match.ticks[match.active] = remainingTicks(match, match.endedAt);
    if (room.rated) {
      try {
        ratings.record(match.seats, winner);
      } catch (error) {
        // Keep the result playable even if storage failed. Neither rating is committed.
        console.error('Unable to persist game ratings:', error.message);
      }
      for (const player of match.seats) {
        sendRating(player);
        const row = playerRow(player);
        for (const peer of players.values()) send(peer, 10, row);
      }
      for (const player of room.members) {
        for (const peer of room.members) send(player, 10, playerRow(peer, true));
      }
    }
    match.result = rules.resultPacket?.(winner, reason) ?? Buffer.of(winner & 255);
    broadcastMatch(room, 62, match.result);
    updateTable(room);
  }

  function beginTurn(room, now) {
    const match = room.match;
    match.deadline = now + match.ticks[match.active] * 20;
    function expire() {
      if (room.match !== match || match.winner !== PLAYING) return;
      const delay = match.deadline - performance.now();
      if (delay > 0) {
        match.timer = setTimeout(expire, Math.ceil(delay));
        match.timer.unref?.();
        return;
      }
      match.ticks[match.active] = 0;
      broadcastMatch(room, 60, rules.clockPacket(match, match.active, 0));
      finish(room, 1 - match.active);
    }
    expire();
  }

  function startMatch(room) {
    if (room.members.length !== 2 || room.match?.winner === PLAYING) return;
    const starter = room.match ? 1 - room.match.starter : 0;
    const now = performance.now();
    const ticks = rules.clockTicks[room.options[0]];
    const match = room.match = {board: rules.createBoard(room.options), seats: room.members.slice(), starter,
      active: starter, token: 0, ticks: [ticks, ticks], winner: PLAYING, offers: 0, rematchOffers: 0, startedAt: now};
    for (const [seat, player] of match.seats.entries()) send(player, 57, rules.startPacket(room, seat, false));
    for (const watcher of room.watchers) send(watcher, 58, rules.startPacket(room, -2, false));
    broadcastMatch(room, 60, rules.clockPacket(match, starter, ticks + rules.firstClockOffset));
    beginTurn(room, now);
    updateTable(room);
  }

  function watch(player, room) {
    if (!room?.allowSpectators || !room.match || memberRooms.has(player) || ratedSetup.has(player)) return;
    stopWatching(player);
    watchedRooms.set(player, room);
    room.watchers.add(player);
    const {match} = room;
    send(player, 58, rules.startPacket(room, -2, true));
    const active = match.active;
    if (!rules.perTurnClock) {
      send(player, 60, rules.clockPacket(match, 1 - active, match.ticks[1 - active] + rules.firstClockOffset));
    }
    const ticks = match.winner === PLAYING ? remainingTicks(match) : match.ticks[active];
    send(player, 60, rules.clockPacket(match, active, ticks));
    if (match.offers) send(player, 63, Buffer.of(match.offers));
    if (match.winner !== PLAYING) send(player, 62, match.result);
  }

  function playMove(room, seat, payload) {
    const {match} = room;
    if (payload[0] !== match.token || seat !== match.active) return;
    const now = performance.now();
    if (now >= match.deadline) return;
    const move = rules.applyMove(match.board, seat, payload.subarray(1));
    if (!move) return;
    clearTimeout(match.timer);
    match.ticks[seat] = remainingTicks(match, now);
    if (!rules.perTurnClock) broadcastMatch(room, 60, rules.clockPacket(match, seat, match.ticks[seat]));
    broadcastMatch(room, 61, move.packet);
    if (move.winner !== PLAYING) return finish(room, move.winner, move.reason);
    match.active = 1 - seat;
    match.token = (match.token + 1) & 255;
    if (match.offers & (1 << match.active)) {
      match.offers = 0;
      broadcastMatch(room, 63, Buffer.of(0));
    }
    if (rules.perTurnClock) match.ticks[match.active] = rules.clockTicks[room.options[0]];
    broadcastMatch(room, 60, rules.clockPacket(match, match.active, match.ticks[match.active]));
    beginTurn(room, now);
  }

  function searchRatedMatch(player, payload) {
    const filters = readRatedFilters(payload, 1, optionCounts);
    if (!filters) return;
    ratedQueue.set(player, filters);
    send(player, 10, Buffer.concat([Buffer.of(3), payload.subarray(1)]));
    matchRated(player, filters);
  }

  function matchRated(player, filters) {
    for (const [peer, peerFilters] of ratedQueue) {
      if (peer === player) continue;
      const overlap = filters.options.map((mask, index) => mask & peerFilters.options[index]);
      const spectators = filters.spectators & peerFilters.spectators;
      if (overlap.includes(0) || !spectators) continue;
      const options = overlap.map((mask, index) => {
        const preferred = defaultOptions[index];
        return (mask & (1 << preferred)) !== 0 ? preferred : 31 - Math.clz32(mask & -mask);
      });
      const room = createRoom(options, 0, (spectators & 2) !== 0, true);
      if (!room) return;
      joinTable(peer, room);
      joinTable(player, room);
      startMatch(room);
      return;
    }
  }

  function handleLobbyAction(player, payload) {
    const room = memberRooms.get(player);
    const host = room?.members[0] === player;
    const action = payload[0];
    if (action < 4) {
      if (room) return;
      if (action === 0 && payload.length === 1) {
        stopWatching(player);
        ratedSetup.add(player);
        ratedQueue.delete(player);
        send(player, 10, [2]);
      } else if (ratedSetup.has(player)) {
        if (action === 1 && payload.length === 1) {
          ratedQueue.delete(player);
          ratedSetup.delete(player);
          send(player, 10, [0]);
        } else if (action === 2) {
          searchRatedMatch(player, payload);
        } else if (action === 3 && payload.length === 1) {
          ratedQueue.delete(player);
          send(player, 10, [2]);
        }
      }
      return;
    }
    if ((action === 4 || action === 5) && payload.length === 3 + optionCounts.length && payload[1] === 2 &&
        optionCounts.every((count, index) => payload[3 + index] < count)) {
      const policy = payload[2] & 63;
      if (policy > 4) return;
      const options = Array.from(payload.subarray(3));
      if (action === 4 && !room) {
        joinTable(player, createRoom(options, policy, (payload[2] & 128) !== 0));
      } else if (action === 5 && host && !room.rated && room.match?.winner !== PLAYING) {
        room.options = options;
        room.policy = policy;
        room.allowSpectators = (payload[2] >> 6) === 2;
        if (!room.allowSpectators) for (const watcher of room.watchers) stopWatching(watcher);
        updateTable(room);
      }
      return;
    }
    if ((action === 6 || action === 7) && host && !room.rated && payload.length === 9 && room.match?.winner !== PLAYING) {
      const target = players.get(payload.readBigUInt64BE(1));
      if (!target || target === player) return;
      if (action === 6 && !memberRooms.has(target) && room.members.length < 2) {
        room.invites.add(target.playerId);
        send(player, 10, packets.build_host_invitation_added(target.playerId));
        send(target, 10, packets.build_room_invitation(room.id));
      } else if (action === 7) {
        if (memberRooms.get(target) === room) leaveTable(target, packets.build_kicked_room_reply());
        if (room.invites.delete(target.playerId)) send(player, 10, packets.build_host_invitation_removed(target.playerId, 0));
      }
      return;
    }
    if (payload.length !== 3) return;
    const target = rooms.get(payload.readUInt16BE(1));
    if (action === 8 && target && !target.rated && canJoin(target, player)) joinTable(player, target);
    if (action === 9 && target === room) leaveTable(player);
    if (action === 10) {
      if (payload.readUInt16BE(1) === 0) stopWatching(player);
      else watch(player, target);
    }
  }

  function handle(player, opcode, payload) {
    if (opcode === 7 && payload.length === 2 && payload[0] === 0) {
      send(player, 6, ratings.leaderboard(player, payload[1]));
      return true;
    }
    if (opcode === 9) { enterLobby(player); return true; }
    if (opcode === 10) { disconnect(player); send(player, 15, []); return true; }
    if (opcode === 12 || opcode === 13 || opcode === 15) {
      chat.handle(player, opcode, payload);
      return true;
    }
    if (![11, 57, 58, 59, 60, 61].includes(opcode)) return false;
    if (players.get(player.playerId) !== player) return true;
    if (opcode === 11) { handleLobbyAction(player, Buffer.from(payload)); return true; }
    const room = memberRooms.get(player);
    if (!room) return true;
    if (opcode === 57 && !room.rated && room.members[0] === player) startMatch(room);
    const match = room.match;
    if (!match) return true;
    const seat = match.seats.indexOf(player);
    if (match.winner === PLAYING) {
      if (opcode === 58) playMove(room, seat, Buffer.from(payload));
      if (opcode === rules.resignOpcode) finish(room, 1 - seat);
      if (opcode === rules.drawOpcode) {
        match.offers ^= 1 << seat;
        broadcastMatch(room, 63, Buffer.of(match.offers));
        if (match.offers === 3) finish(room, DRAW);
      }
    } else if (opcode === rules.rematchOpcode && room.members.length === 2) {
      match.rematchOffers ^= 1 << seat;
      broadcastMatch(room, 65, Buffer.of(match.rematchOffers));
      if (match.rematchOffers === 3) {
        // The client offers an unrated rematch after a ranked game.
        room.rated = false;
        startMatch(room);
      }
    }
    return true;
  }

  function computerStep(player) {
    const room = memberRooms.get(player);
    const match = room?.match;
    // Either seat can offer a rematch, regardless of whose turn ended the game.
    if (match?.rematchOffers && !(match.rematchOffers & (1 << match.seats.indexOf(player)))) {
      return handle(player, rules.rematchOpcode, []);
    }
    if (!match || match.seats[match.active] !== player || match.winner !== PLAYING) return;
    const move = context.chooseMove(match.board, match.active);
    if (!move) return false;
    playMove(room, match.active, Buffer.of(match.token, ...move));
    return true;
  }

  function startComputerMatch(members, options, rated, watcher) {
    const room = createRoom(options, 4, !!watcher, rated);
    for (const member of members) joinTable(member, room);
    startMatch(room);
    if (watcher) watch(watcher, room);
    return !watcher || watchedRooms.has(watcher);
  }
  function setComputerPlayer(human, opponent, present) {
    const room = memberRooms.get(human);
    if (!room || room.members[0] !== human || room.rated || room.match) return;
    if (present) joinTable(opponent, room);
    else if (memberRooms.get(opponent) === room) leaveTable(opponent);
  }
  return {handle, disconnect, computerStep, startComputerMatch, setComputerPlayer,
    matchComputer(host, bot) {
      const filters = ratedQueue.get(host);
      if (filters) matchRated(bot, filters);
    },
    computerOptions: player => memberRooms.get(player)?.options.slice(),
    clientLengths: {57: 0, 58: rules.moveLength + 1, 59: 0, 60: 0, 61: 0},
    serverLengths: {57: -2, 58: -2, 59: 0, 60: rules.clockLength, 61: rules.moveReplyLength,
      62: rules.resultLength ?? 1, 63: 1, 65: 1}};
}
