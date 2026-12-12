import packets from './packets.js';
import {playerStats} from './kickabout-club.mjs';

export function opening(match, seat) {
  const {names, clock, exhibition, clubs} = match;
  const packet = new packets.PacketBuilder().u8(match.rated ? 1 : 0).u8(0).u8(clock).u8((1 << names.length) - 1)
    .u8(0).u8(+exhibition).u8(names.length);
  for (const name of names) packet.cstring(name);
  packet.u8(seat);
  if (exhibition && seat >= 0) for (const player of clubs[seat].squad) packet.raw(playerStats(player));
  return packet.u8(0).u8(-1).finish();
}

// CommonGame uses MSB-first fields and aligns to bytes around PlayerStats.
class Bits {
  data = [];
  offset = 0;
  put(value, width = 1) {
    for (let bit = width - 1; bit >= 0; bit--) {
      if (!this.offset) this.data.push(0);
      this.data[this.data.length - 1] |= ((value >>> bit) & 1) << (7 - this.offset);
      this.offset = (this.offset + 1) & 7;
    }
  }
  bytes(bytes) {
    this.offset = 0;
    this.data.push(...bytes);
  }
  // Each range starts after the preceding range. Signed ranges extend both
  // ends separately. A zero-width signed range encodes zero without an offset.
  range(value, widths, signed = false) {
    for (const [index, width] of widths.entries()) {
      const extent = signed ? (width ? 2 ** (width - 1) : 0) : 2 ** width;
      if (value === 0 || (value >= (signed ? -extent : 0) && value < extent)) {
        this.put(index, widths.length === 2 ? 1 : 2);
        this.put(value, width);
        return;
      }
      value += value < 0 ? extent : -extent;
    }
    throw new RangeError('Kickabout field exceeds wire range');
  }
  changed(now, previous, keys) {
    const changed = [...keys].some(key => now[key] !== previous[key]);
    this.put(changed);
    return changed;
  }
  sync({age = 64, source = -1} = {}) {
    this.range(Math.max(0, 64 - age), [0, 6]);
    this.put(1);
    this.put(source + 1, 4);
  }
}

// Field letters follow the verified gamepack's FootballerAgent. A delta
// compares against the client's predicted state after exactly "ticks" steps.
function footballer(bits, f, prev, keeper) {
  if (!prev) {
    bits.put(f.M, 26);
    bits.put(f.w, 27);
    bits.range(f.v, [0, 30]);
    bits.range(f.K, [0, 17, 24, 25], true);
  } else {
    if (bits.changed(f, prev, 'Mwv')) {
      for (const key of 'Mwv') bits.range(f[key] - prev[key], [0, 19, 23, 30], true);
    }
    bits.range(f.K, [0, 25], true);
  }
  if (!prev || bits.changed(f, prev, 'Gnj')) {
    bits.put(f.G, 4);
    bits.put(f.n + 1, 2);
    bits.put(f.j + 1, 2);
  }
  if (!prev) {
    bits.range(f.u, [0, 4]);
    bits.range(f.L, [0, 8]);
  } else {
    // Reassert action timers on every update. The two runtimes can differ
    // by ten ticks at the end of a tackle even with no new input.
    bits.put(1);
    bits.put(f.u, 4);
    bits.put(f.L, 8);
  }
  bits.range(f.C, [0, 9]);
  if (!prev || bits.changed(f, prev, 'I')) bits.put(f.I, 3);
  const target = () => {
    bits.put(f.h, 4);
    bits.put(f.z + 5, 9);
    bits.put(f.x, 11);
    bits.put(f.P, 11);
  };
  if (!prev || bits.changed(f, prev, 'OhzxP')) {
    bits.put(f.O);
    if (prev) target();
  }
  if (!prev || bits.changed(f, prev, 'skmrB')) {
    bits.put(f.s);
    for (const key of 'kmrB') bits.range(f[key], [18, 30], true);
  }
  if (!prev) target();
  if (!prev || bits.changed(f, prev, 'AgqD')) for (const key of 'AgqD') bits.put(f[key], 32);
  if (!prev || (keeper && bits.changed(f, prev, 'ot'))) {
    bits.put(f.o, prev ? 4 : 12);
    bits.put(f.t, 26);
  }
}

function ball(bits, b, prev) {
  if (!prev || bits.changed(b, prev, 'ms')) {
    bits.put(b.m + 1, 2);
    bits.put(b.s, 3);
  }
  if (!prev || bits.changed(b, prev, 'tpvqhn')) {
    const widths = {t: [17, 22], p: [17, 22], v: [20, 24], q: [11, 16], h: [11, 16], n: [18, 24]};
    for (const key of 'tpvqhn') {
      if (prev) bits.range(b[key] - prev[key], [0, ...widths[key], 30], true);
      else bits.put(b[key], 32);
    }
  }
  if (!prev) {
    bits.put(b.r, 10);
    bits.put(b.A, 5);
    bits.put(b.l, 4);
  } else if (bits.changed(b, prev, 'rAl')) {
    bits.range(b.r, [0, 9]);
    bits.range(b.A, [0, 5]);
    bits.put(b.l, 4);
  }
}

function header(bits, match, seat) {
  const {clubs, phase, teams, captains, surface, tier, formations, owners, choices, stats} = match;
  for (const [index, club] of clubs.entries()) {
    bits.put(match.ratings?.[index] ?? 0, 16);
    bits.put(club.league, 3);
  }
  bits.put(phase, 3);
  if (phase === 0) return;
  for (const team of teams) bits.put(team);
  for (const captain of captains) {
    const {kit, primary, secondary} = clubs[captain];
    for (const value of [kit, primary, secondary]) bits.put(value, 5);
  }
  bits.put(surface, 2);
  bits.put(tier, 2);
  if (phase < 3) return;
  for (const team of [0, 1]) {
    bits.put(formations[team], 3);
    for (const owner of owners.slice(team * 4, team * 4 + 4)) bits.put(owner, 3);
  }
  if (phase < 4) return;
  for (const choice of choices) bits.put(choice + 1, 4);
  bits.bytes(stats);
  if (phase === 5) {
    bits.put(match.winner + 3, 3);
    for (let i = 0; i < clubs.length; i++) {
      // GameOverView groups players by this bit, even on a draw.
      bits.put(match.winner === -1 || teams[i] === match.winner);
      bits.put(0); // No league promotion.
      if (i === seat) {
        bits.put(0, 30); // Club prizes and league points are separate from lobby ratings.
        bits.put(0, 32);
      }
    }
  }
}

function statePacket(match, seat, ticks, before) {
  const {phase, state, teams, ready, formations, choices, stats} = match;
  const bits = new Bits();
  const full = ticks === undefined;
  if (full) header(bits, match, seat);
  else {
    bits.put(ticks, 8);
    bits.put(phase === 4 ? state.checksum : 0, 32);
  }
  bits.range(state.time + 1, [0, 4, 8, 16]);
  for (const person of state.status) {
    bits.sync(person);
    bits.put(1);
    bits.put(person.g + 1, 3);
    bits.put(person.p + 1, 3);
    for (const key of 'kqsvinu') bits.put(person[key]);
    bits.put(person.l, 8);
  }
  if ([0, 2, 3].includes(phase)) bits.sync();
  if (phase === 0) {
    for (const team of teams) bits.put(team + 1, 2);
    bits.put(ready, 8);
  } else if (phase === 2) {
    for (const formation of formations) bits.put(formation, 3);
    bits.put(ready & 1);
    bits.put(ready >> 1);
  } else if (phase === 3) {
    for (const choice of choices) bits.put(choice + 1, 4);
    bits.put(ready, 8);
    bits.bytes(stats);
  } else if (phase === 4) {
    const {footballers, goal} = state;
    bits.sync(state.ball);
    for (const player of footballers) bits.sync(player);
    bits.sync(goal);
    footballers.forEach((f, index) => footballer(bits, f, before?.footballers[index], index % 5 === 0));
    ball(bits, state.ball, before?.ball);
    bits.put(1);
    for (const score of goal.j) bits.range(score, [0, 7]);
    bits.range(goal.m, [0, 10]);
    bits.put(goal.n + 1, 2);
    bits.put(state.ai, 8);
    bits.put(state.bigHead);
  } else if (phase === 5 && full) bits.bytes([0]);
  return Buffer.from(bits.data);
}

export const fullState = (match, seat) => statePacket(match, seat);
export const deltaState = (match, ticks, before) => statePacket(match, -1, ticks, before);
