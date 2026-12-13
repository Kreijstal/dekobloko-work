import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createGameLobby} from '../src/game-lobby.mjs';
import {HostedGame, Lobby} from '../src/lobby.js';
import MatchRecovery from '../src/match-recovery.js';
import packets from '../src/packets.js';

function player(id) {
  const name = 'Player ' + id;
  const frames = [];
  return {
    playerId: BigInt(id), accountName: name, display_name: name, frames,
    send_lobby_event() {}, send_server_message() {}, send_chat_payload() {},
    send_match_start(game, seat) { frames.push([seat < 0 ? 59 : 58, seat]); },
    send_full_state(slot, data) { frames.push([61, slot, data]); },
    send_cooked_shape(slot, shape) { frames.push([67, slot, shape.shape_id]); },
    send_cooked_release(slot, count) { frames.push([66, slot, count]); },
    send_elimination_order(slot) { frames.push([76, slot]); },
    send_player_removed(slot) { frames.push([62, slot]); },
    send_match_result(winner) { frames.push([70, winner]); },
    send_game_over() { frames.push([60]); },
    send_action_stream(slot) { frames.push([63, slot]); },
    send_piece_event(slot) { frames.push([64, slot]); },
  };
}

test('only the disconnected account can resume, once, within 30 seconds', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const window = new MatchRecovery();
  const owner = player(7);
  const events = [];
  const hold = () => window.hold(owner, next => { events.push(next); return true; }, () => events.push('expired'));
  assert.ok(hold());
  assert.equal(hold(), false);
  assert.equal(window.resume({...owner, playerId: 8n}), false);
  assert.equal(window.resume({...owner, accountName: 'Another player'}), false);
  t.mock.timers.tick(29999);
  const next = player(7);
  assert.ok(window.resume(next));
  assert.equal(window.resume(next), false);
  t.mock.timers.tick(1);
  assert.deepEqual(events, [next]);
  assert.ok(hold());
  t.mock.timers.tick(30000);
  assert.equal(window.resume(next), false);
  assert.deepEqual(events, [next, 'expired']);
});

test('a resumable room reserves the host across a dropped socket, but not a menu exit', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const host = player(1), guest = player(2);
  const exits = [];
  const table = createGameLobby({game: {internalName: 'arcanistsmulti'}, send() {}}, null, {
    gameName: 'Arcanists', capacities: [2], optionCounts: [7, 10, 2],
    clientMatchLengths: {}, serverMatchLengths: {}, keepMatchOnHostLeave: true,
    startMatch: () => ({start() {}, canResume: () => true, leave(p) { exits.push(p); }, close() {}}),
  });
  for (const p of [host, guest]) table.handle(p, 9, []);
  assert.ok(table.startComputerMatch([host, guest], [0, 0, 0], false));
  table.disconnect(host);
  t.mock.timers.tick(29999);
  assert.deepEqual(exits, []);
  t.mock.timers.tick(1);
  assert.deepEqual(exits, [host]);
  assert.equal(table.computerOptions(host), undefined);
  assert.ok(table.computerOptions(guest));
  table.handle(guest, 10, []);
  assert.equal(table.computerOptions(guest), undefined);
});

test('Deko Bloko retries an unacknowledged transition and drops pre-correction controls', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const host = player(1), guest = player(2);
  const game = new HostedGame({game_id: 1, host});
  game.add_player(guest);
  game.start();
  host.frames.length = guest.frames.length = 0;
  game.transition_counters[0] = 255;
  assert.equal(game._mark_transition_pending(0), 0);
  const input = Buffer.concat([Buffer.of(20), packets.pack_5bit(Array(20).fill(0))]);
  game.handle_controls(host, input);
  t.mock.timers.tick(2500);
  assert.deepEqual(host.frames.map(f => f[0]), [61]);
  game.handle_transition_ack(host, 255);
  game.handle_controls(host, input);
  t.mock.timers.tick(2500);
  t.mock.timers.tick(10000);
  assert.deepEqual(host.frames.map(f => f[0]), [61, 61]);
  assert.deepEqual(host.frames[0], host.frames[1]);
  assert.deepEqual(guest.frames, []);
  game.handle_transition_ack(host, 0);
  game.handle_controls(host, input);
  assert.deepEqual(guest.frames, [[63, 0]]);
  game._mark_transition_pending(0);
  game.handle_transition_ack(host, 1);
  t.mock.timers.tick(2500);
  assert.equal(host.frames.length, 2);
});

test('Deko Bloko rebuilds stable slots, eliminations and unreleased warnings in wire order', t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const host = player(1), middle = player(2), guest = player(3), watcher = player(4);
  const lobby = new Lobby('.', {announceLobby: false});
  for (const p of [host, middle, guest, watcher]) lobby.join(p);
  const game = lobby.create_game(host);
  game.add_player(middle);
  game.add_player(guest);
  game.start();
  game.resign_player(middle);
  game.broadcast_cooked_shape(2, {shape_id: 42});
  game.broadcast_cooked_shape(2, {shape_id: 43});
  game.broadcast_cooked_release(2, 1);
  game.broadcast_cooked_shape(2, {shape_id: 44});
  const engine = game.engine;
  const view = p => p.frames.map(f => f[0] === 61 ? f.slice(0, 2) : f);
  const expected = [[61, 0], [61, 2], [67, 2, 43], [67, 2, 44], [76, 1]];
  game.add_spectator(watcher);
  assert.deepEqual(view(watcher), [[59, -1], ...expected]);
  lobby.leave(watcher, true);
  lobby.leave(host, true);
  const returned = player(1), viewer = player(4);
  for (const p of [returned, viewer]) {
    lobby.join(p);
    assert.ok(lobby.recovery.resume(p));
  }
  assert.deepEqual(view(returned), [[58, 0], ...expected]);
  assert.deepEqual(view(viewer), [[59, -1], ...expected]);
  assert.equal(game.host, returned);
  assert.equal(game.engine, engine);
  assert.equal(game.active_mask(), 5);
  assert.deepEqual(game.spectators, [viewer]);
  game.handle_transition_ack(returned, 0);
  lobby.leave(returned, true);
  t.mock.timers.tick(30000);
  assert.equal(game.state, 'finished');
  assert.deepEqual(guest.frames.at(-1), [70, 2]);
  assert.equal(lobby.recovery.resume(player(1)), false);
});
