// Costs and prerequisite IDs from the signed client's BirthDateInputWidget tables.
const costs = {
  0: 53, 1: 59, 2: 137, 3: 61, 4: 127, 5: 2039, 7: 631, 8: 83, 9: 163,
  10: 509, 11: 491, 12: 2029, 13: 1987, 14: 467, 15: 449, 16: 547, 17: 1997, 18: 7507,
  32: 131, 33: 569, 34: 607, 35: 2017, 36: 2027, 37: 2011, 38: 2005,
  44: 7489, 45: 7499, 46: 593, 47: 2003, 48: 1993, 49: 647, 50: 523, 51: 157,
  52: 173, 53: 73, 54: 113, 55: 151, 56: 149, 57: 167, 58: 29, 59: 67, 60: 139, 61: 43,
};
const prerequisites = {
  2: [58], 4: [1], 5: [46, 14], 7: [56, 2], 9: [8], 10: [9, 52], 11: [9, 60],
  12: [11, 34], 13: [50, 34], 14: [32, 54], 15: [4, 57], 16: [2, 57], 17: [33, 7], 18: [36, 37],
  32: [0], 33: [56], 34: [51], 35: [49, 14], 36: [7, 15], 37: [33, 16], 38: [11],
  44: [12, 48], 45: [47, 35], 46: [55, 32], 47: [46, 49], 48: [50, 10], 49: [54], 50: [52, 51],
  51: [8], 52: [53], 54: [61], 55: [3], 56: [59], 57: [58], 60: [53],
};
const ids = Object.keys(costs).map(Number);
const modifierPowers = {32: [0, 2, 15], 33: [5, 14, 16], 34: [4, 8], 35: [5],
  36: [13], 37: [1, 4, 7], 38: [2, 3]};
const mask = id => 1n << BigInt(id);
export const STARTER_RESEARCH = 0x2c2000000000010bn;

export function researchMasks(progress) {
  let completed = 0n;
  for (const id of ids) if (progress[id] >= costs[id]) completed |= mask(id);
  let available = STARTER_RESEARCH;
  if (completed) {
    // The client also marks two reserved IDs after its first research completion.
    available |= mask(6) | mask(62);
    for (const id of ids) {
      if (prerequisites[id]?.every(required => completed & mask(required))) available |= mask(id);
    }
  }
  return {available, completed};
}

export function researchAvailable(id, available) {
  return Object.hasOwn(costs, id) && Boolean(available & mask(id));
}

export function supportsModifier(power, modifier) {
  return modifierPowers[modifier]?.includes(power) ?? false;
}

export function applyResearchAward(progress, selections, points) {
  let remaining = points;
  for (const [index, id] of selections.entries()) {
    const share = Math.floor(remaining / (selections.length - index));
    progress[id] = Math.min(costs[id], (progress[id] ?? 0) + share);
    remaining -= share;
  }
}
