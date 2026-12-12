import packets from './packets.js';
import huffman from './huffman.js';

export function chatPacket(room, sender, body) {
  const channel = room ? 1 : 0;
  const packet = new packets.PacketBuilder().u8(sender ? channel : channel | 128)
    .u8(0).u64(sender?.playerId ?? 0n).u8(0).cstring(sender?.accountName ?? '');
  if (room) packet.u16(room.id).cstring((room.owner ?? room.members[0]).accountName);
  return packet.raw(body).finish();
}

export function relayChat(send, players, room, player, opcode, payload) {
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
  for (const peer of room?.members ?? players.values()) send(peer, quick ? 12 : 11, packet);
}
