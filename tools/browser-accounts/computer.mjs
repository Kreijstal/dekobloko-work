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

// Each simulation owns an isolated, unrated two-seat table. Never persist
// simulated results or send the computer's private packets to the applet.
const tables = {
  chess: [createChessService, 57, [3], chessMove],
  tetralink: [createTetraLinkService, 57, [2], tetraMove],
  virogrid: [createVirogridService, 57, [2, 0], viroMove],
  brickabrac: [createBrickABracService, 64, [0]],
  pool: [createPoolService, 64, [2, 1, 0, 0]],
  shatteredplans: [createShatteredPlansService, 58, [0, 2, 0, 2, 0]],
  armiesofgielinor: [createArmiesLobby, 64, [3, 0, 0, 0, 0, 0]],
  zombiedawnmulti: [createZombieDawnMultiplayer, 57, [4]],
};

export function hasComputerTable(slug) {
  return slug === 'dekobloko' || Object.hasOwn(tables, slug);
}

export function createComputerTable(game, player, opponent, profile, send) {
  if (game.internalName === 'dekobloko') return createDekoComputer(player, opponent, send);
  const config = tables[game.internalName];
  if (!config) return null;
  const [create, startOpcode, options, chooseMove] = config;
  const human = {playerId: player.playerId, accountName: player.accountName};
  const storage = {getItem: () => null, setItem() {}};
  let active = false;
  const context = {game, storage, chooseMove, send(to, opcode, bytes) {
    if (active && to === human && opcode !== 13) send(player, opcode, bytes);
  }};
  const service = create(context, {loadoutFor: profile?.loadoutFor, awardRunes() {}, consumeSpell: () => false});
  let timer;
  return {
    clientLengths: service.clientLengths, serverLengths: service.serverLengths,
    start() {
      service.handle(human, 9, []);
      service.handle(opponent, 9, []);
      active = true;
      service.handle(human, 11, Buffer.of(4, 2, 68, ...options));
      service.handle(opponent, 11, Buffer.of(8, 0, 1));
      service.handle(human, startOpcode, Buffer.alloc(0));
      timer = setInterval(() => service.computerStep(opponent), game.internalName === 'brickabrac' ? 100 : 650);
      timer.unref?.();
    },
    handle(opcode, payload) {
      if (opcode === 11 && payload[0] !== 9) return true;
      if (opcode !== 11 && opcode < 57) return false;
      return service.handle(human, opcode, Buffer.from(payload));
    },
    close() {
      active = false;
      clearInterval(timer);
      service.disconnect(opponent);
      service.disconnect(human);
    },
  };
}
