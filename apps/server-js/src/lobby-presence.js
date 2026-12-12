'use strict';

const {PacketBuilder} = require('./packets.js');
const huffman = require('./huffman.js');
const {profile, initialize, update, key, has, friend, readName} = require('./lobby-social.js');

function accepts(receiver, sender, channel) {
  if (receiver === sender || !receiver.contacts) return true;
  if (has(receiver.contacts.ignored, sender.display_name)) return false;
  const setting = (receiver.contacts.visibility >> (4 - 2 * channel)) & 3;
  if (setting === 0) return true;
  if (setting !== 1) return false;
  return has(receiver.contacts.friends, sender.display_name) ||
    (receiver.isOpponent ? receiver.isOpponent(sender) :
      Boolean(receiver.current_game && receiver.current_game === sender.current_game &&
        receiver.current_game.players.includes(receiver) && receiver.current_game.players.includes(sender)));
}

class LobbyPresence {
  constructor({world, load, save}) {
    this.world = world;
    this.load = load;
    this.save = save;
    this.active = new Map();
    this.messageId = 0;
  }

  locationFor(player, name) {
    const other = this.active.get(key(name));
    return other && accepts(other, player, 2) ? this.world : '';
  }

  notify(player) {
    for (const peer of this.active.values()) {
      if (peer === player || !has(peer.contacts.friends, player.display_name)) continue;
      peer.send_social(friend(player.display_name, this.locationFor(peer, player.display_name)));
    }
  }

  enter(player) {
    const name = key(player.display_name);
    player.contacts = profile(this.load(player.playerId));
    this.active.set(name, player);
    initialize(player.contacts, packet => player.send_social(packet), this.world, target => this.locationFor(player, target));
    this.notify(player);
  }

  leave(player) {
    const name = key(player.display_name);
    if (this.active.get(name) !== player) return;
    this.active.delete(name);
    this.notify(player);
  }

  change(player, payload) {
    if (this.active.get(key(player.display_name)) !== player) return;
    if (!update(player.contacts, player.display_name, payload, packet => player.send_social(packet),
        name => this.locationFor(player, name))) return;
    this.save(player.playerId, player.contacts);
    this.notify(player);
    return true;
  }

  privateChat(sender, opcode, payload) {
    if (this.active.get(key(sender.display_name)) !== sender || payload[0] !== 2) return;
    const end = payload.indexOf(0, 1);
    if (end < 2) return;
    const name = readName(payload.subarray(1, end));
    if (!name) return;
    const body = payload.subarray(end + 1);
    const quick = opcode === 15;
    if (quick) {
      if (body.length !== 2) return;
    } else if (body.length < 2 || !body[0] || body[0] > 80 ||
        huffman.decode(body.subarray(1), body[0]).length !== body[0]) return;
    const recipient = this.active.get(key(name));
    if (!recipient || recipient === sender || !accepts(recipient, sender, 2) ||
        has(sender.contacts.ignored, recipient.display_name)) {
      sender.send_server_message('That player is unavailable for private chat.');
      return;
    }
    // A zero message number renders "To". Nonzero numbers render "From"
    // and must be unique for the receiver's duplicate filter.
    const make = (other, number) => new PacketBuilder().u8(2).u8(0).u64(other.playerId)
      .u16(Math.floor(number / 0x1000000)).u24(number & 0xffffff).u8(0)
      .cstring(other.display_name).raw(body).finish();
    this.messageId = this.messageId % 0xffffffffff + 1;
    const incoming = make(sender, this.messageId);
    const echo = make(recipient, 0);
    if (incoming.length > 255 || echo.length > 255) return;
    recipient.send_chat_payload(quick ? 12 : 11, incoming);
    sender.send_chat_payload(quick ? 12 : 11, echo);
  }
}

module.exports = {LobbyPresence, accepts};
