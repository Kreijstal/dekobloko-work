import {ZOMBIE_TILE_SIZE as TILE} from './zombie-dawn-maps.mjs';

const BLAST_RADIUS = 180, LETHAL_BLAST_RADIUS = 90, SHOCKWAVE_SPEED = 6;

function blastOriginY(openTiles, tileAt, x, y) {
  const columnOffset = x % TILE, rowOffset = y % TILE;
  const open = (dx, dy) => openTiles[tileAt(x + dx, y + dy)];
  const left = open(-TILE, 0) && (rowOffset < 4 || open(-TILE, TILE));
  const right = open(TILE, 0) && (rowOffset < 4 || open(TILE, TILE));
  if (!open(0, 0) || (columnOffset < 6 && !left) || (columnOffset > 8 && !right) ||
      (rowOffset > 4 && !open(0, TILE))) return y - rowOffset + 4;
  return y;
}

export function createZombieBlast({map, navigation, world, x, y, firstTick, source, visual, lethal, resists}) {
  const hits = [];
  const radius = lethal ? LETHAL_BLAST_RADIUS : BLAST_RADIUS;
  y = blastOriginY(map.openTiles, navigation.tileAt, x, y);
  for (const [zombie, actors] of [[true, world.units], [false, world.humans]]) {
    for (const actor of actors.values()) {
      const targetX = Math.trunc(actor.x), targetY = Math.trunc(actor.y);
      const distanceSquared = (x - targetX) ** 2 + (y - targetY) ** 2;
      if (distanceSquared < radius ** 2 && navigation.trace(x, y, targetX, targetY)) {
        if (zombie && resists(actor)) continue;
        // The native wave hits only after its radius strictly exceeds the
        // distance recorded when the detonation started.
        const tick = firstTick + Math.floor(Math.sqrt(distanceSquared) / SHOCKWAVE_SPEED);
        hits.push({actor, zombie, tick});
      }
    }
  }
  hits.sort((a, b) => a.tick - b.tick);
  return {hits, source, visual, lethal, expiresAt: firstTick + radius / SHOCKWAVE_SPEED};
}

export function advanceZombieBlasts(world, hit) {
  for (const blast of world.blasts) {
    while (blast.hits[0]?.tick <= world.tick) {
      const {actor, zombie} = blast.hits.shift();
      const actors = zombie ? world.units : world.humans;
      if (actors.get(actor.id) === actor) hit(actor, zombie, blast.lethal);
    }
  }
  world.blasts = world.blasts.filter(blast => blast.expiresAt > world.tick);
}
