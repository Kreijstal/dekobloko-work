import gameModule from './game.js';
import lobbyModule from './lobby.js';

const MAX_INPUT_BYTES = 128 * 1024;
const EMPTY = Buffer.alloc(0);

export function createDekoBlokoConnector({stateDirectory, rsaKey, authenticate}) {
  const lobby = new lobbyModule.Lobby(stateDirectory, {announceLobby: false});
  return function connect({send, end, fail}, opcode) {
    let input = EMPTY;
    let wakeReader;
    let stopped = false;

    const reader = {
      async recv(length) {
        while (!input.length && !stopped) await new Promise(resolve => { wakeReader = resolve; });
        const bytes = input.subarray(0, length);
        input = input.subarray(bytes.length);
        return bytes;
      },
    };

    function wake() {
      const notify = wakeReader;
      wakeReader = undefined;
      notify?.();
    }

    function close() {
      stopped = true;
      input = EMPTY;
      wake();
    }

    function finish(error) {
      if (stopped) return;
      close();
      if (error) fail(error);
      else end();
    }

    const socket = {sendAll(bytes) {
      if (stopped) return;
      try { send(bytes); }
      catch (error) { finish(error); }
    }};
    const session = new gameModule.GameSession(socket, {display_name: 'Player'}, 'Deko Bloko catalog', {
      reader, lobby, rsaKey, authenticate,
    });
    void session.run_after_opcode(opcode).then(() => finish(), finish);

    return {
      write(bytes) {
        if (stopped) return;
        if (input.length + bytes.length > MAX_INPUT_BYTES) {
          finish(new Error('Game socket input limit exceeded'));
          return;
        }
        input = Buffer.concat([input, bytes]);
        wake();
      },
      close,
    };
  };
}
