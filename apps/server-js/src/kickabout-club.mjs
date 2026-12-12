import {encode_base37} from './base37.js';
import packets from './packets.js';

// java.util.Random.nextInt followed by Kickabout's bounded integer helper.
// The client uses all 32 bits and a signed floor modulus for non-powers of two.
function squadRandom(seed) {
  const multiplier = 0x5deece66dn;
  let state = BigInt.asUintN(48, seed ^ multiplier);
  return limit => {
    let value;
    do {
      state = BigInt.asUintN(48, multiplier * state + 11n);
      value = Number(state >> 16n) | 0;
      if (!(limit & (limit - 1))) return Math.floor((value >>> 0) * limit / 0x100000000);
    } while (value >= 0x80000000 - 0x100000000 % limit);
    return ((value % limit) + limit) % limit;
  };
}

// TrinketCatalog in wire ID order. The first four entries are empty sockets.
// Each entry holds the socket shape and purchase price.
const trinkets = [
  [0, 0], [1, 0], [2, 0], [3, 0], [0, 100], [0, 250], [0, 50], [0, 200],
  [0, 50], [0, 200], [0, 100], [0, 250], [0, 50], [0, 200], [0, 50], [0, 200],
  [0, 100], [0, 250], [0, 50], [0, 200], [0, 50], [0, 200], [0, 500], [0, 500],
  [0, 1000], [0, 1000], [0, 1000], [1, 5000], [1, 9500], [1, 4000], [1, 8000], [1, 8500],
  [1, 4000], [1, 8000], [1, 8500], [1, 5000], [1, 9500], [1, 4000], [1, 8000], [1, 8500],
  [1, 4000], [1, 8000], [1, 8500], [1, 5000], [1, 9500], [1, 4000], [1, 8000], [1, 8500],
  [1, 4000], [1, 8000], [1, 8500], [1, 10000], [1, 15000], [1, 10000], [1, 15000], [1, 10000],
  [1, 10000], [1, 15000], [1, 20000], [2, 19000], [2, 17000], [2, 25000], [2, 30000], [2, 17000],
  [2, 25000], [2, 30000], [2, 19000], [2, 17000], [2, 25000], [2, 30000], [2, 17000], [2, 25000],
  [2, 30000], [2, 19000], [2, 17000], [2, 25000], [2, 30000], [2, 17000], [2, 25000], [2, 30000],
  [2, 20000], [2, 30000], [2, 20000], [2, 30000], [2, 40000], [2, 20000], [2, 25000], [3, 30000],
  [3, 20000], [3, 30000], [3, 30000], [3, 50000], [3, 50000], [3, 50000], [0, 5000], [1, 30000],
  [1, 30000], [1, 25000], [1, 25000], [2, 30000], [2, 30000], [2, 20000], [2, 30000], [2, 30000],
  [2, 20000], [2, 20000], [1, 20000], [0, 0], [1, 0], [2, 0], [3, 0],
];
const socketValues = [100, 500, 1000, 2500];
const surnameCounts = [56, 43, 49, 50];
const leagueStats = [10, 20, 40, 50, 60, 70, 80];
const ordinaryWeights = [null, null, [50, 50], [30, 70], [20, 50, 30], [10, 30, 60], [0, 20, 80]];
const specialistWeights = [null, null, null, [0, 40, 60], [0, 30, 60, 10], [0, 20, 60, 20], [0, 0, 70, 30]];

function playerName(next, role) {
  return {initial: next(115), surname: 1 + next(surnameCounts[role])};
}

function appearance(next) {
  return (next(5) << 8) | (next(3) << 4) | next(3);
}

function starterClub(seed) {
  const next = squadRandom(seed);
  const formation = next(3);
  const kit = next(3), primary = 16 + next(16), secondary = next(16);
  const squad = Array(9).fill(null);
  const roles = [0, formation === 0 ? 0 : 3, formation === 2 ? 1 : 3, 1];
  for (const [slot, role] of roles.entries()) {
    squad[slot] = {role, ...playerName(next, role), power: 6 + next(10), tackle: 6 + next(10),
      speed: 6 + next(10), appearance: appearance(next), experience: 0, gear: [0]};
  }
  return {kit, primary, secondary, squad, order: [0, 1, 2, 3, 4, 5, 6, 7, 8], money: 500,
    league: 0, pitches: 0x111, pitch: 0, shop: Array(80).fill(0), flags: 0};
}

function drawSocket(next, weights) {
  let roll = next(100);
  // WelcomeDialog uses an inclusive threshold, including when a weight is zero.
  for (const [shape, weight] of weights.entries()) {
    if (roll <= weight) return shape;
    roll -= weight;
  }
}

// Every slot has an independent 4-bit counter. The original client rotates
// the 64-bit seed after mixing in each of the three offer coordinates.
function shopPlayer(seed, league, slot, count) {
  for (const input of [league + 2, slot + 1, (count & 15) + 1]) {
    seed ^= BigInt(input);
    seed = BigInt.asUintN(64, (seed << 4n) | (seed >> 60n));
  }
  const next = squadRandom(seed);
  const role = [0, 1, 3, 2][Math.floor(slot / (league < 3 ? 3 : 2))];
  const split = 40 + next(4) * 10;
  const base = leagueStats[league] + next(league === 0 ? 6 : 11);
  const scale = percent => Math.min(80, Math.floor(base * percent / 100));
  const stats = {};
  const gear = [];
  if (role === 2) {
    for (const stat of ['tackle', 'speed', 'power']) stats[stat] = scale(60 + next(3) * 10);
    gear.push(3);
    const extras = Number(league >= 5) + Number(next(2) === 0);
    for (let i = 0; i < extras; i++) gear.push(drawSocket(next, specialistWeights[league]));
  } else {
    const main = scale(100), first = scale(split), second = scale(100 - split);
    stats.tackle = role === 0 ? main : role === 1 ? second : first;
    stats.speed = role === 3 ? main : first;
    stats.power = role === 1 ? main : second;
    const slots = league >= 4 && next(2) === 0 ? 2 : 1;
    for (let i = 0; i < slots; i++) gear.push(league < 2 ? 0 : drawSocket(next, ordinaryWeights[league]));
  }
  return {role, ...stats, gear, ...playerName(next, role), appearance: appearance(next), experience: 0};
}

function playerValue({power, speed, tackle, gear}) {
  const score = Math.floor((5 * Math.max(power, speed, tackle) + power + speed + tackle) / 8);
  if (score < 15) return gear.reduce((sum, id) => sum + (trinkets[id][1] >> 1), 0);
  let value = 10 + ((452 * (score - 15) ** 2) >> 5);
  for (const id of gear) {
    const [shape, cost] = trinkets[id];
    value += socketValues[shape] + (cost >> 2);
  }
  return value;
}

export function loadClub(name, saved) {
  return {...starterClub(encode_base37(name)), ...saved};
}

export function playerStats(player) {
  if (!player) return Buffer.alloc(13);
  const {role, appearance, initial, surname, power, speed, tackle, experience, gear} = player;
  const packet = new packets.PacketBuilder().u8(0).u8(role + 1).u16(appearance).u8(initial).u8(surname)
    .u8(power).u8(speed).u8(tackle).u8(experience);
  for (let i = 0; i < 3; i++) packet.u8((gear[i] ?? -1) + 1);
  return Buffer.from(packet.finish());
}

// ClubState.readFromPacket version 4, followed by three feature flags.
// Older saves contain just the settings that override the generated club.
export function kickaboutClub(name, saved = {}) {
  const seed = encode_base37(name);
  const {music = 255, sound = 255, options = 7, hints = 0, money, pitches, pitch, order, squad, shop,
    kit, primary, secondary, league, flags} = {...starterClub(seed), ...saved};
  const mask = squad.reduce((bits, player, slot) => player ? bits | (1 << slot) : bits, 0);
  const packet = new packets.PacketBuilder().u64(seed).u8(0).u32(-1).u32(money)
    .u8(sound).u8(music).u32(hints).u8(options)
    .u24(0).u24(0).u8(league).u8(0).u16(0).u32(0)
    .u8(kit).u8(primary).u8(secondary).u16(pitches).u8(pitch).u16(mask);
  for (const player of squad) if (player) packet.raw(playerStats(player));
  packet.raw(Buffer.from(order)).u8(0).u8(0); // No auction history or active listings.
  for (let i = 0; i < 80; i += 2) packet.u8(shop[i] | (shop[i + 1] << 4));
  return packet.raw(Buffer.alloc(28)).u32(flags).raw(Buffer.alloc(12)).u8(0).u8(0).u32(0).u8(0).finish();
}

function recruit(club, seed, league, slot) {
  if (!(league >= 0 && league <= club.league && slot < 8)) return false;
  const target = club.order.find(index => !club.squad[index]);
  if (target === undefined) return false;
  // The first eight counters are reserved for the moderator-only shop.
  const index = (league + 1) * 8 + slot;
  const player = shopPlayer(seed, league, slot, club.shop[index]);
  const cost = playerValue(player);
  if (cost > club.money) return false;
  club.money -= cost;
  club.squad[target] = player;
  club.shop[index] = (club.shop[index] + 1) & 15;
  return true;
}

function equip(club, slot, socket, id) {
  const gear = club.squad[slot]?.gear;
  if (!gear || !(socket < gear.length) || !trinkets[id]) return false;
  const [shape, price] = trinkets[id];
  if (trinkets[gear[socket]][0] !== shape || club.money < price) return false;
  // Both Pumpkin trinkets require the club’s Halloween unlock.
  if ((id === 105 || id === 106) && !(club.flags & 1)) return false;
  club.money -= price;
  gear[socket] = id;
  return true;
}

const kitAchievements = [27, 22, 24, 28, 17, 31, 25];
const pitchPrices = [0, 500, 4000, 10000];

// ManagerAction.writeToPacket writes one version byte and a type-specific
// argument count. Apply the whole batch to a copy before committing it.
export function editClub(name, previous, payload, achievements = []) {
  const seed = encode_base37(name);
  const club = {...starterClub(seed), ...structuredClone(previous)};
  let pos = 1;
  for (let i = 0; i < payload[0]; i++) {
    if (payload[pos++] !== 1) return null;
    const type = payload[pos++];
    if (type === 0) {
      if (!recruit(club, seed, payload[pos++] - 1, payload[pos++])) return null;
    } else if (type === 1) {
      const slot = payload[pos++];
      if (!club.squad[slot]) return null;
      const value = playerValue(club.squad[slot]);
      club.money += value ? Math.max(1, Math.floor(value / 10)) : 0;
      club.squad[slot] = null;
    } else if (type === 2) {
      if (!equip(club, payload[pos++], payload[pos++], payload[pos++])) return null;
    } else if (type === 3) {
      const player = club.squad[payload[pos++]];
      const stat = ['power', 'speed', 'tackle'][payload[pos++]];
      if (!player || !stat || player.experience < 100 || player[stat] >= 100) return null;
      player[stat]++;
      player.experience -= 100;
    } else if (type === 4) {
      const kit = payload[pos++];
      if (!(kit < 3 || (kit < 10 && achievements.includes(kitAchievements[kit - 3])))) return null;
      club.kit = kit;
    } else if (type === 5 || type === 6) {
      const color = payload[pos++];
      if (!(color < 32)) return null;
      club[type === 5 ? 'primary' : 'secondary'] = color;
    } else if (type === 7 || type === 8) {
      const surface = payload[pos++], tier = payload[pos++];
      if (!(surface < 3 && tier < 4)) return null;
      const flag = 1 << (surface * 4 + tier);
      const owned = club.pitches;
      if (type === 7) {
        const money = club.money;
        if (!tier || (owned & flag) || !(owned & (flag >> 1)) || money < pitchPrices[tier]) return null;
        club.money = money - pitchPrices[tier];
        club.pitches = owned | flag;
      } else if (!(owned & flag)) return null;
      club.pitch = (tier << 4) | surface;
    } else if (type === 9) {
      const order = [...payload.subarray(pos, pos + 9)];
      if (new Set(order).size !== 9 || order.some(slot => slot >= 9)) return null;
      club.order = order;
      pos += 9;
    } else return null;
  }
  return pos === payload.length ? club : null;
}
