// Pure geometry for the local client. World Y increases downwards. A unit's
// position is its feet, a spell's position is its centre.
const trunc = Math.trunc;
const root = Uint16Array.from({length: 256}, (_, i) => Math.round(Math.sqrt(i) * 4096));
function gameRoot(squared) {
  const shift = Math.max(0, ((31 - Math.clz32(squared)) >> 1) - 3);
  return root[squared >>> (2 * shift)] >> (12 - shift);
}

// The client's misleadingly named ConnectionState.greatestCommonDivisor is
// an approximate length. Its lookup and truncation matter at shallow angles.
export function gameLength(x, y) {
  x = Math.abs(x);
  y = Math.abs(y);
  if (x > 32 * y || y > 32 * x) return Math.max(x, y);
  return gameRoot(x * x + y * y);
}

// A held click increments once per client tick. The two truncations happen
// separately. Battle.executeNextAction also enforces a minimum of 10.
export function chargePower(ticks) {
  if (!Number.isInteger(ticks) || ticks < 1 || ticks > 100) throw new Error('Expected 1 to 100 charge ticks');
  return trunc(Math.sqrt(32 * Math.max(1, trunc(64 * ticks / 100))));
}

export const fireballPower = ticks => Math.max(10, chargePower(ticks));

export function unitSize(unit) {
  return unit.size || (unit.type === 20 ? 64 : 32);
}

export function centre(unit) {
  return {x: unit.x, y: unit.y - (unitSize(unit) >> 1)};
}

export function launch(origin, dx, dy, power, offset = 10) {
  const length = gameLength(dx, dy);
  if (!length) throw new Error('Aim direction cannot be zero');
  return {
    x: origin.x + trunc(offset * dx / length),
    y: origin.y + trunc(offset * dy / length),
    vx: 8 * trunc(power * dx / length),
    vy: 8 * trunc(power * dy / length),
  };
}

// Horizontal spans for the 32-pixel wizard circle and 16-pixel fireball
// after the game packs 2x2 groups. The right edge of each span is exclusive.
const wizard = [5,12, 3,14, 2,15, 1,15, 1,16, 0,16, 0,16, 0,16,
  0,16, 0,16, 0,16, 0,16, 1,16, 1,15, 2,14, 4,13];
// SoundEffectVoice.spriteHitsMask clips to the arena *before* grouping
// pixels into pairs. An odd number of clipped pixels changes the grouping
// of the entire sprite. Precompute the four possible alignments.
function projectileMasks(width, starts) {
  return Array.from({length: 4}, (_, alignment) => {
    const sx = alignment & 1, sy = alignment >> 1;
    const spans = [];
    for (let row = sy; row + 1 < starts.length; row += 2) {
      const inset = Math.min(starts[row], starts[row + 1]);
      spans.push(Math.max(0, (inset - sx) >> 1),
        Math.min((width - sx) >> 1, (width - inset - sx + 1) >> 1));
    }
    return spans;
  });
}
const fireball = projectileMasks(16, [5,3,2,1,1,0,0,0,0,0,0,1,1,2,3,5]);
const rainDrop = projectileMasks(14, [5,4,3,2,2,1,1,1,0,0,0,0,0,1,2,4]);

export function rainVolley(x, y, level = 0) {
  // The target column selects the incoming side. Check each drop, since
  // even a clear vertical line to the sky can have a roof in its path.
  const vx = (x & 1) ? 96 : -96;
  const start = x - gameRoot((y + 480) * 8) * (vx / 16) - 128;
  return Array.from({length: 5 + (level >> 1)}, (_, n) => ({x: start + 64 * n, y: -544, vx, vy: 0}));
}

function fillRuns(pixels, runs) {
  if (!Array.isArray(runs) || runs.length % 2) throw new Error('Expected mask ranges');
  let edge = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const start = runs[i], end = runs[i + 1];
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < edge || end <= start ||
        end > pixels.length) throw new Error('Invalid mask range');
    pixels.fill(1, start, end);
    edge = end;
  }
}

// Live snapshots carry exact footprints. Older observations only give
// positions, so approximate unknown units by their bounds.
function footprint(unit) {
  const size = unitSize(unit);
  if (!Number.isInteger(size) || size < 2 || size > 256 || size % 2) throw new Error('Invalid unit size');
  const width = size >> 1;
  const pixels = new Uint8Array(width * width);
  if (unit.mask) {
    fillRuns(pixels, unit.mask);
  } else if ((unit.type ?? 0) === 0 && width === 16) {
    for (let y = 0; y < width; y++) pixels.fill(1, 16 * y + wizard[2 * y], 16 * y + wizard[2 * y + 1]);
  } else {
    const inset = unit.type === 20 ? Math.max(0, (width - 16) >> 1) : 0;
    for (let y = 0; y < width; y++) pixels.fill(1, y * width + inset, (y + 1) * width - inset);
  }
  return {pixels, width};
}

function stamp(cells, stride, unit) {
  const {pixels, width} = footprint(unit);
  const left = (unit.x - width) >> 1, top = (unit.y - 2 * width) >> 1;
  for (let y = 0; y < width; y++) {
    if (top + y < 0 || top + y >= cells.length / stride) continue;
    for (let x = 0; x < width; x++) {
      if (left + x >= 0 && left + x < stride && pixels[y * width + x]) cells[(top + y) * stride + left + x] = 1;
    }
  }
}

// Prefix sums make testing a horizontal span independent of its length.
function spanLookup(cells, stride) {
  const rows = cells.length / stride;
  const sums = new Uint32Array(cells.length + 1);
  for (let i = 0; i < cells.length; i++) sums[i + 1] = sums[i] + cells[i];
  function overlaps(shape, left, top, right = stride) {
    const span = shape.length >> 1;
    if (left >= stride || top >= rows || top <= -span) return false;
    for (let row = Math.max(0, -top); row < span && top + row < rows; row++) {
      const i = (top + row) * stride;
      const a = Math.max(0, left + shape[2 * row]), b = Math.min(right, left + shape[2 * row + 1]);
      if (a < b && sums[i + a] !== sums[i + b]) return true;
    }
    return false;
  }
  return {sums, overlaps};
}

export function createField(state, actor) {
  const {width, height} = state.arena ?? {};
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4096 && n % 2 === 0)) {
    throw new Error('Invalid arena size');
  }
  const stride = width >> 1, rows = height >> 1;
  const cells = new Uint8Array(stride * rows);
  fillRuns(cells, state.terrain);
  for (const unit of state.units) {
    if (unit.id !== actor.id && unit.hp > 0 && unit.y <= height) stamp(cells, stride, unit);
  }

  const {sums, overlaps} = spanLookup(cells, stride);
  const {pixels: body, width: half} = footprint(actor);
  const ownerOverlap = spanLookup(body, half).overlaps;
  // Use the entire footprint when looking for support. The corners of a
  // tower's 64-pixel bounding square may be empty, even when standing.
  function bodyHits(x, y) {
    const left = (x - half) >> 1, top = (y - half * 2) >> 1;
    if (half === 16 && !actor.mask && !actor.type) return overlaps(wizard, left, top);
    for (let row = Math.max(0, -top); row < half && top + row < rows; row++) {
      const base = (top + row) * stride + left;
      const from = Math.max(0, -left), to = Math.min(half, stride - left);
      if (from >= to || sums[base + from] === sums[base + to]) continue;
      for (let col = from; col < to; col++) {
        if (body[half * row + col] && cells[base + col]) return true;
      }
    }
    return false;
  }
  // SoundEffectVoice.spriteHitsMask drops an unpaired edge pixel and
  // returns false when its final row advances past the mask buffer.
  function fireHits(x, y, rain) {
    const half = rain ? 7 : 8;
    if (y >= height - 8 || y <= -8 || x <= -half || x >= width + half) return false;
    const left = x - half, top = y - 8;
    const sx = left < 0 ? left & 1 : 0, sy = top < 0 ? top & 1 : 0;
    const shape = (rain ? rainDrop : fireball)[sx + 2 * sy];
    return overlaps(shape, (left + sx) >> 1, (top + sy) >> 1,
      stride - (x > width - half ? left & 1 : 0));
  }
  const solid = (x, y) => x >= 0 && x < width && y >= 0 && y < height && !!cells[(y >> 1) * stride + (x >> 1)];
  function boxClear(left, top, right, bottom) {
    if (left < 0 || top < 0 || right > width || bottom > height) return false;
    for (let y = top >> 1; y < ((bottom + 1) >> 1); y++) {
      if (sums[y * stride + (left >> 1)] !== sums[y * stride + ((right + 1) >> 1)]) return false;
    }
    return true;
  }

  // Find the last free position before contact. Do not treat water or a
  // ceiling as ground. A walk step can only absorb a small height change.
  function footing(x, y, range) {
    if (x < 2 * half || x > width - 2 * half) return null;
    const min = Math.max(2 * half, y - range), max = Math.min(height - 16, y + range);
    if (min > max) return null;
    let foot = Math.min(max, Math.max(min, y));
    while (foot >= min && bodyHits(x, foot)) foot--;
    if (foot < min) return null;
    while (foot <= max && !bodyHits(x, foot + 1)) foot++;
    return foot <= max ? foot : null;
  }

  function impact(shot, owner, rain = false) {
    let x16 = shot.x * 16, y16 = shot.y * 16, vy = shot.vy;
    // The full-charge vertical trajectory returns in under 230 ticks even
    // on the tallest map. The client tests contact after each discrete step.
    for (let tick = 1; tick <= 256; tick++) {
      x16 += shot.vx;
      y16 += vy;
      vy += 4;
      const x = x16 >> 4, y = y16 >> 4;
      if (x < -640 || x > width + 640 || y > height) return null;
      if (fireHits(x, y, rain)) return {x, y, tick};
      // The original client removes the caster's stamp for 25 ticks.
      // Reuse it at the proposed origin when testing a walk or gate.
      if (owner && tick > 25 && Math.abs(x - owner.x) <= half + 8 && Math.abs(y - owner.y + half) <= half + 8) {
        const left = ((x - (rain ? 7 : 8)) >> 1) - ((owner.x - half) >> 1);
        const top = ((y - 8) >> 1) - ((owner.y - 2 * half) >> 1);
        if (ownerOverlap((rain ? rainDrop : fireball)[0], left, top)) return {x, y, tick};
      }
    }
    return null;
  }
  return {width, height, solid, bodyHits, boxClear, footing, impact};
}

export function splashDamage(unit, hit, damage, radius) {
  const point = centre(unit);
  const d = gameLength(point.x - hit.x, point.y - hit.y) - (unitSize(unit) >> 1);
  if (d >= radius) return 0;
  // This is the client's outer-ring calculation, including its non-linear
  // transition at half the radius. Resistances and secondary effects follow.
  return d < (radius >> 1) ? damage : trunc(damage * d / radius);
}

export function fireballDamage(unit, hit, level = 0) {
  return splashDamage(unit, hit, 50 + 5 * level, 64 + trunc(64 * level / 5));
}
