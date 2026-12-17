import {createGameLobby} from '../../apps/server-js/src/game-lobby.mjs';
import {ARCANISTS_RATING, openTurnGameRatings} from '../../apps/server-js/src/turn-game-ratings.mjs';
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

// Each simulation owns a private table. Only rated results affect the ladder.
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

// Lobby capacities are the total number of players, including the user
// when playing. A full roster is useful for watching a computer-only game.
export function computerSeats(slug) {
  return ({armiesofgielinor: 6, brickabrac: 5, pool: 8, shatteredplans: 6, zombiedawnmulti: 4,
    kickabout: 2})[slug] ?? localRooms[slug]?.[1].at(-1) ?? 2;
}

export function createComputerTable(game, player, computers, profile, send, match, openSimulation, rotation, watching, onRematch) {
  const slug = game.internalName;
  const [create, defaults, chooseMove] = tables[slug] ?? [];
  const {storage} = match;
  const human = {playerId: player.playerId, accountName: player.accountName, lobbyOptions: player.lobbyOptions};
  const known = new Set();
  const simulate = (options, bots, spectators, returnToRoom) => slug === 'dekobloko'
    ? createDekoComputer(player, bots, send, match, options, watching, spectators, returnToRoom)
    : openSimulation(options, bots, watching, returnToRoom);

  // The original clients restrict some game types to small tables.
  function resizeComputerRoom({options}, count) {
    if (slug === 'armiesofgielinor') options[1] = Math.max(options[1], Math.ceil(count / 2) - 1);
    if (slug === 'pool' && count > 2 && (options[1] === 1 || count % 2)) options[1] = 2;
  }
  let active = false, left = false, simulation, simulationLengths, timer;
  const context = {game, storage, chooseMove, rotation, resizeComputerRoom, computerHost: human,
    onRematch() {
      clearInterval(timer);
      timer = null;
      onRematch();
    },
    send(to, opcode, bytes) {
      // The browser account service owns the roster and contact list.
      if (!active || to !== human || opcode === 13) return;
      if (opcode === 10 && bytes[0] === 0) left = true;
      if (create && !timer && !left && opcode >= 50) {
        timer = setInterval(() => {
          for (const bot of known) {
            // Give each board move its own interval so spectators can see both
            // sides play. Simultaneous games still advance every seat together.
            const moved = service.computerStep(bot);
            if (chooseMove && moved) break;
          }
        }, slug === 'brickabrac' ? 100 : 650);
        timer.unref?.();
      }
      send(player, opcode, bytes);
    },
  };

  function simulationLobby() {
    const [startOpcode, capacities, optionCounts] = localRooms[slug];
    return createGameLobby(context, null, {
      gameName: slug, capacities, optionCounts, startOpcode,
      clientMatchLengths: {[startOpcode]: 0}, arcanistsRooms: slug === 'arcanistsmulti',
      ratings: openTurnGameRatings(storage, undefined, slug === 'arcanistsmulti' ? ARCANISTS_RATING : undefined),
      // Kickabout offers three ranking criteria. The local queue only has
      // one possible opponent, so there's no tie to break.
      ratedCriterionCount: slug === 'kickabout' ? 3 : 0,
      acceptsRatedTable(capacity, options) {
        if (slug === 'kickabout') return !options[1] && !options[2] && !options[3];
        if (slug === 'arcanistsmulti') return !options[2];
        if (slug === 'steelsentinels') return !!(human.lobbyOptions & (1 << options[1])) && options[2] !== 5;
        return true;
      },
      setupMessage: slug === 'steelsentinels' ? 'Co-op requires exactly two players.'
        : 'Choose a normal two-player friendly to play against the computer.',
      startMatch({members, options, spectators, startUnratedRematch}) {
        if (slug === 'steelsentinels' && options[2] === 5 && members.length !== 2) return null;
        if (slug === 'kickabout' && (options[1] || options[2] || options[3])) return null;
        simulation = simulate(options, members.filter(p => p !== human), spectators, startUnratedRematch);
        // Keep framing late commands after teardown, but stop routing them
        // to the old simulation so the next Start Game reaches the room.
        simulationLengths = {...service.clientLengths, ...simulation.clientLengths};
        return {start: simulation.start, leave: () => true,
          close() {
            simulation.close();
            simulation = null;
          },
          watch: () => watching, unwatch: () => simulation.close()};
      },
    });
  }

  const service = create
    ? create(context, {loadoutFor: profile?.loadoutFor, awardRunes() {}, consumeSpell: () => false})
    : simulationLobby();

  function register(bot) {
    if (known.has(bot)) return;
    known.add(bot);
    const previous = active;
    active = false;
    service.handle(bot, 9, []);
    active = previous;
  }
  function enterLobby() {
    service.handle(human, 9, []);
    for (const bot of computers) register(bot);
    active = true;
  }
  function defaultOptions(arena) {
    const options = defaults?.slice() ?? localRooms[slug][2].map(() => 0);
    if (slug === 'arcanistsmulti') options.splice(0, 3, match.rated ? 0 : 2, arena ?? 9, 0);
    if (slug === 'armiesofgielinor') options[3] = rotation.pick('theme', 4);
    if (slug === 'steelsentinels') options.splice(0, 3, 1, 2, rotation.pick('theme', 5));
    if (slug === 'voidhunters') options[0] = rotation.pick('theme', 3);
    // The co-op lobby offers starting levels 1, 5, 10, 15, 20, 25 and 30.
    if (slug === 'vertigo2') options[1] = rotation.pick('course', 7);
    return options;
  }

  let ratedArena;
  function matchComputer() {
    if (match.rated && computers.length && !service.computerOptions(human)) {
      service.matchComputer(human, computers[0], defaultOptions(ratedArena));
    }
  }

  return {
    get clientLengths() { return simulationLengths ?? service.clientLengths; },
    get serverLengths() { return simulation?.serverLengths ?? service.serverLengths; },
    get left() { return left; },
    get options() { return service.computerOptions(human); },
    suspend() { return simulation?.suspend?.() ?? false; },
    resume() {
      service.restoreRoom(human);
      simulation.resume();
    },
    setComputer(bot, present) {
      if (watching) return;
      if (present) {
        register(bot);
        matchComputer();
      } else if (!match.rated) service.setComputerPlayer(human, bot, false);
    },
    prepareRated(arena) {
      enterLobby();
      ratedArena = arena;
      service.handle(human, 11, Buffer.of(0));
    },
    spectate(arena, selected) {
      enterLobby();
      const options = selected ?? defaultOptions(arena);
      resizeComputerRoom({options}, computers.length);
      return service.startComputerMatch(computers, options, false, human);
    },
    host(payload, arena) {
      enterLobby();
      const settings = payload.length === 1 ? Buffer.of(4, 2, 68, ...defaultOptions(arena)) : Buffer.from(payload);
      settings[1] = 2;
      if (slug === 'arcanistsmulti') {
        settings[4] = arena;
        settings[5] = 0;
      }
      // Adding a computer puts it on the lobby roster. Only an invitation
      // from the owner (action 6) seats it in an unrated room.
      service.handle(human, 11, settings);
    },
    handle(opcode, payload) {
      if (opcode === 11) {
        if (payload[0] === 6 || payload[0] === 7) {
          const id = payload.length === 9 && Buffer.from(payload).readBigUInt64BE(1);
          const target = computers.find(bot => bot.playerId === id);
          if (!target) return true;
          service.handle(human, opcode, payload);
          if (payload[0] === 6) service.setComputerPlayer(human, target, true);
        } else {
          service.handle(human, opcode, payload);
          if (payload[0] === 2) matchComputer();
          if (watching && payload[0] === 10 && !payload[1] && !payload[2]) left = true;
        }
        return true;
      }
      if (opcode === 12 && slug === 'dekobloko' && simulation?.handle(opcode, payload)) return true;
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
      for (const bot of known) service.disconnect(bot);
    },
  };
}
