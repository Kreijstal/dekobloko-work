import {ZOMBIE_TILE_SIZE as TILE} from './zombie-dawn-maps.mjs';

const TRACE_STEP = 12;

export function createZombieDawnNavigation({columns, rows, openTiles}) {
  function tileAt(x, y) {
    if (x < 0 || x >= columns * TILE || y < 0 || y >= rows * TILE) return -1;
    return Math.floor(y / TILE) * columns + Math.floor(x / TILE);
  }

  function passable(x, y, needClearance) {
    if (!openTiles[tileAt(x, y)]) return false;
    if (!needClearance) return true;
    // The navigation grid grants horizontal clearance from open neighbors in interior columns.
    const fraction = x % TILE;
    const clear = neighbor => neighbor >= TILE && neighbor < (columns - 1) * TILE && openTiles[tileAt(neighbor, y)];
    return (fraction >= 16 || clear(x - TILE)) && (fraction <= 8 || clear(x + TILE));
  }

  function trace(x, y, targetX, targetY, needClearance = true, allowRaisedSight = false) {
    if (!passable(targetX, targetY, needClearance)) return false;
    const distance = Math.floor(Math.hypot(targetX - x, targetY - y));
    if (distance <= TRACE_STEP) return true;
    const scale = Math.fround(TRACE_STEP / distance);
    const dx = Math.fround((targetX - x) * scale), dy = Math.fround((targetY - y) * scale);
    let ground = true, raised = allowRaisedSight;
    for (let left = distance; left > TRACE_STEP; left -= TRACE_STEP) {
      x = Math.fround(x + dx);
      y = Math.fround(y + dy);
      ground = ground && passable(Math.trunc(x), Math.trunc(y), needClearance);
      raised = raised && passable(Math.trunc(x), Math.trunc(y) - 48, needClearance);
      if (!ground && !raised) return false;
    }
    return true;
  }

  return {tileAt, trace};
}
