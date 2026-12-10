const LEADER_COSTS = [3, 2, -1, 6, 9, 9, -1, 3, 3, 3, 2, 3, -1, 3, 3, -1];
const GROUND_COSTS = [3, 2, -1, 6, -1, 9, -1, 3, 3, 3, 2, 3, -1, 3, 3, -1];
const LIGHT_COSTS = [3, 3, -1, 3, -1, 3, -1, 3, 3, 3, 3, 3, -1, 3, 3, -1];
const MATCHUP_PERCENT = [
  [50, 25, 50, 50, 25, 50, 90, 50],
  [90, 50, 90, 50, 25, 50, 90, 50],
  [50, 25, 50, 90, 90, 50, 90, 50],
  [90, 90, 25, 25, 90, 50, 90, 50],
  [90, 90, 50, 90, 50, 50, 90, 50],
  [50, 50, 50, 50, 50, 50, 50, 50],
  [50, 50, 50, 50, 50, 50, 90, 50],
  [90, 90, 90, 90, 90, 90, 90, 90],
];

export function movementCost(unit, terrain) {
  if (unit.category === 4) return 3;
  if (unit.god === 2 && terrain === 3) return 3;
  if (unit.crossesWater) {
    if (terrain === 4 || terrain === 6) return 1;
    if (terrain === 5) return 3;
  }
  if (unit.category >= 6) return unit.category === 7 && terrain === 4 ? 3 : LIGHT_COSTS[terrain] ?? -1;
  return (unit.category === 0 ? LEADER_COSTS : GROUND_COSTS)[terrain] ?? -1;
}

export function attackPower(attacker, defender, strength, empowered) {
  const percentage = empowered || (attacker.antiFlying && defender.category === 4) ? 90
    : MATCHUP_PERCENT[attacker.category][defender.category];
  return Math.floor(strength * percentage / 100);
}

// The client traces integer rays within a Manhattan radius. A mountain or
// forest is visible itself, but prevents the ray from reaching later tiles.
export function hasLineOfSight(tileAt, origin, target, range) {
  const visible = new Set([0]);
  const span = 2 * range + 1;
  const targetKey = target.x - origin.x + span * (target.y - origin.y);
  for (let dy = range; dy > 0; dy--) {
    for (let dx = -dy; dx < dy; dx++) {
      if (Math.abs(dx) + dy > range) continue;
      for (const [rayX, rayY] of [[dx, dy], [-dx, -dy], [-dy, dx], [dy, -dx]]) {
        if (visible.has(rayX + span * rayY) || !tileAt(origin.x + rayX, origin.y + rayY)) continue;
        const steps = Math.max(Math.abs(rayX), Math.abs(rayY));
        for (let step = 1; step <= steps; step++) {
          const x = Math.trunc(rayX * step / steps);
          const y = Math.trunc(rayY * step / steps);
          const key = x + span * y;
          if (key === targetKey) return true;
          visible.add(key);
          const {terrain} = tileAt(origin.x + x, origin.y + y);
          if (terrain === 2 || terrain === 3) break;
        }
      }
    }
  }
  return false;
}
