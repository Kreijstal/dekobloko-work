import packets from './packets.js';

const {PacketBuilder} = packets;
export const RATING_KEY = 'funorb.turn-game-ratings';
const INITIAL_RATING = 1500;
const K_FACTOR = 32;
const MAX_RATING = 65535;
export const ARCANISTS_RATING = 1000;

function outcomes({wins = 0, draws = 0, losses = 0}) {
  return {wins, draws, losses};
}

function packRankingRow(packet, {rating, wins, draws, losses}) {
  // The client reads three 21-bit counters and a 17-bit rating, MSB first.
  const max = 0x1fffff;
  const counts = (BigInt(Math.min(wins, max)) << 43n)
    | (BigInt(Math.min(draws, max)) << 22n)
    | (BigInt(Math.min(losses, max)) << 1n);
  packet.u64(counts | BigInt(rating >>> 16)).u16(rating & 0xffff);
}

export function openTurnGameRatings(storage, accountNameForId, initial = INITIAL_RATING) {
  const unrated = Object.freeze({rating: initial, games: 0});
  let ratings = new Map(JSON.parse(storage.getItem(RATING_KEY)) ?? []);
  const get = player => ratings.get(String(player.playerId)) ?? unrated;

  function persist(players, previous, changes, results) {
    const next = new Map(ratings);
    for (const [seat, record] of previous.entries()) {
      const counts = outcomes(record);
      counts[results[seat]]++;
      next.set(String(players[seat].playerId), {
        rating: record.rating + changes[seat], games: record.games + 1, ...counts,
      });
    }
    // Update in memory only after all of the match outcomes are stored together.
    storage.setItem(RATING_KEY, JSON.stringify([...next]));
    ratings = next;
    return changes;
  }

  function transfer(first, second, score, k = K_FACTOR, originalGap = second - first) {
    const expected = 1 / (1 + 10 ** (originalGap / 400));
    const proposed = Math.round(k * (score - expected));
    const minimum = Math.max(-first, second - MAX_RATING);
    const maximum = Math.min(MAX_RATING - first, second);
    return Math.max(minimum, Math.min(proposed, maximum));
  }

  function record(players, winner) {
    const [first, second] = players.map(get);
    const score = winner === -1 ? 0.5 : winner === 0 ? 1 : 0;
    const change = transfer(first.rating, second.rating, score);
    return persist(players, [first, second], [change, -change],
      players.map((_, seat) => winner === -1 ? 'draws' : winner === seat ? 'wins' : 'losses'));
  }

  function recordPlacements(players, places = players.map((_, index) => index), drawn = false) {
    if (players.length === 2) {
      return record(players, places[0] === places[1] ? -1 : places[0] < places[1] ? 0 : 1);
    }
    const previous = players.map(get);
    const changes = players.map(() => 0);
    const opponents = places.map(place => places.filter(other => other !== place).length);
    // Equal placements share an outcome without transferring rating to each
    // other. Split K across opponents to keep different table sizes comparable.
    for (let first = 0; first < players.length; first++) {
      for (let second = first + 1; second < players.length; second++) {
        if (places[first] === places[second]) continue;
        const firstRating = previous[first].rating;
        const secondRating = previous[second].rating;
        const k = K_FACTOR / Math.max(opponents[first], opponents[second]);
        const score = places[first] < places[second] ? 1 : 0;
        const change = transfer(firstRating + changes[first], secondRating + changes[second],
          score, k, secondRating - firstRating);
        changes[first] += change;
        changes[second] -= change;
      }
    }
    const best = Math.min(...places);
    const leadingOutcome = drawn || !opponents[0] ? 'draws' : 'wins';
    const results = places.map(place => place === best ? leadingOutcome : 'losses');
    return persist(players, previous, changes, results);
  }

  function leaderboard(player, rowLimit) {
    const reply = new PacketBuilder().u8(0);
    if (!rowLimit || !ratings.size) return reply.u8(0).finish();
    const ownId = String(player.playerId);
    // Clients use row zero for the requesting account and sort the same
    // records into a rating table and a win-rate table.
    const rows = [];
    for (const [id, record] of ratings) {
      const name = accountNameForId(id);
      if (!name || !record.games) continue;
      const {wins, draws, losses} = outcomes(record);
      const played = wins + draws + losses;
      rows.push({id, name, rating: record.rating, wins, draws, losses, played,
        winRate: played ? Math.floor(1000 * wins / played) : 0});
    }
    if (!rows.length) return reply.u8(0).finish();
    const limit = Math.min(rowLimit, 127);
    const tie = (a, b) => b.played - a.played || a.name.localeCompare(b.name);
    const byRating = rows.slice().sort((a, b) => b.rating - a.rating || b.winRate - a.winRate || tie(a, b));
    const byWinRate = rows.sort((a, b) => b.winRate - a.winRate || b.rating - a.rating || tie(a, b));
    const others = [...new Set([...byRating.slice(0, limit), ...byWinRate.slice(0, limit)])]
      .filter(row => row.id !== ownId);
    const own = rows.find(row => row.id === ownId) ?? {rating: 0, wins: 0, draws: 0, losses: 0};
    reply.u8(1 + others.length);
    for (const row of others) reply.cstring(row.name);
    for (const row of [own, ...others]) packRankingRow(reply, row);
    return reply.finish();
  }

  return {get, record, recordPlacements, leaderboard};
}
