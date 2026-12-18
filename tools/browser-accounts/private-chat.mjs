import {createConversation} from './chat-context.mjs';
import {createChatModel} from './klm-chat.mjs';
import presence from '../../apps/server-js/src/lobby-presence.js';
import social from '../../apps/server-js/src/lobby-social.js';
import huffman from '../../apps/server-js/src/huffman.js';

// Use the gateway's contact checks, message numbers and native To/From
// packets. Rebuild the recipients on send so removed bots go offline at once.
export function createLocalPrivateChat(computers, send, game, maps = []) {
  const sessions = [new WeakMap(), new WeakMap(), new WeakMap()];
  const ask = createChatModel();
  const directory = new presence.LobbyPresence({});
  function participant(state) {
    return {
      playerId: state.playerId, display_name: state.accountName, contacts: state.contacts,
      send_server_message: text => send(state, 9, [...Buffer.from(text), 0]),
      send_chat_payload: (type, body) => send(state, type, body),
      isOpponent: other => state.seated?.has(other.playerId) && !state.watching,
    };
  }
  function privateChat(state, opcode, payload) {
    const human = participant(state);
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
    if (!presence.accepts(human, bot, 2)) {
      human.send_server_message('Your private chat settings are hiding replies from this player.');
      return;
    }
    respond(state, human, computer, text, 2, bytes => {
      const body = Buffer.from([2, ...state.localLobbyPlayer.name, 0, ...bytes]);
      directory.active.set(social.key(human.display_name), human);
      directory.active.set(social.key(bot.display_name), bot);
      directory.privateChat(bot, 12, body);
      directory.active.clear();
    });
  }

  // Listen only to our accepted text echo. Its channel and room header are
  // authoritative even when the client sent channel zero from a game room.
  privateChat.broadcast = (state, raw) => {
    if (!computers.length || !state.localLobbyPlayer || !state.contacts) return;
    const packet = Buffer.from(raw);
    const channel = packet[0];
    if (channel > 1 || packet.length < 14 || packet.readBigUInt64BE(2) !== state.playerId) return;
    const start = packet.indexOf(0, 11) + 1;
    const end = channel ? packet.indexOf(0, start + 2) + 1 : start;
    if (!start || !end || !packet[end] || packet[end] > 80) return;
    const decoded = huffman.decode(packet.subarray(end + 1), packet[end]);
    const text = decoded.trim();
    if (!text || text.startsWith('::') || decoded.length !== packet[end]) return;
    const human = participant(state);
    const candidates = computers.filter(peer => eligible(state, human, peer, channel));
    const named = text.match(/\bcomputer (?:ai|\d+)\b/i);
    const computer = named ? candidates.find(peer => social.key(peer.accountName) === social.key(named[0])) : candidates[0];
    if (!computer) return;
    respond(state, human, computer, text, channel, bytes => {
      const header = Buffer.alloc(11);
      header[0] = channel;
      header.writeBigUInt64BE(computer.playerId, 2);
      const body = Buffer.from([...header, ...Buffer.from(computer.accountName), 0,
        ...packet.subarray(start, end), ...bytes]);
      if (body.length <= 255) send(state, 11, body);
    });
  };

  function eligible(state, human, computer, channel) {
    if (channel !== 2 && Boolean(state.seated?.has(computer.playerId)) !== (channel === 1)) return false;
    return presence.accepts(human, {display_name: computer.accountName, playerId: computer.playerId}, channel);
  }

  function respond(state, human, computer, text, channel, deliver) {
    const player = state.localLobbyPlayer;
    const scope = channel === 1 ? state.seated : player;
    const active = () => !state.closed && player === state.localLobbyPlayer &&
      (channel !== 1 || scope === state.seated) && computers.includes(computer) &&
      eligible(state, human, computer, channel);
    if (!active()) return;
    let threads = sessions[channel].get(scope);
    if (!threads) sessions[channel].set(scope, threads = new WeakMap());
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
      deliver([line.length, ...huffman.encode(Buffer.from(line))]);
    }
    if (reply) answer(reply);
    else ask(() => active() && thread.prompt(text, room()), answer, () => answer(thread.fallback(text, room())));
  }
  return privateChat;
}
