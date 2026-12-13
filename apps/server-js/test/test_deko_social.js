'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {Lobby} = require('../src/lobby.js');
const huffman = require('../src/huffman.js');

function setup(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'deko-social-'));
  t.after(() => fs.rmSync(directory, {force: true, recursive: true}));
  const restart = () => new Lobby(directory, {announceLobby: false});
  const lobby = restart();
  const alice = enter(lobby, 'Alice', 1n);
  const bob = enter(lobby, 'Bob', 2n);
  const eve = enter(lobby, 'Eve', 3n);
  return {lobby, alice, bob, eve, restart};
}

function enter(lobby, display_name, playerId) {
  const player = {
    display_name, playerId, social: [], events: [], chats: [], messages: [],
    rows: [], send_game_over() {},
    send_lobby_bootstrap() { this._lobby_bootstrapped = true; },
    send_lobby_roster(rows) { this.rows.push(...rows); },
    send_social(body) { this.social.push(body); },
    send_lobby_event(body) { this.events.push(body); },
    send_chat_payload(opcode, body) { this.chats.push([opcode, body]); },
    send_server_message(message) { this.messages.push(message); },
  };
  lobby.join(player);
  lobby.send_bootstrap(player);
  return player;
}

const contact = (action, name) => Buffer.of(action, ...Buffer.from(name), 0);
const setting = bits => Buffer.of(4, bits);
const dm = (name, body) => Buffer.concat([contact(2, name), body]);
const text = Buffer.of(4, 0xe7, 0xbc);
const quick = Buffer.of(0x80, 1);
const options = (capacity, flags) => Buffer.of(capacity, flags, 0, 0, 2, 1, 1);

test('waiting rooms only advertise available players, including after a kick and a host disconnect', t => {
  const {lobby, alice, bob, eve} = setup(t);
  const game = lobby.create_game(alice, Lobby.parse_game_specific_options(options(2, 132)));
  lobby.join_game(bob, game.game_id);
  const removed = () => eve.events.filter(p => p[0] === 6).map(p => p.readBigUInt64BE(1));
  assert.deepEqual(removed(), [1n, 2n]);
  assert.deepEqual(enter(lobby, 'Dan', 4n).rows.map(r => r[0]), [3n, 4n]);
  eve.rows.length = 0;
  lobby.kick_player(alice, bob.playerId);
  assert.deepEqual(eve.rows.map(r => r[0]), [2n]);
  lobby.join_game(bob, game.game_id);
  lobby.leave(alice);
  assert.deepEqual(removed(), [1n, 2n, 2n]);
  assert.deepEqual(eve.rows.map(r => r[0]), [2n, 2n]);
});

test('social lists load, change presence, and persist independently by account ID', t => {
  const {lobby, alice, bob, restart} = setup(t);
  assert.deepEqual(alice.social.map(p => p[0]), [4, 2]);
  lobby.change_contacts(alice, contact(0, 'bob'));
  const offline = Buffer.from('\x01\0Bob\0\0');
  const online = Buffer.from('\x01Deko Bloko\0Bob\0\0');
  assert.deepEqual(alice.social.at(-1), offline);
  lobby.change_contacts(bob, setting(0));
  assert.deepEqual(alice.social.at(-1), online);
  lobby.change_contacts(alice, contact(0, 'BOB'));
  lobby.change_contacts(alice, contact(2, 'Bob'));
  lobby.change_contacts(alice, contact(0, 'Alice'));
  lobby.change_contacts(alice, contact(2, 'Eve'));
  lobby.change_contacts(alice, setting(1));
  lobby.leave(bob);
  assert.deepEqual(alice.social.at(-1), offline);
  const next = restart();
  const restored = enter(next, 'Alice', 1n);
  assert.deepEqual(restored.social, [Buffer.from('\x04Deko Bloko\0\x01'), offline,
    Buffer.from('\0\0Eve\0\0'), Buffer.of(2)]);
  const peer = enter(next, 'Bob', 2n);
  assert.equal(peer.contacts.visibility, 0);
  assert.deepEqual(restored.social.at(-1), online);
  next.change_contacts(restored, contact(1, 'Bob'));
  next.change_contacts(restored, contact(3, 'Eve'));
  assert.deepEqual(enter(restart(), 'Alice', 1n).social.map(p => p[0]), [4, 2]);
});

test('direct text and Quick Chat use distinct From IDs, zero To IDs and no bystander', t => {
  const {lobby, alice, bob, eve} = setup(t);
  lobby.change_contacts(bob, setting(0));
  const send = (op, body) => lobby.presence.privateChat(alice, op, dm('Bob', body));
  send(12, text);
  send(15, quick);
  assert.deepEqual(eve.chats, []);
  for (const [i, body] of [text, quick].entries()) {
    const [op, incoming] = bob.chats[i];
    const [echoOp, echo] = alice.chats[i];
    assert.equal(op, i + 11);
    assert.equal(echoOp, op);
    assert.deepEqual([...incoming.subarray(0, 2)], [2, 0]);
    assert.equal(incoming.readBigUInt64BE(2), alice.playerId);
    assert.equal(echo.readBigUInt64BE(2), bob.playerId);
    assert.equal(incoming.readUIntBE(10, 5), i + 1);
    assert.equal(echo.readUIntBE(10, 5), 0);
    assert.deepEqual(incoming.subarray(15), Buffer.concat([contact(0, 'Alice'), body]));
    assert.deepEqual(echo.subarray(15), Buffer.concat([contact(0, 'Bob'), body]));
  }
  assert.equal(huffman.decode(bob.chats[0][1].subarray(23), 4), 'test');
  send(12, Buffer.of(80, 1));
  send(15, Buffer.of(1));
  lobby.leave(bob);
  send(12, text);
  assert.equal(bob.chats.length, 2);
  assert.equal(alice.chats.length, 2);
  assert.match(alice.messages.at(-1), /unavailable/);
});

test('privacy and ignore filters apply to direct, public and game messages', t => {
  const {lobby, alice, bob, eve} = setup(t);
  const send = () => lobby.presence.privateChat(alice, 12, dm('Bob', text));
  send();
  lobby.change_contacts(bob, setting(1));
  send();
  assert.equal(bob.chats.length, 0);
  lobby.change_contacts(bob, contact(0, 'Alice'));
  send();
  assert.equal(bob.chats.length, 1);
  lobby.change_contacts(bob, contact(1, 'Alice'));
  lobby.change_contacts(bob, contact(2, 'Alice'));
  lobby.change_contacts(bob, setting(0));
  send();
  lobby.relay_chat_payload(alice, 4, text.subarray(1), 0);
  lobby.relay_quickchat(alice, 0x8001, 0);
  assert.equal(bob.chats.length, 1);
  assert.equal(eve.chats.length, 2);
  for (const [, packet] of eve.chats) assert.equal(packet.readBigUInt64BE(2), alice.playerId);
  lobby.change_contacts(bob, contact(3, 'Alice'));
  lobby.change_contacts(bob, setting(1));
  const game = lobby.create_game(alice);
  lobby.join_game(bob, game.game_id);
  send();
  assert.equal(bob.chats.length, 2);
  lobby.change_contacts(bob, setting(8));
  lobby.relay_quickchat(alice, 0x8001, 1);
  assert.equal(bob.chats.length, 2);
  eve.current_game = game;
  game.spectators.push(eve);
  lobby.change_contacts(bob, setting(1));
  lobby.presence.privateChat(eve, 15, dm('Bob', quick));
  assert.equal(bob.chats.length, 2);
});

test('invite-only rooms enforce capacity and spectator settings before leaving another room', t => {
  const {lobby, alice, bob, eve} = setup(t);
  const game = lobby.create_game(alice, Lobby.parse_game_specific_options(options(8, 128)));
  const other = lobby.create_game(eve);
  assert.equal(lobby.join_game(eve, game.game_id), null);
  assert.equal(eve.current_game, other);
  assert.equal(lobby.apply_room_options(alice, options(2, 64)), true);
  assert.deepEqual([...alice.events.at(-2).subarray(0, 4)], [20, 2, 0, 8]);
  assert.equal(lobby.invite_player(alice, bob.playerId), true);
  assert.equal(bob.events.at(-1)[6] & 128, 128);
  assert.equal(lobby.join_game(bob, game.game_id), game);
  assert.equal(lobby.join_game(eve, game.game_id), null);
  assert.match(eve.messages.at(-1), /full/);
  assert.equal(lobby.invite_player(alice, eve.playerId), false);
  assert.equal(lobby.apply_room_options(alice, options(2, 68)), true);
  assert.equal(lobby.join_game(eve, game.game_id), null);
  assert.equal(eve.current_game, other);
  game.state = 'playing';
  lobby.spectate_game(eve, game.game_id);
  assert.match(eve.messages.at(-1), /does not allow spectators/);
  assert.equal(eve.current_game, other);
  assert.deepEqual(game.spectators, []);
});

test('friend admission and requested roster rows update on contact and membership changes', t => {
  const {lobby, alice, bob, eve} = setup(t);
  const game = lobby.create_game(alice, Lobby.parse_game_specific_options(options(4, 130)));
  assert.equal(lobby.join_game(bob, game.game_id), null);
  lobby.change_contacts(alice, contact(0, 'Bob'));
  assert.equal(bob.events.at(-1)[6] & 128, 128);
  assert.equal(eve.events.at(-1)[6] & 128, 0);
  lobby.show_players(eve, game.game_id);
  assert.equal(eve.events.at(-1)[6] & 2, 2);
  lobby.join_game(bob, game.game_id);
  assert.equal(eve.events.at(-1).subarray(26).toString(), 'Alice\0Bob\0');
  assert.equal(alice.events.at(-1)[6] & 2, 0);
  lobby.show_players(eve, 0);
  assert.equal(eve.events.at(-1)[6] & 2, 0);
  assert.equal(eve.events.at(-1).subarray(26).toString(), 'Alice\0');
  assert.equal(lobby.apply_room_options(alice, options(4, 132)), true);
  lobby.join_game(eve, game.game_id);
  assert.equal(lobby.apply_room_options(alice, options(2, 132)), false);
  assert.equal(lobby.apply_room_options(alice, options(4, 4)), false);
  assert.equal(game.options.max_players, 4);
});
