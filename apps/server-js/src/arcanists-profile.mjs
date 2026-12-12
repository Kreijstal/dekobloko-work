import packets from './packets.js';

const key = 'funorb.arcanists.progress';
const starter = Object.freeze({earned: 0, purchases: 0n, prestige: 0});
const initialSpells = [0, 2, 4, 6, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const flag = id => 1n << BigInt(id);

// Flame has only two purchases. Each later book has one unlock, five
// level-two spells and two level-three spells (LoadingTask.classifyLowBits).
export const wandCosts = Object.freeze(Array.from({length: 58}, (_, id) => [5, 2, 2, 2, 2, 2, 3, 3][(id + 6) % 8]));
const prestigeCost = wandCosts.reduce((sum, cost) => sum + cost, 0);

function buy(profile, id) {
  const {earned, purchases} = profile;
  if (id >= wandCosts.length || (purchases & flag(id))) return profile;
  const book = id - (id + 6) % 8;
  if (book >= 2 && book !== id && !(purchases & flag(book))) return profile;
  const spent = wandCosts.reduce((sum, cost, bit) => sum + (purchases & flag(bit) ? cost : 0), 0);
  if (spent + wandCosts[id] > earned) return profile;
  return {...profile, purchases: purchases | flag(id)};
}

function owns({purchases, prestige}, book, slot) {
  if (book === 0 || (book === 1 && slot < 10)) return true;
  if (book === 9) return prestige > 0;
  const base = 8 * book - 14;
  if (book > 1 && !(purchases & flag(base))) return false;
  if (slot >= 10) return Boolean(purchases & flag(base + slot - 4));
  return slot % 2 === 0 || Boolean(purchases & flag(base + (slot + 1) / 2));
}

export function arcanistsLoadout(bytes, profile = starter) {
  const result = bytes ? Buffer.from(bytes) : Buffer.alloc(34);
  // Four RGB triples, then body, head, two hands, hat and beard sprite indices.
  for (const [part, count] of [64, 64, 64, 64, 72, 64].entries()) {
    if (result[12 + part] >= count) result[12 + part] = 0;
  }
  const slots = result.subarray(18);
  const selected = new Set();
  const basic = Array(10).fill(0);
  // MenuScreen sorts spells by ID. A level-two spell needs its paired
  // level-one spell. Advanced spells outside Arcane need five basic slots.
  for (const id of bytes ? slots.sort() : []) {
    if (id >= 120 || selected.has(id)) continue;
    const book = Math.floor(id / 12), slot = id % 12;
    if (!owns(profile, book, slot)) continue;
    if (slot < 10) {
      if (slot % 2 && !selected.has(id - 1)) continue;
      basic[book]++;
    } else if (book && basic[book] < 5) continue;
    selected.add(id);
  }
  slots.fill(255).set(selected.size ? [...selected] : initialSpells);
  return result;
}

export function createArcanistsProfiles({storage, send}) {
  const saved = JSON.parse(storage.getItem(key)) ?? [];
  let profiles = new Map(saved.map(([id, p]) => [id, {...p, purchases: BigInt(p.purchases)}]));
  const loadouts = new WeakMap();
  const get = player => profiles.get(String(player.playerId)) ?? starter;

  function report(player) {
    const {earned, purchases, prestige} = get(player);
    send(player, 74, new packets.PacketBuilder().u16(earned).u64(purchases).u8(prestige).finish());
  }

  function save(changes) {
    const next = new Map(profiles);
    for (const [player, profile] of changes) next.set(String(player.playerId), profile);
    try {
      storage.setItem(key, JSON.stringify([...next], (_, value) => typeof value === 'bigint' ? String(value) : value));
      profiles = next;
    } catch (error) {
      console.error('Unable to persist Arcanists progress:', error.message);
    }
    for (const [player] of changes) report(player);
  }

  return {
    clientLengths: {64: 34, 65: 0, 66: 1, 68: 0},
    serverLengths: {74: 11},
    get,
    loadout: player => arcanistsLoadout(loadouts.get(player), get(player)),
    award(players, awards, resignations) {
      const changes = [];
      for (const [seat, player] of players.entries()) {
        if ((resignations & (1 << seat)) || !awards[seat]) continue;
        const profile = get(player);
        changes.push([player, {...profile, earned: Math.min(65535, profile.earned + awards[seat])}]);
      }
      if (changes.length) save(changes);
    },
    handle(player, opcode, payload) {
      if (opcode === 64) {
        // Recheck ownership at match start, including after a prestige reset.
        loadouts.set(player, Buffer.from(payload));
        return true;
      }
      if (![65, 66, 68].includes(opcode)) return false;
      const profile = get(player);
      let next = profile;
      if (opcode === 66) next = buy(profile, payload[0]);
      if (opcode === 68 && profile.earned >= prestigeCost && profile.prestige < 10) {
        next = {...starter, prestige: profile.prestige + 1};
      }
      if (next === profile) report(player);
      else save([[player, next]]);
      return true;
    },
  };
}
