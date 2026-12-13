import lobby from '../../apps/server-js/src/lobby.js';
import bots from '../../apps/server-js/src/bots.js';
import packets from '../../apps/server-js/src/packets.js';
import {isResyncRequest} from '../../apps/server-js/src/lobby-chat.mjs';

const {PacketBuilder} = packets;

export function createDekoComputer(player, opponents, send, match, settings, watching, spectators, returnToRoom) {
  const manager = new bots.BotManager(null, opponents.map(p => p.accountName));
  let timer;
  const deliver = (opcode, body = []) => send(player, opcode, body);
  const human = {
    display_name: player.accountName,
    send_match_start(game, slot) {
      const row = new PacketBuilder().u16(game.options.settings_word()).u16(game.game_id)
        .u8(game._selected_theme).u8(game.players.length).i8(slot);
      for (const name of game.names) row.jagex_string(name);
      deliver(slot < 0 ? 59 : 58, row.u8(game.active_mask()).finish());
    },
    send_piece_event(slot, piece, speed, x = 0, y = 0, rotation = 0, argument = 0) {
      deliver(64, new PacketBuilder().u8(slot).i8(x).i8(y).u8((speed << 2) | rotation).u8(argument)
        .raw(piece.encode_rf()).u8(piece.descriptor).varint7(0).varint7(0).finish());
    },
    send_cooked_shape: (seat, shape) => deliver(67, [seat, ...shape.encode_rf()]),
    send_cooked_release: (seat, count) => deliver(66, [seat, count]),
    send_full_state: (seat, bytes) => deliver(61, [seat, ...bytes]),
    send_action_stream: (seat, bytes) => deliver(63, [seat, ...bytes]),
    send_player_removed: (seat, result) => deliver(62, [seat, result]),
    send_elimination_order: seat => deliver(76, [seat]),
    send_panic_banner: level => deliver(69, [level]),
    send_match_result(winner) {
      deliver(70, [winner]);
      match.result(winner === 255 ? -1 : winner);
    },
    send_rematch_state: mask => deliver(73, [mask]),
    send_game_over: () => deliver(60),
  };
  const members = watching ? manager.bots : [human, ...manager.bots];
  const size = [2, 3, 4, 6, 8].find(n => n >= members.length);
  const options = lobby.Lobby.parse_game_specific_options(Buffer.of(size, spectators ? 132 : 68, ...settings), match);
  const game = new lobby.HostedGame({game_id: 1, host: members[0], options, on_rematch: returnToRoom});
  for (const member of members.slice(1)) game.add_player(member);
  function runBots() {
    timer = setInterval(() => {
      for (const bot of manager.bots) {
        if (game.state === 'playing') manager._play_turn(bot, game);
        if (!watching && game.state === 'finished' && game.rematch_mask && !(game.rematch_mask & (1 << bot.player_slot))) {
          game.handle_rematch_action(bot);
        }
      }
    }, 80);
    timer.unref?.();
  }
  return {
    clientLengths: packets.CLIENT_PACKET_LENGTHS, serverLengths: packets.SERVER_PACKET_LENGTHS,
    start() {
      game.start();
      if (watching) game.add_spectator(human);
      runBots();
    },
    suspend() {
      if (game.state !== 'playing' || game.inactive_slots.has(human.player_slot)) return false;
      clearInterval(timer);
      game.clear_ack_timers();
      if (!watching) game.control_idle_generation[human.player_slot]++;
      human.current_game = null;
      return true;
    },
    resume() {
      human.current_game = game;
      game.resync(human);
      runBots();
    },
    handle(opcode, body) {
      if (isResyncRequest(opcode, body)) {
        game.resync(human);
        return true;
      }
      if (watching) return false;
      if (opcode === 59) game.handle_transition_ack(human, body[0]);
      else if (opcode === 60) game.handle_controls(human, Buffer.from(body));
      else if (opcode === 62) {
        if (!game.resign_player(human)) deliver(60);
      } else if (opcode === 63) game.handle_rematch_action(human);
      else if (opcode !== 11 && opcode !== 61) return false;
      return true;
    },
    close() {
      clearInterval(timer);
      game.clear_ack_timers();
      game.state = 'closed';
      human.current_game = null;
      for (const bot of manager.bots) bot.current_game = null;
    },
  };
}
