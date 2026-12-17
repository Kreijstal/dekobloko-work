import packets from './packets.js';
import huffman from './huffman.js';
import {chatPacket, createLobbyChat, isResyncRequest} from './lobby-chat.mjs';
import MatchRecovery from './match-recovery.js';
import {readRatedFilters} from './rated-filters.mjs';
import {createLobbyRoster} from './lobby-roster.mjs';

const {PacketBuilder} = packets;
const OPEN = 4;

function parseSettings(packet, capacities, optionCounts, acceptsRoom) {
  if (packet.length !== 3 + optionCounts.length) return null;
  const capacity = packet[1];
  const privacy = packet[2] & 63;
  const spectators = packet[2] >>> 6;
  const options = packet.subarray(3);
  if (!capacities.includes(capacity) || privacy > OPEN || ![1, 2].includes(spectators) ||
      options.some((value, index) => value >= optionCounts[index]) ||
      (acceptsRoom && !acceptsRoom(capacity, options))) return null;
  return {capacity, privacy, spectators: spectators === 2, options};
}

export function createGameLobby(context, service, {
  gameName, capacities, optionCounts, startMatch, setupMessage = 'The current room settings cannot start a game.',
  unavailableMessage = 'The match could not be started.',
  clientMatchLengths, serverMatchLengths, ratings, acceptsRoom, acceptsRatedTable, ratedCriteria = [],
  ratedCriterionCount = ratedCriteria.length,
  keepMatchOnHostLeave = false, arcanistsRooms = false, startOpcode = 64,
}) {
  const {send, close} = context;
  const players = new Map();
  const rooms = new Map();
  const memberships = new Map();
  const roster = createLobbyRoster(send, players, memberships, playerRow);
  const chat = createLobbyChat(context, players, memberships, player => {
    const room = memberships.get(player);
    if (room?.owner === player && room.settings.privacy === 2) publishRoom(room);
  });
  const rosterViews = new Map();
  const watchedRooms = new Map();
  const recovery = new MatchRecovery();
  const ratedSetup = new Set();
  const ratedQueue = new Map();
  let roomId = 0;

  function lobby(player, payload) {
    send(player, 10, payload);
  }

  function playerRow(player, inRoom = false) {
    const {rating, games} = ratings?.get(player) ?? {rating: 0, games: 0};
    const details = {rating, rated_games: games, options: player.lobbyOptions};
    return inRoom ? packets.build_player_joined_room(player.playerId, player.accountName, details)
      : packets.build_lobby_player(player.playerId, player.accountName, rating, details);
  }

  function sendRating(player) {
    const {rating, games} = ratings.get(player);
    lobby(player, new PacketBuilder().u8(22).u16(rating).varint7(games).finish());
  }

  function canJoin(room, player) {
    return room.settings.privacy === OPEN || room.invites.has(player) ||
      (room.settings.privacy === 2 && chat.isFriend(room.owner, player));
  }

  function roomDetails(room, packet, includeNames, viewer) {
    const {capacity, privacy, spectators, options} = room.settings;
    const admission = room.battle ? 64 : 8 | (!room.rated && canJoin(room, viewer) ? 128 : 0);
    const flags = admission | (spectators ? 16 : 0) | (includeNames ? 2 : 0)
      | (room.rated ? 32 : 0) | (room.concludedAt === undefined ? 0 : 4);
    const rating = (room.rated || arcanistsRooms) && ratings && room.members.length ? Math.round(room.members.reduce((sum, player) => sum + ratings.get(player).rating, 0) / room.members.length) : 0;
    const elapsed = Math.min(0x7fffffff, Math.floor(performance.now() - room.createdAt));
    packet.u8(capacity).u8(privacy).u8(flags).raw(options).u16(rating).u32(elapsed);
    if (room.concludedAt !== undefined) packet.u32(Math.min(0x7fffffff, Math.floor(room.concludedAt - room.createdAt)));
    packet.u64(room.owner.playerId);
    for (const player of includeNames ? room.members : [room.owner]) packet.cstring(player.accountName);
    return packet.finish();
  }

  function sendRoomRow(player, room) {
    const header = () => new PacketBuilder().u8(8).u16(room.id).u8(room.members.length);
    const details = roomDetails(room, header(), rosterViews.get(player) === room, player);
    lobby(player, details.length <= 255 ? details : roomDetails(room, header(), false, player));
  }

  function publishRoom(room) {
    for (const player of players.values()) sendRoomRow(player, room);
    const details = roomDetails(room, new PacketBuilder().u8(20), false);
    for (const player of room.members) lobby(player, details);
  }

  function clearAdmission(room, player) {
    const invited = room.invites.delete(player);
    const requested = room.requests.delete(player);
    if (invited || requested) lobby(player, new PacketBuilder().u8(13).u16(room.id).u8(0).finish());
    if (invited) lobby(room.owner, packets.build_host_invitation_removed(player.playerId, 0));
    if (requested) lobby(room.owner, new PacketBuilder().u8(17).u64(player.playerId).u8(0).finish());
  }

  function enterRoom(player, room) {
    stopWatching(player);
    ratedSetup.delete(player);
    ratedQueue.delete(player);
    if (arcanistsRooms) roster.hide(player, 1);
    for (const pending of rooms.values()) clearAdmission(pending, player);
    const members = room.members.slice();
    room.members.push(player);
    memberships.set(player, room);
    if (!arcanistsRooms) roster.hide(player);
    lobby(player, roomDetails(room, new PacketBuilder().u8(4).u16(room.id), false));
    const row = playerRow(player, true);
    for (const peer of members) {
      lobby(player, playerRow(peer, true));
      lobby(peer, row);
    }
    lobby(player, row);
    publishRoom(room);
  }

  function restoreRoom(player) {
    const room = memberships.get(player);
    if (!room) return;
    lobby(player, roomDetails(room, new PacketBuilder().u8(4).u16(room.id), false));
    for (const member of room.members) lobby(player, playerRow(member, true));
  }

  function leaveRoom(player, reply = packets.build_leave_room_reply()) {
    const room = memberships.get(player);
    if (!room) return;
    const removeRoom = room.members.length === 1 ||
      (room.owner === player && !room.rated && !arcanistsRooms && !(keepMatchOnHostLeave && room.battle));
    // Let rated matches record the departure before closing the local room.
    // There is no other browser to take ownership after the human leaves.
    const localExit = player === context.computerHost;
    if (removeRoom || room.battle?.leave(player) || localExit) clearMatch(room);
    memberships.delete(player);
    lobby(player, reply);
    roster.available(player);
    if (removeRoom || localExit) {
      rooms.delete(room.id);
      for (const peer of room.members) {
        if (peer === player) continue;
        memberships.delete(peer);
        lobby(peer, packets.build_leave_room_reply());
        roster.available(peer);
      }
      for (const peer of players.values()) {
        if (rosterViews.get(peer) === room) rosterViews.delete(peer);
        lobby(peer, packets.build_remove_room(room.id));
      }
      return;
    }
    room.members.splice(room.members.indexOf(player), 1);
    if (room.owner === player) {
      // Invitations and pending approvals belonged to the departing host.
      for (const other of new Set([...room.invites, ...room.requests])) clearAdmission(room, other);
      room.owner = room.members[0];
    }
    const reason = arcanistsRooms && !players.has(player.playerId) ? 4 : 0;
    for (const peer of room.members) lobby(peer, packets.build_player_left_room(player.playerId, reason));
    publishRoom(room);
  }

  function holdSeat(player) {
    const room = memberships.get(player) ?? watchedRooms.get(player);
    const battle = room?.battle;
    if (!battle?.canResume?.(player)) return false;
    const watching = watchedRooms.has(player);
    return recovery.hold(player, replacement => {
      if (room.battle !== battle || !battle.canResume(player, watching)) {
        leaveRoom(player);
        return false;
      }
      if (watching) {
        if (!battle.watch(replacement, true)) return false;
        watchedRooms.set(replacement, room);
        return true;
      }
      const index = room.members.indexOf(player);
      if (index < 0) return false;
      memberships.delete(player);
      memberships.set(replacement, room);
      room.members[index] = replacement;
      if (room.owner === player) room.owner = replacement;
      restoreRoom(replacement);
      battle.resume(player, replacement);
      return true;
    }, () => leaveRoom(player));
  }

  function disconnect(player, unexpected = true) {
    if (players.get(player.playerId) !== player) return;
    roster.disconnect(player);
    chat.leave(player);
    ratedSetup.delete(player);
    ratedQueue.delete(player);
    rosterViews.delete(player);
    const held = unexpected && holdSeat(player);
    stopWatching(player);
    if (!held) leaveRoom(player);
    for (const room of rooms.values()) clearAdmission(room, player);
  }

  function enterLobby(player) {
    const previous = players.get(player.playerId);
    if (previous === player) return;
    if (previous) close(previous);
    send(player, 14, []);
    if (arcanistsRooms && ratings) sendRating(player);
    lobby(player, packets.build_local_player_id(player.playerId));
    if (!arcanistsRooms && ratings) sendRating(player);
    const resuming = recovery.has(player);
    roster.connect(player, resuming);
    chat.enter(player);
    for (const room of rooms.values()) sendRoomRow(player, room);
    if (resuming) {
      recovery.resume(player);
      roster.available(player);
    }
  }

  function createRoom(owner, settings, rated = false) {
    if (rooms.size >= 65535) return null;
    do { roomId = (roomId % 65535) + 1; } while (rooms.has(roomId));
    const room = {id: roomId, owner, settings, rated, members: [], invites: new Set(), requests: new Set(),
      createdAt: performance.now()};
    rooms.set(room.id, room);
    return room;
  }

  function configureRoom(player, room, packet) {
    const settings = parseSettings(packet, capacities, optionCounts, acceptsRoom);
    if (packet[0] === 5 && room?.owner === player && !room.rated) {
      if (!room.battle && settings?.capacity >= room.members.length) {
        room.settings = settings;
        if (!settings.spectators) clearWatchers(room);
      }
      publishRoom(room);
    } else if (packet[0] === 4 && !room && settings) {
      const created = createRoom(player, settings);
      if (created) enterRoom(player, created);
    }
  }

  function matchRated(player, filters, preferred) {
    // Match-by is a single choice. Zero accepts any criterion. Preserve FIFO for ties.
    const queue = [...ratedQueue].filter(([peer, prefs]) => peer !== player &&
      (!filters.criterion || !prefs.criterion || filters.criterion === prefs.criterion));
    if (!queue.length) return;
    const score = ratedCriteria[filters.criterion - 1];
    if (score && queue.length > 1) {
      const target = score(player);
      const distance = new Map(queue.map(([peer]) => [peer, Math.abs(score(peer) - target)]));
      queue.sort(([a], [b]) => distance.get(a) - distance.get(b));
    }
    let best;
    function consider(capacityIndex, spectatorBit, options) {
      const capacity = capacities[capacityIndex];
      if (acceptsRatedTable && !acceptsRatedTable(capacity, options)) return;
      const capacityBit = 1 << capacityIndex;
      const accepts = preferences => preferences.capacity & capacityBit && preferences.spectators & spectatorBit
        && options.every((option, index) => preferences.options[index] & (1 << option));
      if (!accepts(filters)) return;
      const members = [];
      let first;
      for (const [index, [peer, preferences]] of queue.entries()) {
        if (!accepts(preferences)) continue;
        first ??= index;
        members.push(peer);
        if (members.length === capacity - 1) break;
      }
      if (members.length !== capacity - 1 || (best && best.first <= first)) return;
      best = {first, members: [...members, player], settings: {capacity, privacy: 0,
        spectators: spectatorBit === 2, options}};
    }

    function chooseOptions(index, choices) {
      if (best?.first === 0) return;
      if (index === optionCounts.length) {
        for (const capacityIndex of capacities.keys()) {
          for (const spectatorBit of [2, 1]) consider(capacityIndex, spectatorBit, choices);
        }
        return;
      }
      const first = preferred?.[index];
      if (first != null && filters.options[index] & (1 << first)) chooseOptions(index + 1, [...choices, first]);
      for (let option = 0; option < optionCounts[index]; option++) {
        if (option === first) continue;
        if (filters.options[index] & (1 << option)) chooseOptions(index + 1, [...choices, option]);
      }
    }

    chooseOptions(0, []);
    if (!best) return;
    const room = createRoom(best.members[0], best.settings, true);
    if (!room) return;
    for (const member of best.members) enterRoom(member, room);
    startBattle(room.owner, room);
  }

  function handleRatedAction(player, packet) {
    if (!ratings || memberships.has(player)) return;
    const action = packet[0];
    if (action === 0 && packet.length === 1) {
      stopWatching(player);
      ratedSetup.add(player);
      ratedQueue.delete(player);
      lobby(player, Buffer.of(2));
    } else if (ratedSetup.has(player)) {
      if ((action === 1 || action === 3) && packet.length === 1) {
        ratedQueue.delete(player);
        if (action === 1) ratedSetup.delete(player);
        lobby(player, Buffer.of(action === 1 ? 0 : 2));
      } else if (action === 2) {
        const filters = readRatedFilters(packet, capacities.length, optionCounts, ratedCriterionCount);
        if (!filters) return;
        ratedQueue.set(player, filters);
        lobby(player, Buffer.concat([Buffer.of(3), packet.subarray(1)]));
        matchRated(player, filters);
      }
    }
  }

  function handleRoomCommand(player, payload) {
    const packet = Buffer.from(payload);
    const action = packet[0];
    const room = memberships.get(player);
    if (action < 4) {
      handleRatedAction(player, packet);
      return;
    }
    if (action === 4 || action === 5) {
      configureRoom(player, room, packet);
      return;
    }
    if ((action === 6 || action === 7) && packet.length === 9 && room?.owner === player && !room.battle && !room.rated) {
      const target = players.get(packet.readBigUInt64BE(1));
      if (!target || target === player) return;
      if (action === 7) {
        if (memberships.get(target) === room) leaveRoom(target, packets.build_kicked_room_reply());
        else clearAdmission(room, target);
      } else if (!memberships.has(target) && room.members.length < room.settings.capacity) {
        if (room.requests.has(target)) {
          enterRoom(target, room);
        } else if (!room.invites.has(target)) {
          room.invites.add(target);
          lobby(player, packets.build_host_invitation_added(target.playerId));
          lobby(target, packets.build_room_invitation(room.id));
        }
      }
      return;
    }
    if (packet.length !== 3) return;
    const target = rooms.get(packet.readUInt16BE(1));
    if (action === 8 && target && !target.rated && !target.battle && !room && target.members.length < target.settings.capacity) {
      if (canJoin(target, player)) {
        enterRoom(player, target);
      } else if (!target.requests.has(player)) {
        target.requests.add(player);
        lobby(player, new PacketBuilder().u8(12).u16(target.id).finish());
        lobby(target.owner, new PacketBuilder().u8(16).u64(player.playerId).finish());
      }
    } else if (action === 9 && target) {
      if (target === room) leaveRoom(player);
      else clearAdmission(target, player);
    } else if (action === 10 && !room) {
      if (watchedRooms.get(player) === target) return;
      if (ratedSetup.has(player)) return;
      stopWatching(player);
      if (target?.settings.spectators && target.battle?.watch?.(player)) watchedRooms.set(player, target);
    } else if (action === 11) {
      if (target) {
        rosterViews.set(player, target);
        sendRoomRow(player, target);
      } else {
        rosterViews.delete(player);
      }
    }
  }

  function stopWatching(player) {
    const room = watchedRooms.get(player);
    if (!room) return;
    watchedRooms.delete(player);
    room.battle?.unwatch(player);
  }

  function clearWatchers(room) {
    for (const [player, watched] of watchedRooms) if (watched === room) watchedRooms.delete(player);
  }

  function clearMatch(room, keepWatchers = false) {
    room.battle?.close();
    room.battle = null;
    room.concludedAt = undefined;
    if (!keepWatchers) clearWatchers(room);
  }

  function recordRatedResult(room, participants, places, drawn) {
    room.concludedAt = performance.now();
    let changes;
    try {
      if (participants.length) changes = ratings.recordPlacements(participants, places, drawn);
    } catch (error) {
      console.error('Unable to persist game ratings:', error.message);
    }
    for (const player of participants) {
      if (players.get(player.playerId) !== player) continue;
      sendRating(player);
      roster.available(player);
      if (memberships.get(player) === room) {
        for (const peer of room.members) lobby(peer, playerRow(player, true));
      }
    }
    publishRoom(room);
    return changes;
  }

  function roomNotice(player, room, message) {
    const compressed = Buffer.concat([Buffer.of(message.length), huffman.encode(Buffer.from(message, 'ascii'))]);
    send(player, 11, chatPacket(room, null, compressed));
  }

  // The recorded Arcanists rematch removes the concluded room, seats the
  // host and invited guests in a new room, then dismisses the results (59).
  function reopenArcanistsRoom(room) {
    const battle = room.battle;
    const members = room.members.slice();
    rooms.delete(room.id);
    clearWatchers(room);
    for (const peer of players.values()) {
      if (rosterViews.get(peer) === room) rosterViews.delete(peer);
      lobby(peer, packets.build_remove_room(room.id));
    }
    for (const member of members) memberships.delete(member);
    const next = createRoom(room.owner, {...room.settings, privacy: room.rated ? OPEN : room.settings.privacy});
    next.rematchNumber = (room.rematchNumber ?? 0) + 1;
    enterRoom(room.owner, next);
    for (const guest of members) {
      if (guest === room.owner) continue;
      next.invites.add(guest);
      lobby(room.owner, packets.build_host_invitation_added(guest.playerId));
      lobby(guest, packets.build_room_invitation(next.id));
      enterRoom(guest, next);
    }
    battle.close();
    context.onRematch?.();
  }

  function startBattle(player, room) {
    if (room?.owner !== player || room.battle) return;
    let message;
    if (room.members.length < 2) {
      message = 'At least two players are needed to start a battle.';
    } else {
      try {
        room.battle = startMatch?.({members: room.members.slice(), capacity: room.settings.capacity,
          options: room.settings.options, spectators: room.settings.spectators, send, rated: room.rated,
          rematchNumber: room.rematchNumber ?? 0,
          rateResult: room.rated ? (players, places, drawn) => recordRatedResult(room, players, places, drawn) : undefined,
          abortMatch(reason = unavailableMessage) {
            clearMatch(room);
            room.rated = false;
            publishRoom(room);
            for (const member of room.members) roomNotice(member, room, reason);
          },
          finishMatch() {
            room.concludedAt = performance.now();
            publishRoom(room);
          },
          startUnratedRematch() {
            if (arcanistsRooms) return reopenArcanistsRoom(room);
            // The clients keep their room while the results screen is open.
            // Close the battle only. The host can edit options and start again.
            clearMatch(room, true);
            room.rematchNumber = (room.rematchNumber ?? 0) + 1;
            room.rated = false;
            room.createdAt = performance.now();
            context.onRematch?.();
            publishRoom(room);
          }});
        if (room.battle) {
          for (const other of new Set([...room.requests, ...room.invites])) clearAdmission(room, other);
          publishRoom(room);
          room.battle.start();
          // A watcher following this room can still leave during setup.
          for (const [watcher, watched] of watchedRooms) {
            if (watched === room && !room.battle?.watch?.(watcher)) watchedRooms.delete(watcher);
          }
          return;
        }
        message = setupMessage;
      } catch (error) {
        clearMatch(room);
        if (error.code !== 'ENOENT') console.error(`${gameName} match setup`, error.message);
        publishRoom(room);
        message = unavailableMessage;
      }
    }
    roomNotice(player, room, message);
  }

  function handle(player, opcode, payload) {
    if (opcode === startOpcode) {
      if (!memberships.get(player)?.rated) startBattle(player, memberships.get(player));
      return true;
    }
    switch (opcode) {
      case 7:
        if (!capacities.length) {
          send(player, 6, [payload[0], 0]);
          return true;
        }
        if (ratings && payload.length === 2 && payload[0] === 0) {
          send(player, 6, ratings.leaderboard(player, payload[1]));
          return true;
        }
        return service?.handle(player, opcode, payload) ?? false;
      case 9:
        enterLobby(player);
        return true;
      case 10:
        disconnect(player, false);
        send(player, 15, []);
        return true;
      case 11:
        if (players.get(player.playerId) !== player) return true;
        if (!capacities.length && (payload[0] === 0 || payload[0] === 4)) {
          disconnect(player);
          send(player, 15, []);
          send(player, 9, new PacketBuilder().cstring('Matches are unavailable for this game.').finish());
        } else if (capacities.length) {
          handleRoomCommand(player, payload);
        }
        return true;
      case 12:
      case 13:
      case 15:
        if (isResyncRequest(opcode, payload)) {
          const room = memberships.get(player) ?? watchedRooms.get(player);
          if (room?.battle?.resync) {
            room.battle.resync(player);
            return true;
          }
        }
        chat.handle(player, opcode, payload);
        return true;
      default:
        if (Object.hasOwn(clientMatchLengths, opcode)) {
          const room = memberships.get(player);
          if (room?.battle?.command(player, opcode, payload) && room.battle) {
            clearMatch(room);
            publishRoom(room);
          } else if (!room) {
            watchedRooms.get(player)?.battle?.spectatorCommand?.(player, opcode, payload);
          }
          return true;
        }
        return service?.handle(player, opcode, payload) ?? false;
    }
  }

  function computerStep(player) {
    memberships.get(player)?.battle?.computerStep?.(player);
  }
  function startComputerMatch(members, options, rated, watcher) {
    const capacity = capacities.find(size => size >= members.length);
    const settings = parseSettings(Buffer.of(4, capacity, watcher ? 132 : 68, ...options), capacities, optionCounts, acceptsRoom);
    if (!settings) return false;
    const room = createRoom(members[0], settings, rated);
    for (const member of members) enterRoom(member, room);
    startBattle(room.owner, room);
    if (!room.battle) return false;
    if (watcher) handleRoomCommand(watcher, Buffer.of(10, room.id >> 8, room.id));
    return !watcher || watchedRooms.has(watcher);
  }
  function setComputerPlayer(human, opponent, present) {
    const room = memberships.get(human);
    if (!room || room.owner !== human || room.rated || room.battle) return;
    if (present && !memberships.has(opponent)) {
      if (room.members.length >= room.settings.capacity) {
        const capacity = capacities.find(size => size > room.settings.capacity);
        if (!capacity) return;
        room.settings.capacity = capacity;
        // Grow the default map/table before publishing the larger roster.
        context.resizeComputerRoom?.(room.settings, room.members.length + 1);
        publishRoom(room);
      }
      enterRoom(opponent, room);
    } else if (!present && memberships.get(opponent) === room) {
      leaveRoom(opponent);
    }
  }
  return {handle, disconnect, computerStep, startComputerMatch, setComputerPlayer, restoreRoom,
    matchComputer(host, bot, preferred) {
      const filters = ratedQueue.get(host);
      if (!filters || !(filters.capacity & 1)) return;
      // Local ratings are head-to-head. Match the queued host first and
      // leave all other computers in the lobby.
      matchRated(bot, {...filters, capacity: 1}, preferred);
    },
    onLogin(player, opcode) {
      if (opcode === 18 && recovery.has(player)) enterLobby(player);
    },
    computerOptions: player => memberships.get(player)?.settings.options.slice(),
    clientLengths: {...service?.clientLengths, ...clientMatchLengths},
    serverLengths: {...service?.serverLengths, ...serverMatchLengths}};
}
