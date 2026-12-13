import {Chess} from 'chess.js';
import packets from './packets.js';
import {createTurnGameService, DRAW, PLAYING} from './turn-game-service.mjs';

const {PacketBuilder} = packets;
const PROMOTIONS = ['', undefined, 'n', 'b', 'r', 'q'];
const square = index => 'abcdefgh'[index % 8] + (1 + (index >> 3));

const rules = {
  clockTicks: [180000, 150000, 120000, 90000, 60000, 30000, 15000],
  defaultTimeControl: 3,
  firstClockOffset: 400,
  clockLength: 7,
  moveLength: 5,
  moveReplyLength: 5,
  resignOpcode: 59,
  drawOpcode: 60,
  rematchOpcode: 61,
  createBoard: () => ({chess: new Chess(), moves: []}),
  startPacket({match, options: [timeControl], rated}, seat, replay) {
    const packet = new PacketBuilder().u8(timeControl).u8(rated ? 1 : 0).u8(2).i8(seat);
    for (const player of match.seats) packet.jagex_string(player.accountName);
    packet.u8(match.starter).u8(replay ? 1 : 0);
    if (replay) {
      // ChessBoardState v3 snapshot carries move history and both clocks.
      const {moves} = match.board;
      packet.u8(3).u16(moves.length).u64(0).u64(0).i8(PLAYING);
      for (const move of moves) for (const value of move) packet.u8(value);
    }
    return packet.finish();
  },
  clockPacket(match, seat, ticks) {
    return new PacketBuilder().u16(seat).u8(match.token).u32(ticks).finish();
  },
  applyMove({chess, moves}, seat, packet) {
    const from = packet.readUInt16BE(0);
    const to = packet.readUInt16BE(2);
    const promotion = PROMOTIONS[packet[4]];
    if (from > 63 || to > 63 || promotion === undefined) return null;
    const move = chess.moves({square: square(from), verbose: true})
      .find(candidate => candidate.to === square(to) && (candidate.promotion ?? '') === promotion);
    if (!move) return null;
    chess.move(move);
    moves.push([from, to, packet[4]]);
    return {packet, winner: chess.isCheckmate() ? seat : chess.isDraw() ? DRAW : PLAYING};
  },
};

export const createChessService = context => createTurnGameService(context, rules);
