import {ARCANISTS_RATING, openTurnGameRatings, RATING_KEY} from '../../apps/server-js/src/turn-game-ratings.mjs';
import packets from '../../apps/server-js/src/packets.js';

// The built-in server shares a browser with every other game. Give each
// game's players and Computer AI their own ladder, separate from the gateway.
export function createLocalRatings(slug, storage, computer, notify) {
  const initial = slug === 'arcanistsmulti' ? ARCANISTS_RATING : undefined;
  const key = 'funorb.local-ratings.' + slug;
  function load() {
    try {
      const pairs = JSON.parse(storage?.getItem(key) ?? '[]');
      return new Map(pairs.filter(([, row]) => typeof row?.name === 'string'
        && Number.isInteger(row.rating) && row.rating >= 0 && row.rating <= 65535
        && [row.games, row.wins, row.draws, row.losses].every(n => Number.isSafeInteger(n) && n >= 0)));
    } catch {
      return new Map();
    }
  }

  function read(rows = load()) {
    return openTurnGameRatings({getItem: () => JSON.stringify([...rows])}, id => rows.get(id)?.name, initial);
  }

  function roster(player, inRoom = false) {
    const {rating, games} = read().get(player);
    const name = player.accountName.slice(0, 115);
    const details = {rating, rated_games: games, options: player.lobbyOptions};
    return inRoom ? packets.build_player_joined_room(player.playerId, name, details)
      : packets.build_lobby_player(player.playerId, name, rating, details);
  }

  function personal(player) {
    const {rating, games} = read().get(player);
    return new packets.PacketBuilder().u8(22).u16(rating).varint7(games).finish();
  }

  function begin(player, rated, refresh) {
    // Disconnecting a table disposes of the computer first. Ignore any
    // resulting walkover, as well as duplicate results and practice games.
    let pending = rated;
    const table = {
      getItem: k => k === RATING_KEY ? JSON.stringify([...load()]) : null,
      setItem(k, value) {
        if (!pending || k !== RATING_KEY) return;
        pending = false;
        const next = new Map(JSON.parse(value));
        const rows = load();
        const previous = read(rows).get(player).rating;
        for (const seat of [player, computer]) {
          const id = String(seat.playerId);
          rows.set(id, {...next.get(id), name: seat.accountName});
        }
        const {rating, games} = rows.get(String(player.playerId));
        try {
          storage.setItem(key, JSON.stringify([...rows]));
        } catch (error) {
          notify({saved: false});
          throw error;
        }
        notify({rating, games, delta: rating - previous, saved: true});
      },
    };
    return {
      storage: table, rated,
      result(winner) {
        if (!pending || ![-1, 0, 1].includes(winner)) return;
        try {
          openTurnGameRatings(table, undefined, initial).record([player, computer], winner);
          refresh();
        } catch (error) {
          console.error('Unable to save local game ratings', error.message);
        }
      },
      close() { pending = false; },
    };
  }
  return {begin, personal, roster, read};
}
