import packets from './packets.js';
import {createTurnGameService, DRAW, PLAYING} from './turn-game-service.mjs';

const {PacketBuilder} = packets;
const GRID_SIZES = [7, 9, 11];
const EMPTY = 255;

function moveDistance(row, column) {
  const y = Math.abs(row);
  const x = Math.abs(column);
  const distance = Math.max(y, x);
  return distance === 1 || (distance === 2 && y !== 1 && x !== 1) ? distance : 0;
}

const COORDINATE_STEPS = [-2, -1, 0, 1, 2];
const MOVE_OFFSETS = COORDINATE_STEPS.flatMap(row => COORDINATE_STEPS
  .filter(column => moveDistance(row, column)).map(column => [row, column]));
const NEIGHBOURS = MOVE_OFFSETS.filter(([row, column]) => moveDistance(row, column) === 1);

function findResult(board, seat) {
  const counts = [0, 0];
  let free = 0;
  for (const row of board) {
    for (const cell of row) {
      if (cell === EMPTY) free++;
      else counts[cell]++;
    }
  }
  if (free && counts[1 - seat] === 0) return {winner: seat, reason: 1};
  if (free) {
    const canMove = board.some((row, y) => row.some((cell, x) => cell === 1 - seat &&
      MOVE_OFFSETS.some(([dy, dx]) => board[y + dy]?.[x + dx] === EMPTY)));
    if (canMove) return {winner: PLAYING};
    for (const row of board) {
      for (let x = 0; x < row.length; x++) if (row[x] === EMPTY) row[x] = seat;
    }
    counts[seat] += free;
  }
  const winner = counts[0] === counts[1] ? DRAW : counts[0] > counts[1] ? 0 : 1;
  return {winner, reason: 2};
}

const rules = {
  clockTicks: [6000, 4500, 3000, 2250, 1500, 1000, 500],
  defaultTimeControl: 2,
  extraOptionCounts: [GRID_SIZES.length],
  defaultExtraOptions: [0],
  perTurnClock: true,
  firstClockOffset: 0,
  clockLength: 4,
  moveLength: 4,
  moveReplyLength: 5,
  resultLength: 2,
  resignOpcode: 60,
  drawOpcode: 59,
  rematchOpcode: 61,
  createBoard([, gridSize]) {
    const size = GRID_SIZES[gridSize];
    const board = Array.from({length: size}, () => new Uint8Array(size).fill(EMPTY));
    board[0][0] = board[size - 1][size - 1] = 0;
    board[0][size - 1] = board[size - 1][0] = 1;
    return board;
  },
  startPacket({match, options, rated}, seat, replay) {
    const packet = new PacketBuilder().raw(options).u8(rated ? 1 : 0);
    for (const player of match.seats) packet.jagex_string(player.accountName);
    packet.u8(seat === -2 ? 255 : seat).u8(replay ? 2 : 0);
    if (replay) for (const row of match.board) packet.raw(row);
    return packet.finish();
  },
  clockPacket(match, seat, ticks) {
    // The client takes one second off every clock packet before display.
    return new PacketBuilder().u8(seat).u8(match.token).u16(ticks + 50).finish();
  },
  resultPacket: (winner, reason) => Buffer.of(winner & 255, reason),
  applyMove(board, seat, packet) {
    const [destRow, destColumn, sourceRow, sourceColumn] = packet;
    const distance = moveDistance(destRow - sourceRow, destColumn - sourceColumn);
    if (!distance || board[sourceRow]?.[sourceColumn] !== seat || board[destRow]?.[destColumn] !== EMPTY) return null;
    if (distance === 2) board[sourceRow][sourceColumn] = EMPTY;
    board[destRow][destColumn] = seat;
    for (const [dy, dx] of NEIGHBOURS) {
      const row = board[destRow + dy];
      const column = destColumn + dx;
      if (row?.[column] === 1 - seat) row[column] = seat;
    }
    return {...findResult(board, seat), packet: Buffer.of(seat, ...packet)};
  },
};

export const createVirogridService = context => createTurnGameService(context, rules);
