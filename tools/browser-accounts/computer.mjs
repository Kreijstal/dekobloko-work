import {createGameLobby} from '../../apps/server-js/src/game-lobby.mjs';
import {openTurnGameRatings} from '../../apps/server-js/src/turn-game-ratings.mjs';
import {createDekoComputer} from './deko-computer.mjs';
import {createChessService} from '../../apps/server-js/src/chess-service.mjs';
import {createTetraLinkService} from '../../apps/server-js/src/tetralink-service.mjs';
import {createVirogridService} from '../../apps/server-js/src/virogrid-service.mjs';
import {createBrickABracService} from '../../apps/server-js/src/brickabrac-service.mjs';
import {createPoolService} from '../../apps/server-js/src/pool-service.mjs';
import {createShatteredPlansService} from '../../apps/server-js/src/shattered-plans-service.mjs';
import {createArmiesLobby} from '../../apps/server-js/src/armies-lobby.mjs';
import {createZombieDawnMultiplayer} from '../../apps/server-js/src/zombie-dawn-multiplayer.mjs';

const square = name => name.charCodeAt(0) - 97 + (Number(name[1]) - 1) * 8;
function chessMove({chess}) {
  const values = {p: 1, n: 3, b: 3, r: 5, q: 9};
  const score = move => (move.san.endsWith('#') ? 100 : 0) + (values[move.captured] ?? 0)
    + (values[move.promotion] ?? 0) + (move.san.endsWith('+') ? 0.5 : 0) + Math.random() * 0.4;
  let best, value = -1;
  for (const move of chess.moves({verbose: true})) {
    const next = score(move);
    if (next > value) { best = move; value = next; }
  }
  return best && [0, square(best.from), 0, square(best.to), best.promotion ? '  nbrq'.indexOf(best.promotion) : 0];
}

function tetraMove(board, seat) {
  function wins(side, x, y) {
    for (const [dx, dy] of [[1,0],[0,1],[1,1],[1,-1]]) {
      let count = 1;
      for (const sign of [-1, 1]) {
        for (let i = sign; board[side][y + i * dy] & (1 << (x + i * dx)); i += sign) count++;
      }
      if (count >= 4) return true;
    }
  }
  let best, value = -1;
  for (let x = 0; x < 7; x++) {
    let y = 0;
    while ((board[0][y] | board[1][y]) & (1 << x)) y++;
    if (y === 6) continue;
    const score = wins(seat, x, y) ? 100 : wins(1 - seat, x, y) ? 90 : 3 - Math.abs(3 - x);
    if (score > value) { best = [y * 8 + x]; value = score; }
  }
  return best;
}

function viroMove(board, seat) {
  let best, value = -1;
  for (const [y, row] of board.entries()) for (const [x, owner] of row.entries()) {
    if (owner !== seat) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const r = y + dy, c = x + dx;
      if (board[r]?.[c] !== 255 || Math.abs(dy * dx) === 2) continue;
      let score = Number(Math.max(Math.abs(dy), Math.abs(dx)) === 1);
      for (let i = r - 1; i <= r + 1; i++) for (let j = c - 1; j <= c + 1; j++) {
        if (board[i]?.[j] === 1 - seat) score += 2;
      }
      if (score > value) { best = [r, c, y, x]; value = score; }
    }
  }
  return best;
}

// Each simulation owns a private two-seat table. Only its ratings persist.
const tables = {
  chess: [createChessService, [3], chessMove],
  tetralink: [createTetraLinkService, [2], tetraMove],
  virogrid: [createVirogridService, [2, 0], viroMove],
  brickabrac: [createBrickABracService, [0]],
  pool: [createPoolService, [2, 1, 0, 0]],
  shatteredplans: [createShatteredPlansService, [0, 2, 0, 2, 0]],
  armiesofgielinor: [createArmiesLobby, [3, 0, 0, 0, 0, 0]],
  zombiedawnmulti: [createZombieDawnMultiplayer, [4]],
};

// These games run their matches outside the shared server, but use the
// same lobby. The client's Start Game opcode is independent of the opening.
const localRooms = {
  arcanistsmulti: [57, [2, 3, 4, 5, 6], [7, 10, 2]],
  bachelorfridge: [57, [2, 3, 4], [5, 3, 4, 3, 4]],
  dekobloko: [58, [2, 3, 4, 6, 8], [2, 5, 5, 5, 4]],
  kickabout: [50, [2, 4, 6, 8, 16], [3, 2, 2, 2]],
  pixelate: [57, [2], [3, 3]],
  steelsentinels: [57, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [2, 3, 6]],
  tombracer: [64, [2, 3, 4], [4, 2]],
  vertigo2: [57, [2], [2, 8, 4]],
  voidhunters: [57, [2, 3, 4, 6, 8], [3]],
};

export function hasComputerTable(slug) {
  return Object.hasOwn(tables, slug) || Object.hasOwn(localRooms, slug);
}

export function createComputerTable(game, player, opponent, profile, send, match, openSimulation) {
  const slug = game.internalName;
  const [create, defaults, chooseMove] = tables[slug] ?? [];
  const {storage, rated} = match;
  const simulate = options => slug === 'dekobloko'
    ? createDekoComputer(player, opponent, send, match, options) : openSimulation(options);
  if (rated && !create) return simulate();

  const human = {playerId: player.playerId, accountName: player.accountName};
  let active = false, left = false, enabled = false, simulation, timer;
  const context = {game, storage, chooseMove, send(to, opcode, bytes) {
    // The browser account service already sent the roster and contact list.
    if (!active || to !== human || opcode === 13) return;
    if (opcode === 10 && bytes[0] === 0) left = true;
    // Wait for the first actual game packet. Start can fail if a seat is empty.
    if (create && !timer && !left && opcode >= 50) {
      timer = setInterval(() => service.computerStep(opponent), slug === 'brickabrac' ? 100 : 650);
      timer.unref?.();
    }
    send(player, opcode, bytes);
  }};

  function simulationLobby() {
    const [startOpcode, capacities, optionCounts] = localRooms[slug];
    return createGameLobby(context, null, {
      gameName: slug, capacities, optionCounts, startOpcode,
      clientMatchLengths: {[startOpcode]: 0}, ratings: openTurnGameRatings(storage),
      setupMessage: slug === 'steelsentinels' ? 'Choose Zone to play against the computer.'
        : 'Choose a normal two-player friendly to play against the computer.',
      startMatch({options}) {
        // The applet only creates a computer Sentinel on Zone. Kickabout's
        // local squad can play a friendly, without leagues or tournaments.
        if (slug === 'steelsentinels' && options[2] !== 0) return null;
        if (slug === 'kickabout' && (options[1] || options[2] || options[3])) return null;
        simulation = simulate(options);
        simulation.clientLengths = {...service.clientLengths, ...simulation.clientLengths};
        return {start: simulation.start, close: simulation.close, leave: () => true};
      },
    });
  }

  const service = create
    ? create(context, {loadoutFor: profile?.loadoutFor, awardRunes() {}, consumeSpell: () => false})
    : simulationLobby();

  function enterLobby() {
    service.handle(human, 9, []);
    service.handle(opponent, 9, []);
    active = true;
  }

  function setComputer(present) {
    enabled = present;
    if (!rated) service.setComputerPlayer(human, opponent, present);
  }

  return {
    get clientLengths() { return simulation?.clientLengths ?? service.clientLengths; },
    get serverLengths() { return simulation?.serverLengths ?? service.serverLengths; },
    get left() { return left; },
    setComputer,
    start() {
      enterLobby();
      service.startComputerMatch(human, opponent, defaults, true);
    },
    host(payload, withComputer, arena) {
      enterLobby();
      // Accept the original short local request as well as native settings.
      const settings = payload.length === 1
        ? Buffer.of(4, 2, 68, ...(defaults ?? localRooms[slug][2].map(() => 0)))
        : Buffer.from(payload);
      // The applets often default to full team games. Start with two seats
      // and leave all subsequent edits to the host.
      settings[1] = 2;
      if (slug === 'arcanistsmulti') {
        settings[4] = arena;
        settings[5] = 0;
      }
      service.handle(human, 11, settings);
      setComputer(withComputer);
    },
    handle(opcode, payload) {
      if (opcode === 11) {
        if (!enabled && (payload[0] === 6 || payload[0] === 7)) return true;
        service.handle(human, opcode, payload);
        // Accept an explicit invitation after the host has kicked the AI.
        if (payload[0] === 6 && payload.length === 9 && Buffer.from(payload).readBigUInt64BE(1) === opponent.playerId) {
          setComputer(true);
        }
        return true;
      }
      // Some applets still send channel zero from their in-room composer.
      if ((opcode === 12 || opcode === 15) && payload[0] <= 1) return service.handle(human, opcode, payload);
      if (opcode < 50) return false;
      if (simulation) return simulation.handle(opcode, payload);
      if (!Object.hasOwn(service.clientLengths, opcode)) return false;
      return service.handle(human, opcode, Buffer.from(payload));
    },
    close() {
      active = false;
      clearInterval(timer);
      service.disconnect(human);
      service.disconnect(opponent);
    },
  };
}
