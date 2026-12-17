import presence from '../../apps/server-js/src/lobby-presence.js';
import social from '../../apps/server-js/src/lobby-social.js';
import huffman from '../../apps/server-js/src/huffman.js';

// Use the gateway's contact checks, message numbers and native To/From
// packets. Rebuild the recipients on send so removed bots go offline at once.
export function createLocalPrivateChat(computers, send) {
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
          const reply = /^(hi|hello|hey)[!. ]*$/i.test(text) ? 'Hello!' :
            /^(gg|good game)[!. ]*$/i.test(text) ? 'Good game!' : null;
          if (reply) response = {bot, reply};
        },
        send_server_message() {},
      };
      directory.active.set(key, bot);
    }
    directory.privateChat(human, opcode, payload);
    // Answer only after the sender's echo. Respect the player's PM setting.
    if (response) {
      const {bot, reply} = response;
      const body = Buffer.from([2, ...state.localLobbyPlayer.name, 0, reply.length,
        ...huffman.encode(Buffer.from(reply))]);
      directory.privateChat(bot, 12, body);
    }
    directory.active.clear();
  };
}
