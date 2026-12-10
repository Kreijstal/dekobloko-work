import {randomInt} from 'node:crypto';

const WIDTH = 7;
export const DUNGEON_CENTER = 24;
export const DUNGEON_ENTRANCES = [0, 6, 42, 48];
const FIXED_ROOMS = new Set([DUNGEON_CENTER, ...DUNGEON_ENTRANCES]);
export const EDITABLE_ROOMS = Array.from({length: 49}, (_, id) => id).filter(id => !FIXED_ROOMS.has(id));
const CENTER_PASSAGES = [20, 21, 59, 66];
const SPECIAL_PASSAGES = new Set([...CENTER_PASSAGES, 14, 15, 26, 27, 58, 60, 65, 67]);
export const DUNGEON_PASSAGES = Array.from({length: 84}, (_, index) => {
  if (index >= 42) return [index - 42, index - 42 + WIDTH];
  const left = Math.trunc(index / (WIDTH - 1)) * WIDTH + index % (WIDTH - 1);
  return [left, left + 1];
});

export function getDungeonDoors(words, room) {
  const column = room % WIDTH;
  const horizontal = room - Math.trunc(room / WIDTH);
  const candidates = [column ? horizontal - 1 : -1, column < WIDTH - 1 ? horizontal : -1,
    room >= WIDTH ? room + 35 : -1, room < 42 ? room + 42 : -1];
  return candidates.map((id, side) => id >= 0 && (words[id >>> 5] & (1 << (id & 31)))
    ? {id, side, next: DUNGEON_PASSAGES[id].find(other => other !== room)} : null).filter(Boolean);
}

function roomDistances(open, start) {
  const rooms = Array.from({length: 49}, () => []);
  for (const id of open) {
    const [a, b] = DUNGEON_PASSAGES[id];
    rooms[a].push(b);
    rooms[b].push(a);
  }
  const distances = rooms.map(() => 0x7fffffff);
  const queue = [start];
  distances[start] = 0;
  for (const room of queue) {
    for (const other of rooms[room]) {
      if (distances[other] !== 0x7fffffff) continue;
      distances[other] = distances[room] + 1;
      queue.push(other);
    }
  }
  return distances;
}

function shortcut(distances, minimumDistance, minimumSaving, start = 0) {
  let best, saving = minimumSaving;
  for (let id = start; id < DUNGEON_PASSAGES.length; id++) {
    if (CENTER_PASSAGES.includes(id)) continue;
    const [a, b] = DUNGEON_PASSAGES[id];
    if (Math.min(distances[a], distances[b]) < minimumDistance) continue;
    const candidate = Math.abs(distances[a] - distances[b]);
    if (candidate > saving) [best, saving] = [id, candidate];
  }
  return best;
}

export function generateDungeonPassages(below = randomInt) {
  const open = new Set();
  const regions = Array.from({length: 49}, (_, id) => id);
  const candidates = DUNGEON_PASSAGES.map((_, id) => id).filter(id => !SPECIAL_PASSAGES.has(id));
  while (candidates.length) {
    const index = below(candidates.length);
    const id = candidates[index];
    candidates[index] = candidates.at(-1);
    candidates.pop();
    const [a, b] = DUNGEON_PASSAGES[id];
    const left = regions[a], right = regions[b];
    if (left === right) continue;
    open.add(id);
    for (const [room, region] of regions.entries()) if (region === right) regions[room] = left;
  }

  const first = below(4), second = below(3);
  open.add(CENTER_PASSAGES[first]);
  open.add(CENTER_PASSAGES[first === second ? 3 : second]);
  let centerDistances = roomDistances(open, DUNGEON_CENTER);
  for (const entrance of DUNGEON_ENTRANCES) {
    const id = shortcut(roomDistances(open, entrance), 10, -1, 1);
    if (id !== undefined) open.add(id);
  }
  while (true) {
    const id = shortcut(centerDistances, 8, 4);
    if (id === undefined) break;
    open.add(id);
    centerDistances = roomDistances(open, DUNGEON_CENTER);
  }
  const words = [0, 0, 0];
  for (const id of open) words[id >>> 5] |= 1 << (id & 31);
  return words;
}
