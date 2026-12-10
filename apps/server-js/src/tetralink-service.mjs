import packets from './packets.js';
import {createTurnGameService, DRAW, PLAYING} from './turn-game-service.mjs';

const {PacketBuilder} = packets;
const ROWS = 6;
const COLUMNS = 7;
const DIRECTIONS = [[0, 1], [1, 0], [1, 1], [1, -1]];

function countInDirection(rows, row, column, rowStep, columnStep) {
  let count = 0;
  for (let r = row + rowStep, c = column + columnStep;
    r >= 0 && r < ROWS && c >= 0 && c < COLUMNS && (rows[r] & (1 << c));
    r += rowStep, c += columnStep) {
    count++;
  }
  return count;
}

const rules = {
  // BufferedSocket.field_c lists these per-turn times in 20 ms ticks.
  clockTicks: [6000, 4500, 3000, 2250, 1500, 1000, 500],
  defaultTimeControl: 2,
  perTurnClock: true,
  firstClockOffset: 0,
  clockLength: 4,
  moveLength: 1,
  moveReplyLength: 2,
  resignOpcode: 60,
  drawOpcode: 59,
  rematchOpcode: 61,
  createBoard: () => [new Uint8Array(ROWS), new Uint8Array(ROWS)],
  startPacket({match, options: [timeControl], rated}, _seat, replay) {
    const packet = new PacketBuilder().u8(timeControl).u8(rated ? 1 : 0);
    for (const player of match.seats) packet.jagex_string(player.accountName);
    // GameBoard.readBoardState expects interleaved bitmasks, bottom row first.
    packet.u8(replay ? 2 : 0);
    if (replay) {
      for (let row = 0; row < ROWS; row++) packet.u8(match.board[0][row]).u8(match.board[1][row]);
    }
    return packet.finish();
  },
  clockPacket(match, seat, ticks) {
    // The client takes one second off every clock packet before display.
    return Buffer.of(seat, match.token, (ticks + 50) >>> 8, (ticks + 50) & 255);
  },
  applyMove(board, seat, packet) {
    const position = packet[0];
    const row = position >>> 3;
    const column = position & 7;
    if (row >= ROWS || column >= COLUMNS) return null;
    const bit = 1 << column;
    if ((board[0][row] | board[1][row]) & bit) return null;
    if (row > 0 && !((board[0][row - 1] | board[1][row - 1]) & bit)) return null;
    const rows = board[seat];
    rows[row] |= bit;
    const connectsFour = DIRECTIONS.some(([dr, dc]) =>
      1 + countInDirection(rows, row, column, dr, dc) + countInDirection(rows, row, column, -dr, -dc) >= 4);
    const full = (board[0][ROWS - 1] | board[1][ROWS - 1]) === (1 << COLUMNS) - 1;
    return {packet: Buffer.of(seat, position), winner: connectsFour ? seat : full ? DRAW : PLAYING};
  },
};

export const createTetraLinkService = context => createTurnGameService(context, rules);
