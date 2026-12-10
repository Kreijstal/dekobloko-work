import {POOL_OUTLINE} from './pool-collisions.mjs';
import {FIXED_ONE, sortPoolKeys, sqrtScaled256} from './pool-fixed.mjs';

const ANGLE_MASK = 8191;
const ANGLE_SCALE = 4096 / Math.PI;

function targetArc(x, y, radius, distance) {
  const ax = Math.abs(x), ay = Math.abs(y);
  const ratio = Math.floor(Math.min(ax, ay) * 2048 / Math.max(ax, ay)) || 0;
  const angle = Math.round(Math.atan(ratio / 2048) * ANGLE_SCALE);
  let center = ax >= ay ? angle : 2048 - angle;
  if (x < 0) center = 4096 - center;
  if (y < 0) center = -center;
  const reach = Math.floor(radius * 2048 / distance);
  const width = reach <= 2048 ? Math.round(Math.asin(reach / 2048) * ANGLE_SCALE) : 0;
  return {start: (center - width) & ANGLE_MASK, end: (center + width) & ANGLE_MASK};
}

function isVisible(arc, nearerArcs) {
  let {start, end} = arc;
  for (const {start: nearStart, end: nearEnd} of nearerArcs) {
    // Clip the target interval using the client's inclusive and exclusive
    // boundaries, including intervals that cross angle zero.
    if (end > start) {
      if (nearStart >= nearEnd) {
        if (nearStart < start || nearEnd > end) return false;
        if (nearStart < end) end = nearStart;
        else if (start < nearEnd) start = nearEnd;
      } else {
        const coversStart = nearStart < start && start < nearEnd;
        const coversEnd = nearStart < end && end < nearEnd;
        if (coversStart && coversEnd) return false;
        if (coversStart) start = nearEnd;
        else if (coversEnd) end = nearStart;
      }
    } else if (nearEnd > nearStart) {
      if (nearEnd > start) start = nearEnd;
      else if (end > nearStart) end = nearStart;
    } else {
      if (start > nearStart && end < nearEnd) return false;
      if (nearEnd >= end) {
        if (nearStart > start) end = nearStart;
      } else {
        start = nearEnd;
      }
    }
  }
  return true;
}

export function visiblePoolBalls({balls}) {
  const cue = balls[0];
  const targets = [...balls, ...POOL_OUTLINE].map((target, index) => {
    const isBall = index < balls.length;
    if (isBall && (!index || !target.inPlay)) return {key: 0};
    const dx = cue.x - target.x >> 8;
    const dy = cue.y - target.y >> 8;
    const key = sqrtScaled256(dx * dx + dy * dy);
    const arc = targetArc(target.x - cue.x >> 10, target.y - cue.y >> 10, (isBall ? 16 : 8) * FIXED_ONE, key);
    return {key, index, isBall, arc};
  });
  sortPoolKeys(targets);
  const visible = new Set();
  const nearerArcs = [];
  for (const {index, isBall, arc} of targets) {
    if (!arc) continue;
    if (isBall && isVisible(arc, nearerArcs)) visible.add(index);
    nearerArcs.push(arc);
  }
  return visible;
}
