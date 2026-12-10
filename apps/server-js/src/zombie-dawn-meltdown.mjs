import {ZOMBIE_TILE_SIZE as TILE} from './zombie-dawn-maps.mjs';

const SPREAD_RADIUS = 8;
const SPREAD_STEPS = Math.floor(SPREAD_RADIUS * Math.SQRT2) + 1;
const CELL_REACH = 30;
const NEIGHBORS = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export function createMeltdownPuddle(map, unit) {
  const {columns, rows, openTiles} = map;
  const x = Math.trunc(unit.x), y = Math.trunc(unit.y);
  const originX = Math.floor(x / TILE), originY = Math.floor(y / TILE);
  const queue = [[originX, originY, 0]];
  const visited = new Set([originY * columns + originX]);
  const cells = new Set();
  for (const [column, row, steps] of queue) {
    if ((column - originX) ** 2 + (row - originY) ** 2 < SPREAD_RADIUS ** 2 && column > 0 && row > 0 &&
        openTiles[row * columns + column]) cells.add(row * columns + column);
    if (steps === SPREAD_STEPS) continue;
    for (const [dx, dy] of NEIGHBORS) {
      const nextX = column + dx, nextY = row + dy;
      const cell = nextY * columns + nextX;
      if (nextX <= 0 || nextY <= 0 || nextX >= columns || nextY >= rows || !openTiles[cell] || visited.has(cell)) continue;
      visited.add(cell);
      queue.push([nextX, nextY, steps + 1]);
    }
  }
  return {x, y, team: unit.team, sourceId: unit.id, cells};
}

export function isInMeltdownPuddle(map, puddle, human) {
  const x = Math.trunc(human.x), y = Math.trunc(human.y);
  const column = Math.floor(x / TILE), row = Math.floor(y / TILE);
  for (let ty = Math.max(0, row - 1); ty < Math.min(map.rows, row + 2); ty++) {
    for (let tx = Math.max(0, column - 1); tx < Math.min(map.columns, column + 2); tx++) {
      if (puddle.cells.has(ty * map.columns + tx) &&
          Math.abs(x - (tx + 0.5) * TILE) < CELL_REACH && Math.abs(y - (ty + 0.5) * TILE) < CELL_REACH) return true;
    }
  }
  return false;
}
