import packets from './packets.js';
import social from './lobby-social.js';
import presence from './lobby-presence.js';
import huffman from './huffman.js';

export function isResyncRequest(opcode, payload) {
  return opcode === 12 && payload[0] <= 1 && payload[1] === 8 &&
    huffman.decode(payload.subarray(2), 8).toLowerCase() === '::resync';
}

export function chatPacket(room, sender, body) {
  const channel = room ? 1 : 0;
  const packet = new packets.PacketBuilder().u8(sender ? channel : channel | 128)
    .u8(0).u64(sender?.playerId ?? 0n).u8(0).cstring(sender?.accountName ?? '');
  if (room) packet.u16(room.id).cstring((room.owner ?? room.members[0]).accountName);
  return packet.raw(body).finish();
}

// The native Deko Bloko server and catalog servers use different player
// objects. Adapt the transport here so both use the same contact protocol.
export function createLobbyChat({game, send, storage}, players, memberships, refreshRoom) {
  const world = game?.name || game?.internalName || 'FunOrb';
  const key = id => 'funorb.contacts.' + (game?.internalName ?? world) + '.' + id;
  const directory = new presence.LobbyPresence({
    world,
    load(id) {
      const saved = JSON.parse(storage?.getItem(key(id)) ?? 'null');
      return saved ?? (game?.internalName === 'arcanistsmulti' ? {visibility: 0} : null);
    },
    save(id, profile) { storage?.setItem(key(id), JSON.stringify(profile)); },
  });
  const sessions = new WeakMap();

  function enter(player) {
    const session = {
      player, playerId: player.playerId, display_name: player.accountName,
      send_social: body => send(player, 13, body),
      send_chat_payload: (opcode, body) => send(player, opcode, body),
      send_server_message: text => send(player, 9, new packets.PacketBuilder().cstring(text).finish()),
      isOpponent(peer) {
        const room = memberships.get(player);
        return !!room && room === memberships.get(peer.player);
      },
    };
    sessions.set(player, session);
    directory.enter(session);
  }

  function leave(player) {
    const session = sessions.get(player);
    if (session) directory.leave(session);
    sessions.delete(player);
  }

  function isFriend(owner, player) {
    return !!player && social.has(sessions.get(owner)?.contacts.friends ?? [], player.accountName);
  }

  function handle(player, opcode, payload) {
    const session = sessions.get(player);
    if (!session) return;
    if (opcode === 13) {
      if (directory.change(session, payload) && payload[0] <= 1) refreshRoom?.(player);
    } else if (payload[0] === 2) {
      directory.privateChat(session, opcode, payload);
    } else {
      const room = memberships.get(player);
      relayChat(send, players, room, player, opcode, payload, peer => {
        const target = sessions.get(peer);
        return target && presence.accepts(target, session, room ? 1 : 0);
      });
    }
  }

  return {enter, leave, isFriend, handle};
}

function relayChat(send, players, room, player, opcode, payload, accepts) {
  if (players.get(player.playerId) !== player || payload.length < 3) return;
  const [channel, count] = payload;
  if (channel !== 0 && !(channel === 1 && room)) return;
  const quick = opcode === 15;
  if (quick) {
    if (payload.length !== 3) return; // Channel and a two-byte phrase id.
  } else if (!count || count > 80 || huffman.decode(payload.subarray(2), count).length !== count) {
    return;
  }
  // Relay the original phrase or compressed text to everyone including its sender.
  const packet = chatPacket(room, player, payload.subarray(1));
  if (packet.length > 255) return;
  for (const peer of room?.members ?? players.values()) {
    if (accepts(peer)) send(peer, quick ? 12 : 11, packet);
  }
}
