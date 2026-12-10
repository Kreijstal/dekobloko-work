import {ZOMBIE_TILE_SIZE as TILE} from './zombie-dawn-maps.mjs';
import {MIASMA} from './zombie-dawn-powers.mjs';

const ZONE_RADIUS_TILES = 3;
export const TERRAIN_TRANSITION_TICKS = 50;

export function terrainContains(zone, x, y) {
  const col = Math.floor(x / TILE), row = Math.floor(y / TILE);
  return col >= zone.left && col < zone.right && row >= zone.top && row < zone.bottom;
}

export function createZombieDawnTerrain(map, baseTiles) {
  const {columns, rows, openTiles, immutableTiles} = map;
  const zones = [];

  function add(type, x, y, tick, duration, cue) {
    const left = Math.max(0, Math.floor(x / TILE) - ZONE_RADIUS_TILES);
    const top = Math.max(0, Math.floor(y / TILE) - ZONE_RADIUS_TILES);
    const zone = {x, y, left, top, right: Math.min(columns, left + 2 * ZONE_RADIUS_TILES),
      bottom: Math.min(rows, top + 2 * ZONE_RADIUS_TILES), miasma: type === MIASMA,
      activatesAt: tick + TERRAIN_TRANSITION_TICKS, expiresAt: tick + duration, active: false, ...cue};
    zones.push(zone);
    return zone;
  }

  function counter(x, y, tick, cue) {
    const zone = zones.find(candidate => terrainContains(candidate, x, y));
    if (!zone) return;
    zone.expiresAt = Math.min(zone.expiresAt, tick + TERRAIN_TRANSITION_TICKS);
    if (!zone.active && !zone.counter) {
      zone.activatesAt = Infinity;
      zone.counter = cue;
    }
  }

  function advance(tick) {
    let changed = false;
    for (let index = zones.length - 1; index >= 0; index--) {
      const zone = zones[index];
      if (zone.expiresAt <= tick) {
        zones.splice(index, 1);
        changed ||= zone.active;
      } else if (!zone.active && zone.activatesAt <= tick) {
        zone.active = true;
        changed = true;
      }
    }
    if (!changed) return false;

    // Reapply older zones first, so removing one preserves every overlap.
    openTiles.set(baseTiles);
    for (const zone of zones) {
      if (!zone.active) continue;
      for (let row = zone.top; row < zone.bottom; row++) {
        for (let col = zone.left; col < zone.right; col++) {
          const index = row * columns + col;
          if (!immutableTiles?.[index]) openTiles[index] = Number(!zone.miasma);
        }
      }
    }
    return true;
  }

  return {zones, add, counter, advance};
}
