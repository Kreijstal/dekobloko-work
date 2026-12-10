import {readFileSync} from 'node:fs';
import path from 'node:path';
import crypto from './crypto.js';
import js5 from './js5.js';

const SYSTEMS_PER_PLAYER = [32, 24, 16, 12, 10];
const HEX_ROW_HEIGHT = 150 / Math.cos(Math.PI / 6);
const HEX_Y_OFFSET = Math.trunc(100 / Math.cos(Math.PI / 6));
const SOL_TILES = [
  '00011111100',
  '00111011100',
  '00110110110',
  '01010101010',
  '01111111111',
  '11001110011',
  '01111111111',
  '01010101010',
  '00110110110',
  '00111011100',
  '00011111100',
].join('');
const SOL_CAPITALS = [[0, 72], [0, 39, 67], [0, 5, 72, 67], [0, 5, 39, 72, 67, 33]];
export const SOL_SYSTEM = 36;

export function shatteredRandom(seed) {
  const cipher = new crypto.IsaacCipher([seed & 0xffff, seed < 0 ? 0xffff : 0]);
  function next() { return cipher.next() | 0; }
  function below(limit) {
    if ((limit & (limit - 1)) === 0) return Math.floor((next() >>> 0) * limit / 0x100000000);
    const threshold = 0x80000000 - 0x100000000 % limit;
    let value;
    do { value = next(); } while (value >= threshold);
    return (value % limit + limit) % limit;
  }
  return {next, below};
}

export function loadShatteredNameCount(directory) {
  // Archive 12 group 0 has starnames.txt followed by the game text.
  const group = Buffer.from(js5._decompress(readFileSync(path.join(directory, '12-0.bin'))));
  const chunks = group.at(-1);
  const start = group.length - 1 - chunks * 8;
  if (!chunks || start < 0) throw new Error('Invalid Shattered Plans text archive');
  const names = [];
  let position = 0;
  for (let table = start; table < group.length - 1; table += 8) {
    const nameLength = group.readInt32BE(table);
    const textLength = nameLength + group.readInt32BE(table + 4);
    if (nameLength < 0 || textLength < 0 || position + nameLength + textLength > start) {
      throw new Error('Invalid Shattered Plans text archive chunk');
    }
    names.push(group.subarray(position, position + nameLength));
    position += nameLength + textLength;
  }
  if (position !== start) throw new Error('Invalid Shattered Plans text archive size');
  return Buffer.concat(names).toString('latin1').split('\n').length;
}

function distances(systems, start) {
  const result = Array(systems.length).fill(Infinity);
  result[start] = 0;
  const pending = [start];
  for (const id of pending) {
    for (const neighbor of systems[id].neighbors) {
      if (result[neighbor] !== Infinity) continue;
      result[neighbor] = result[id] + 1;
      pending.push(neighbor);
    }
  }
  return result;
}

function connectSystems(systems) {
  const edges = [];
  for (const a of systems) {
    for (let other = a.id + 1; other < systems.length; other++) {
      const b = systems[other];
      const separation = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      edges.push({a: a.id, b: b.id, separation});
    }
  }
  edges.sort((a, b) => a.separation - b.separation);
  const component = systems.map(system => system.id);
  for (const {a, b, separation} of edges) {
    const left = component[a];
    const right = component[b];
    if (left === right && separation > 201 ** 2) continue;
    systems[a].neighbors.push(b);
    systems[b].neighbors.push(a);
    if (left !== right) {
      for (const system of systems) if (component[system.id] === right) component[system.id] = left;
    }
  }
  // The client rebuilds neighbor lists by reading each edge once in index order.
  for (const system of systems) system.neighbors.sort((a, b) => a - b);
}

function makeSystem(id, tile, rows) {
  const row = Math.trunc(tile / rows);
  return {id, x: (tile % rows) * 200 + (row & 1 ? 200 : 100), y: Math.trunc(HEX_ROW_HEIGHT * row) + HEX_Y_OFFSET,
    resources: [0, 0, 0, 0], neighbors: [], owner: -1, lastOwner: -1, garrison: 0, type: 0, score: 0, net: false};
}

function mapData(seed, rows, systems, capitals) {
  const height = Math.floor(rows / 2) * 2 * HEX_ROW_HEIGHT + (rows & 1 ? HEX_ROW_HEIGHT : HEX_ROW_HEIGHT / 3);
  return {seed, width: rows * 200 + 100, height: Math.trunc(height), systems, capitals};
}

function mapRandom(seed, nameCount) {
  const random = shatteredRandom(seed);
  // Name shuffling consumes these rolls before the client places the stars.
  for (let i = 1; i < nameCount; i++) random.below(nameCount - i);
  return random;
}

function seededSystems(rows, count, random, empty = new Set()) {
  while (rows ** 2 - empty.size > count) empty.add(random.below(rows ** 2));
  const systems = [];
  for (let tile = 0; tile < rows ** 2; tile++) {
    if (!empty.has(tile)) systems.push(makeSystem(systems.length, tile, rows));
  }
  return systems;
}

function distributeStartingResources(systems, capitals, random, first, limit, minimum, extra) {
  for (const capital of capitals) {
    const remaining = Array(4).fill(minimum);
    for (let i = 0; i < extra; i++) remaining[random.below(4)]++;
    const hops = distances(systems, capital);
    const nearby = [...systems].sort((a, b) => hops[a.id] - hops[b.id]).slice(0, limit);
    for (const {resources} of nearby.slice(1)) {
      for (let type = 0; type < 4; type++) remaining[type] -= Math.min(remaining[type], resources[type]);
    }
    for (const {resources} of nearby.slice(first)) {
      if (resources.some(Boolean)) continue;
      if (!remaining.some(Boolean)) return false;
      let type;
      do { type = random.below(4); } while (!remaining[type]);
      resources[type]++;
      remaining[type]--;
    }
    for (let total = remaining.reduce((sum, amount) => sum + amount, 0); total > 0; total--) {
      const start = Math.max(1, first);
      const {resources} = nearby[start + random.below(limit - start)];
      let type = random.below(4);
      if (random.below(2)) while (!resources[type]) type = random.below(4);
      while (!remaining[type]) type = random.below(4);
      resources[type]++;
      remaining[type]--;
    }
  }
  return true;
}

function populateSeededSystems(systems, capitals, objectives, random) {
  for (const id of capitals) {
    const system = systems[id];
    system.score = 3;
    system.resources.fill(2);
    for (let i = 0; i < 2; i++) system.resources[random.below(4)]++;
  }
  if (!distributeStartingResources(systems, capitals, random, 0, 4, 1, 2) ||
      !distributeStartingResources(systems, capitals, random, 4, 12, 4, 4)) return false;
  for (const id of objectives) {
    const system = systems[id];
    system.score = 2;
    system.resources.fill(1);
    for (let i = 0; i < 2; i++) system.resources[random.below(4)]++;
  }
  // Roll thresholds and yields for an otherwise unassigned system.
  const yields = [[2, 3, 1, 1], [3, 4, 1], [5, 5], [9, 2, 1, 1], [12, 3, 1],
    [15, 4], [25, 2, 1], [30, 3], [45, 1, 1], [50, 2], [100, 1]];
  for (const {resources} of systems) {
    if (resources.some(Boolean)) continue;
    const roll = random.below(100);
    const first = random.below(4);
    let second = random.below(3);
    if (second === first) second = 3;
    let third = random.below(2);
    if (third === first || third === second) third = first === 2 || second === 2 ? 3 : 2;
    const [, ...amounts] = yields.find(([threshold]) => roll < threshold);
    for (const [index, amount] of amounts.entries()) resources[[first, second, third][index]] = amount;
  }
  for (const system of systems) {
    const total = system.resources.reduce((sum, amount) => sum + amount, 0);
    system.garrison = system.score === 3 ? 20 : total - 1 + random.below(total + 1);
  }
  for (const system of systems) {
    const [metal, biomass, energy, exotics] = system.resources;
    if (system.resources.every(Boolean)) {
      system.type = 1;
      continue;
    }
    const weights = [3 * (metal + exotics), 4 * biomass, 4 * exotics, 4 * energy,
      2 * (energy + exotics + biomass), 4 * metal];
    let roll = random.below(weights.reduce((sum, weight) => sum + weight, 0));
    system.type = weights.findIndex(weight => (roll -= weight) < 0);
  }
  return true;
}

function assignCapitals(systems, capitals) {
  return [...capitals].sort((a, b) => a - b).map((id, seat) => {
    systems[id].owner = systems[id].lastOwner = seat;
    return id;
  });
}

function createSolMap(seed, playerCount, nameCount) {
  const rows = 11;
  const systems = [];
  for (const [tile, occupied] of [...SOL_TILES].entries()) {
    if (occupied === '1') systems.push(makeSystem(systems.length, tile, rows));
  }
  const random = mapRandom(seed, nameCount);
  connectSystems(systems);
  const skippedCapital = playerCount === 5 ? random.below(6) : -1;
  const capitals = SOL_CAPITALS[Math.min(playerCount, 5) - 2].filter((_, index) => index !== skippedCapital);
  if (!populateSeededSystems(systems, capitals, [SOL_SYSTEM], random)) return null;
  return mapData(seed, rows, systems, assignCapitals(systems, capitals));
}

function possibleWormholes(systems, origin) {
  // Clip each bisector to the shared Voronoi boundary. The original client
  // uses float32 intersection parameters and visits longer candidates first.
  const candidates = systems.filter(star => star !== origin).map(star => {
    const dx = star.x - origin.x, dy = star.y - origin.y;
    return {star, dx, dy, distance: Math.round(Math.hypot(dx, dy)), low: -10000, high: 10000};
  });
  for (const [index, a] of candidates.entries()) {
    for (let i = index + 1; i < candidates.length; i++) {
      const b = candidates[i];
      const cross = a.dx * b.dy - a.dy * b.dx;
      if (cross === 0) {
        if ((a.dx < 0) === (b.dx < 0) && (a.dy > 0) === (b.dy > 0)) {
          const farther = b.distance < a.distance ? a : b;
          farther.low = 10000;
          farther.high = -10000;
        }
        continue;
      }
      const x = (b.dx - a.dx) / 2, y = (b.dy - a.dy) / 2;
      const ta = Math.fround((-x * b.dx - y * b.dy) / cross);
      const tb = Math.fround((-x * a.dx - y * a.dy) / cross);
      if (cross < 0) {
        a.high = Math.min(a.high, ta);
        b.low = Math.max(b.low, tb);
      } else {
        a.low = Math.max(a.low, ta);
        b.high = Math.min(b.high, tb);
      }
    }
  }
  return candidates.filter(({low, high}) => low < high)
    .sort((a, b) => b.distance - a.distance || b.star.id - a.star.id).map(({star}) => star);
}

function clearLink(a, b, tiles, rows, tileOf) {
  let start = Math.min(tileOf[a.id], tileOf[b.id]);
  let end = Math.max(tileOf[a.id], tileOf[b.id]);
  const offset = (Math.trunc(end / rows) - Math.trunc(start / rows)) * rows;
  if (offset && end < start + offset) [start, end] = [end - offset, start + offset];
  for (let tile = start + 1; tile < end; tile++) {
    const star = tiles[tile];
    if (!star || star === a || star === b) continue;
    if (star.x - HEX_Y_OFFSET > Math.max(a.x, b.x) || star.x + HEX_Y_OFFSET < Math.min(a.x, b.x)) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    const clearance = dx === 0 ? star.x - a.x : dy === 0 ? star.y - a.y
      : Math.trunc(((star.x - a.x) * dy - (star.y - a.y) * dx) / Math.hypot(dx, dy));
    if (clearance <= HEX_Y_OFFSET) return false;
  }
  return true;
}

function connectDerelictSystems(systems, rows, random) {
  const tiles = Array(rows ** 2);
  const tileOf = systems.map(system => {
    const row = Math.round((system.y - HEX_Y_OFFSET) / HEX_ROW_HEIGHT);
    const tile = row * rows + (system.x - (row & 1 ? 200 : 100)) / 200;
    tiles[tile] = system;
    return tile;
  });
  for (const a of systems) {
    for (const b of systems.slice(a.id + 1)) {
      if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 > 201 ** 2) continue;
      a.neighbors.push(b.id);
      b.neighbors.push(a.id);
    }
  }
  const component = systems.map(() => -1);
  let count = 0;
  for (const system of systems) {
    if (component[system.id] !== -1) continue;
    for (const [id, distance] of distances(systems, system.id).entries()) {
      if (distance !== Infinity) component[id] = count;
    }
    count++;
  }
  const candidates = new Map();
  for (let from = 0; from < count; from++) {
    for (let to = from + 1; to < count; to++) {
      const offset = random.below(systems.length);
      for (let i = 0; i < systems.length; i++) {
        const source = systems[(offset + i) % systems.length];
        if (component[source.id] !== from) continue;
        if (!candidates.has(source.id)) candidates.set(source.id, possibleWormholes(systems, source));
        const target = candidates.get(source.id).find(star => component[star.id] === to &&
          clearLink(source, star, tiles, rows, tileOf));
        if (!target) continue;
        source.neighbors.push(target.id);
        target.neighbors.push(source.id);
        break;
      }
    }
  }
  for (const system of systems) system.neighbors.sort((a, b) => a - b);
}

function selectSeededHomeworlds(systems, random, hops, count, minNeighbors, maxNeighbors, minDistance, fixed = []) {
  const candidates = systems.filter(({neighbors}) => neighbors.length >= minNeighbors && neighbors.length <= maxNeighbors);
  if (candidates.length < count) return null;
  const selected = [...fixed];
  while (selected.length < count) {
    const id = candidates[random.below(candidates.length)].id;
    if (!selected.includes(id)) selected.push(id);
  }
  for (let round = 0; round < systems.length; round++) {
    for (let seat = fixed.length; seat < count; seat++) {
      let candidate, clearance = 0;
      for (const {id} of candidates) {
        let distance = Infinity;
        for (const [other, home] of selected.entries()) {
          if (other !== seat) distance = Math.min(distance, hops[id][home]);
        }
        if (distance > clearance) [candidate, clearance] = [id, distance];
      }
      if (candidate === undefined) return null;
      selected[seat] = candidate;
    }
  }
  for (const [seat, id] of selected.entries()) {
    if (selected.slice(seat + 1).some(other => hops[id][other] < minDistance || hops[id][other] === Infinity)) return null;
  }
  return selected;
}

function createDerelictMap(seed, rows, count, playerCount, nameCount) {
  const centerTile = Math.trunc(rows ** 2 / 2) - (rows % 2 ? 0 : rows / 2);
  const side = Math.trunc(centerTile / rows) % 2 ? 1 : -1;
  const reserved = new Set([centerTile, centerTile - 1, centerTile + 1,
    centerTile - rows, centerTile + rows, centerTile - rows + side, centerTile + rows + side]);
  const random = mapRandom(seed, nameCount);
  const systems = seededSystems(rows, count, random, reserved);
  connectDerelictSystems(systems, rows, random);
  const hops = systems.map(({id}) => distances(systems, id));
  // The reader generates these same homeworlds before it decodes the wire
  // resource magnitudes. Only a generated derelict's resources are negative.
  const capitals = selectSeededHomeworlds(systems, random, hops, playerCount, 4, 4, 4);
  if (!capitals) return null;
  const homeworlds = selectSeededHomeworlds(systems, random, hops, playerCount * 2, 2, 16, 2, capitals);
  if (!homeworlds) return null;
  const objectives = homeworlds.slice(playerCount);
  if (!populateSeededSystems(systems, capitals, objectives, random)) return null;
  for (const id of objectives) Object.assign(systems[id], {garrison: 15, type: id % 2 ? 7 : 6, resources: Array(4).fill(-2)});

  const center = makeSystem(count, centerTile, rows);
  Object.assign(center, {score: 2, garrison: 30, type: 8, resources: Array(4).fill(-5), net: true});
  // The central derelict starts isolated and is reached with a Tannhauser gate.
  systems.push(center);
  return mapData(seed, rows, systems, assignCapitals(systems, capitals));
}

export function createShatteredMap(seed, galaxySize, playerCount, nameCount, gameType = 0) {
  if (gameType === 1) {
    if (nameCount < 73) throw new Error('Shattered Plans star names are missing');
    return createSolMap(seed, playerCount, nameCount);
  }
  const count = SYSTEMS_PER_PLAYER[galaxySize] * playerCount;
  if (nameCount < count) throw new Error('Shattered Plans star names are missing');
  const rows = Math.floor(Math.sqrt(Math.floor(count * 100 / 45)));
  if (gameType === 3) return createDerelictMap(seed, rows, count, playerCount, nameCount);
  const random = mapRandom(seed, nameCount);
  const systems = seededSystems(rows, count, random);
  for (const system of systems) {
    const resource = random.below(4);
    system.resources[resource] = 1 + random.below(3);
    system.garrison = 2 * system.resources[resource] - 1;
    system.type = resource + 1;
  }
  connectSystems(systems);
  const clearance = systems.map(() => Infinity);
  const capitals = [];
  for (let seat = 0; seat < playerCount; seat++) {
    const capital = systems.reduce((best, system) => {
      if (system.owner >= 0) return best;
      if (!best || clearance[system.id] > clearance[best.id] ||
          (clearance[system.id] === clearance[best.id] && system.neighbors.length > best.neighbors.length)) return system;
      return best;
    }, null);
    Object.assign(capital, {owner: seat, lastOwner: seat, garrison: 20, score: 3, type: 0, resources: [4, 4, 4, 4]});
    capitals.push(capital.id);
    for (const [id, distance] of distances(systems, capital.id).entries()) clearance[id] = Math.min(clearance[id], distance);
  }
  return mapData(seed, rows, systems, capitals);
}
