import {accountRecordCrc} from '../../launcher/browser-loader/escape-account-service.mjs';
import packets from './packets.js';

// The client submissions use the board from their ranking query and its
// 16-bit complement.
const BOARDS = new Map([
  ['36cardtrick', [7, 8]],
  ['aceofskies', [0, 1]],
  ['bouncedown', [13]],
  ['confined', [0, 1]],
  ['crazycrystals', [0, 1]],
  ['drphlogistonsavestheearth', [21]],
  ['fleacircus', [40]],
  ['geoblox', [22]],
  ['holdtheline', [32, 33, 34, 35]],
  ['hostilespawn_vengeance', [1, 3]],
  ['lexicominos', [9]],
  ['minerdisturbance', [6, 7]],
  ['monkeypuzzle2', [41]],
  ['orbdefence', [0, 1, 2, 3, 4, 5]],
  ['pixelate', [0]],
  ['pool', [0, 1]],
  ['solknight', [15]],
  ['starcannon', [1]],
  ['stellarshard', [5]],
  ['sumoblitz', [0, 1]],
  ['terraphoenix', [23]],
  ['tombracer', [0, 1, 2, 3, 4, 5, 6, 7, 8]],
  ['torchallenge', [31]],
  ['torquing', [11]],
  ['trackcontroller', [10]],
  ['transmogrify', [29]],
  ['vertigo2', [0]],
  ['wizardrun', [2]],
  ['zombiedawn', [42, 43]],
]);

export function createCatalogHighscores({game, storage, send, legacyScores}) {
  const boards = BOARDS.get(game.internalName);
  if (!boards) return null;
  const splits = game.internalName === 'holdtheline';
  // Hold the Line sends its race total and four split times.
  // Sumoblitz sends both score and elapsed ticks to match the latest result.
  const scoreWords = splits ? 5 : game.internalName === 'sumoblitz' ? 2 : 1;
  // Pool sends the negated time, so descending scores still put the fastest run first.
  const timed = game.internalName === 'pool';
  const crcOffset = 24 + 4 * scoreWords;

  function validValues(values) {
    const [total, ...times] = values;
    if (splits) return times.every(time => time > 0) && total === -times.reduce((sum, time) => sum + time, 0)
      && total > -0x80000000;
    if (timed) return total <= 0 && total > -0x80000000;
    return values.every(value => value >= 0);
  }

  function load(board, player) {
    const key = `funorb.highscores.${game.internalName}.${board}`;
    const data = JSON.parse(storage.getItem(key)) ?? {nextId: '1', best: []};
    const best = new Map(data.best.map(([account, {name, id, score, values}]) =>
      [account, {name, id, values: values ?? [score]}]));
    let nextId = BigInt(data.nextId);
    // Browser versions before per-board storage kept raw unsigned words in
    // the local account history. Import only this player's matching board.
    const account = String(player.playerId);
    if (legacyScores && !best.has(account)) {
      let top;
      for (const entry of legacyScores(player)) {
        if (entry?.variant !== board || !Array.isArray(entry.values) || entry.values.length !== scoreWords) continue;
        const values = entry.values.map(value => value | 0);
        if (validValues(values) && (!top || values[0] > top[0])) top = values;
      }
      if (top) {
        best.set(account, {name: player.accountName, values: top, id: String(nextId++)});
        storage.setItem(key, JSON.stringify({nextId: String(nextId), best: [...best]}));
      }
    }
    return {key, nextId, best};
  }

  function submit(player, payload, board) {
    const submissionId = payload.readUInt16BE(1);
    let resultId = 0n;
    if (payload.length === crcOffset + 4 && payload[23] === scoreWords &&
        payload.readUInt16BE(5) === (board ^ 65535) &&
        accountRecordCrc(payload.subarray(0, crcOffset)) === payload.readUInt32BE(crcOffset)) {
      const values = Array.from({length: scoreWords}, (_, column) => payload.readInt32BE(24 + column * 4));
      if (validValues(values)) {
        const {key, nextId, best} = load(board, player);
        const account = player.playerId.toString();
        const previous = best.get(account);
        if (previous && values.every((value, column) => value === previous.values[column])) {
          resultId = BigInt(previous.id);
        } else if (!previous || values[0] > previous.values[0]) {
          best.set(account, {name: player.accountName, values, id: nextId.toString()});
          storage.setItem(key, JSON.stringify({nextId: (nextId + 1n).toString(), best: [...best]}));
          resultId = nextId;
        }
      }
    }
    send(player, 2, packets.build_achievement_ack(submissionId, resultId));
  }

  function query(player, board, rowLimit) {
    const {best} = load(board, player);
    const account = player.playerId.toString();
    // The client uses index 0 for itself and reads up to 255 names/rows. It
    // keeps a personal pane even if the user's entry is below the first page.
    const leaders = [...best].sort(([, a], [, b]) => b.values[0] - a.values[0] || Number(BigInt(a.id) - BigInt(b.id)))
      .slice(0, Math.min(rowLimit, 254));
    if (rowLimit && best.has(account) && !leaders.some(([key]) => key === account)) {
      leaders.push([account, best.get(account)]);
    }
    const columns = [];
    const entries = leaders.map(([key, result]) => {
      const column = key === account ? 0 : columns.push([result.name]);
      return [column, BigInt(result.id), result.values];
    });
    send(player, 2, packets.build_hiscore_table(board, entries, {columns, vcols: scoreWords}));
  }

  return {
    handle(player, opcode, bytes) {
      if (opcode !== 3) return false;
      const payload = Buffer.from(bytes);
      if (payload.length === 6 && payload[0] === 5 && payload[1] === 0 && payload[5] === scoreWords) {
        const board = payload.readUInt16BE(2);
        if (!boards.includes(board)) return false;
        query(player, board, payload[4]);
        return true;
      }
      if (payload.length >= 5 && payload[0] === 1) {
        const board = payload.readUInt16BE(3);
        if (!boards.includes(board)) return false;
        submit(player, payload, board);
        return true;
      }
      return false;
    },
  };
}
