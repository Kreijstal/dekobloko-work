import {createConversation} from './chat-context.mjs';
import {createChatModel} from './klm-chat.mjs';
import presence from '../../apps/server-js/src/lobby-presence.js';
import social from '../../apps/server-js/src/lobby-social.js';
import huffman from '../../apps/server-js/src/huffman.js';

// Use the gateway's contact checks, message numbers and native To/From
// packets. Rebuild the recipients on send so removed bots go offline at once.
export function createLocalPrivateChat(computers, send, game, maps = []) {
  const sessions = new WeakMap();
  const ask = createChatModel();
  const directory = new presence.LobbyPresence({});
  return (state, opcode, payload) => {
    const human = {
      playerId: state.playerId, display_name: state.accountName, contacts: state.contacts,
      send_server_message: text => send(state, 9, [...Buffer.from(text), 0]),
      send_chat_payload: (type, body) => send(state, type, body),
      isOpponent: other => state.seated?.has(other.playerId) && !state.watching,
    };
    directory.active.clear();
    directory.active.set(social.key(human.display_name), human);
    let response;
    for (const computer of computers) {
      const key = social.key(computer.accountName);
      if (directory.active.has(key)) continue;
      const bot = {
        playerId: computer.playerId, display_name: computer.accountName, contacts: social.profile({visibility: 0}),
        send_chat_payload(type, packet) {
          if (type !== 11) return;
          if (packet.subarray(10, 15).every(byte => byte === 0)) return;
          const start = packet.indexOf(0, 16) + 1;
          const text = huffman.decode(packet.subarray(start + 1), packet[start]).trim();
          if (text) response = {bot, computer, text};
        },
        send_server_message() {},
      };
      directory.active.set(key, bot);
    }
    directory.privateChat(human, opcode, payload);
    directory.active.clear();
    if (!response) return;
    const {bot, computer, text} = response;
    const player = state.localLobbyPlayer;
    const active = () => !state.closed && player === state.localLobbyPlayer &&
      computers.includes(computer) && presence.accepts(human, bot, 2);
    if (!active()) return;
    let threads = sessions.get(player);
    if (!threads) sessions.set(player, threads = new WeakMap());
    let thread = threads.get(computer);
    if (!thread) {
      thread = createConversation(game, Number(computer.playerId) - 2);
      threads.set(computer, thread);
    }
    function room() {
      const seated = state.seated?.has(computer.playerId);
      const playing = seated && state.playing;
      const status = !seated ? 'In the lobby.' : !playing ? 'In the game room.' :
        state.watching ? 'They are spectating.' : 'Playing a match together.';
      const actions = playing ? state.chatBattle?.actions : null;
      return {status, map: playing ? state.chatArena : null,
        own: actions?.get(computer.playerId), opponent: actions?.get(state.playerId)};

    }
    const reply = thread.prepare(text, room(), maps);
    function answer(line) {
      // Membership, privacy or the signed-in player can change during inference.
      if (!active()) return;
      thread.remember(text, line);
      const body = Buffer.from([2, ...player.name, 0, line.length, ...huffman.encode(Buffer.from(line))]);
      directory.active.set(social.key(human.display_name), human);
      directory.active.set(social.key(bot.display_name), bot);
      directory.privateChat(bot, 12, body);
      directory.active.clear();
    }
    if (reply) answer(reply);
    else ask(() => active() && thread.prompt(text, room()), answer);
  };
}
