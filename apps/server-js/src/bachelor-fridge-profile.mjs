import {fridgeCatalog} from './bachelor-fridge-catalog.mjs';
export {fridgeCatalog};

function starter() {
  const stock = Array(50).fill(0);
  for (const id of [0, 28, 49, 16, 17, 6, 7, 24, 22, 19, 45, 14, 30, 21]) stock[id]++;
  const cells = Array(60).fill(null);
  cells[23] = 0;
  return {money: 500, tutorial: 0, cells, stock, live: [], freezer: Array(50).fill(null)};
}

export function starterCreature(id, key) {
  return {id, key, foods: [], mask: 1, moves: [0, 1, -1, -1, -1]};
}

export function encodeCreature(creature) {
  if (!creature) return Buffer.of(255);
  const {id, key, foods, mask, moves} = creature;
  const bytes = Buffer.alloc(20 + 2 * foods.length);
  bytes[0] = id;
  bytes.writeInt32BE(key, 1);
  bytes[6] = foods.length;
  bytes.set(foods.flat(), 7);
  bytes.writeUIntBE(mask, bytes.length - 13, 3);
  moves.forEach((move, i) => bytes.writeInt16BE(move, bytes.length - 10 + i * 2));
  return bytes;
}

function shelf(x, y) {
  return x < 6 && y < 10 && y % 2 === 1 && !(y === 7 && x < 2);
}

function fridge({cells, live}) {
  const grid = [];
  cells.forEach((food, i) => {
    const x = Math.floor(i / 10), y = i % 10;
    if (shelf(x, y)) grid.push(15, 1);
    else grid.push(4, 0);
    if (food === null) grid.push(255);
    else grid.push(food, x, y, 4, 0, 1);
  });
  return Buffer.concat([Buffer.of(...grid, 0, live.length), ...live.map(encodeCreature)]);
}

function inventory({stock}) {
  const pairs = stock.flatMap((quantity, id) => quantity ? [id, quantity] : []);
  return Buffer.of(pairs.length / 2, ...pairs);
}

function snapshot(profile, login) {
  const freezer = Buffer.concat(profile.freezer.map(encodeCreature));
  if (!login) return Buffer.concat([fridge(profile), inventory(profile), freezer]);
  // Profile v5 includes legacy stats before and after the fridge and a
  // separate unsigned short for dirt intensity after the tutorial stage.
  const header = Buffer.alloc(30);
  header[0] = 5;
  header.writeInt32BE(profile.money, 17);
  return Buffer.concat([header, fridge(profile), freezer, Buffer.alloc(7), inventory(profile),
    Buffer.alloc(102), Buffer.of(profile.tutorial, 0, 0)]);
}

function purchase(profile, data, catalog) {
  if (!data[0] || data.length !== 1 + data[0] * 2) return false;
  const stock = profile.stock.slice();
  let money = profile.money;
  for (let i = 1; i < data.length; i += 2) {
    const id = data[i], count = data[i + 1];
    if (!catalog[id] || !count || (stock[id] += count) > 255) return false;
    money -= count * catalog[id].price;
    if (money < 0) return false;
  }
  profile.stock = stock;
  profile.money = money;
  return true;
}

function feed(creature, food, catalog) {
  const {key, category} = catalog[food], {unlocks} = catalog[creature.id];
  const unlocked = i => creature.mask & (2 << i);
  for (const i of [1, 4, 7, 10]) {
    if (unlocked(i) || (unlocks[i] !== key && unlocks[i] !== category)) continue;
    const branch = (i + 2) / 3;
    if (branch >= 3 && creature.foods.length < branch - 2) return false;
    creature.foods.push([food, branch]);
    creature.mask |= 2 << i;
    return true;
  }
  const i = unlocks.findIndex((value, slot) => value === key && slot % 3 !== 1 && !unlocked(slot) &&
    (!slot || unlocked(3 * Math.floor((slot + 2) / 3) - 2)));
  if (i < 0) return false;
  creature.mask |= 2 << i;
  return true;
}

function changeCreature(profile, opcode, data, catalog) {
  const {live, freezer, cells} = profile;
  const offset = opcode === 91 ? 1 : 0;
  if (data.length < offset + 20 || data[offset] >= 50 || data[offset + 6] > 4) return false;
  const id = data[offset], key = data.readInt32BE(offset + 1);
  const end = offset + 20 + 2 * data[offset + 6];
  if (end > data.length) return false;
  const tail = data.subarray(end);
  // Only identify an owned creature by the echoed data. Never copy client
  // claims about its learned moves, appearance branches or unlock mask.
  const matches = c => c?.key === key && c.id === id;
  const index = live.findIndex(matches);
  const pet = live[index];
  if (opcode === 90 || opcode === 89) {
    const [food, x, y] = tail;
    if (tail.length !== (opcode === 90 ? 3 : 6) || !shelf(x, y) || cells[x * 10 + y] !== food) return false;
    if (opcode === 90) {
      if (key < 0 || food !== id || live.length >= 8 || [...live, ...freezer].some(c => c?.key === key)) return false;
      live.push(starterCreature(id, key));
    } else if (!pet || !feed(pet, food, catalog())) return false;
    cells[x * 10 + y] = null;
  } else if (opcode === 91 && !tail.length && live.length < 8 && matches(freezer[data[0]])) {
    live.push(freezer[data[0]]);
    freezer[data[0]] = null;
  } else if (opcode === 85 && pet && tail.length === 2 && freezer[tail[1]] === null) {
    freezer[tail[1]] = live.splice(index, 1)[0];
  } else if (opcode === 92 && pet && !tail.length) {
    live.splice(index, 1);
  } else if (opcode === 88 && tail.length === 7) {
    const target = pet ?? freezer.find(matches);
    if (!target) return false;
    const moves = Array.from(tail.subarray(2), n => n === 255 ? -1 : n);
    const used = moves.filter(n => n !== -1);
    if (new Set(used).size !== used.length || used.some(n => n > 14 || (n > 1 && !(target.mask & (1 << (n - 1)))))) return false;
    target.moves = moves;
  } else return false;
  return true;
}

export function createFridgeProfiles({storage, send}, directory) {
  let catalog;
  const getCatalog = () => catalog ??= fridgeCatalog(directory);
  const key = player => 'bachelorfridge.v5.' + player.playerId;
  const get = player => JSON.parse(storage.getItem(key(player))) ?? starter();
  return {
    get,
    serverLengths: {69: -2, 78: -2, 79: -2},
    clientLengths: {64: 0, 78: 0, 79: 0, 80: -2, 81: 3, 85: -2, 88: -2, 89: -2, 90: -2, 91: -2, 92: -2, 94: 1, 95: 0},
    handle(player, opcode, payload) {
      const profile = get(player);
      const data = Buffer.from(payload);
      const save = () => storage.setItem(key(player), JSON.stringify(profile));
      switch (opcode) {
        case 64: case 78:
          send(player, opcode === 64 ? 69 : 78, snapshot(profile, opcode === 64));
          break;
        case 79: case 95: break; // Mutations are already persisted individually.
        case 80: {
          const success = purchase(profile, data, getCatalog());
          if (success) save();
          send(player, 79, Buffer.concat([Buffer.of(Number(success)), inventory(profile)]));
          break;
        }
        case 81: {
          const [id, x, y] = data;
          if (!shelf(x, y) || !profile.stock[id] || profile.cells[x * 10 + y] !== null) break;
          profile.cells[x * 10 + y] = id;
          profile.stock[id]--;
          save();
          break;
        }
        case 85: case 88: case 89: case 90: case 91: case 92:
          if (changeCreature(profile, opcode, data, getCatalog)) save();
          break;
        case 94:
          if (data[0] > profile.tutorial && data[0] <= 13) {
            profile.tutorial = data[0];
            save();
          }
          break;
        default: return false;
      }
      return true;
    },
  };
}
