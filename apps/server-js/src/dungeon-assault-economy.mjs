const HOUR = 60 * 60 * 1000;
const BOUNTY_INTERVAL = 8 * HOUR;
const PROTECTION_WINDOW = 8 * HOUR;
const MAX_PROTECTION_TIER = 4;
const MAX_BOUNTY = 5000; // Profile balances use tenths.
const EPOCH_MINUTES = 16912800;

export function dungeonRaidStake(renown) {
  return Math.trunc(renown / 40);
}

export function creditDungeonRenown(profile, delta, repaid = 0) {
  const beforeLosses = Math.max(profile.renown, profile.renownBeforeLosses ?? profile.peakRenown ?? profile.renown);
  const peak = profile.peakRenown ?? profile.renown;
  profile.renown = Math.max(1, profile.renown + delta);
  profile.peakRenown = Math.max(peak, profile.renown);
  profile.renownBeforeLosses = Math.max(profile.renown, beforeLosses + Math.max(0, delta) - repaid);
}

export function raidTreasureReward(profile, gold) {
  // RaidSetupAndResultsDialog's estimate divides lost renown by pre-loss renown.
  const beforeLosses = Math.max(profile.renown, profile.renownBeforeLosses ?? profile.peakRenown ?? profile.renown);
  const debt = beforeLosses - profile.renown;
  const repaid = Math.min(debt, Math.ceil(gold * Math.sqrt(debt / Math.max(1, beforeLosses))));
  return {treasure: gold - repaid, repaid};
}

export function creditDungeonTreasure(profile, amount) {
  profile.treasure += amount;
  profile.earnedTreasure = (profile.earnedTreasure ?? 0) + amount;
}

export function accrueDungeonIncome(profile, now) {
  const hours = Math.floor((now - profile.incomeAt) / HOUR);
  if (!(hours > 0)) return profile;
  const updated = {...profile, incomeAt: profile.incomeAt + hours * HOUR};
  const brilliance = 10 * (profile.masteryCollected[2] ?? 0);
  for (let elapsed = 0; elapsed < hours; elapsed++) {
    const base = Math.round(250 * 2 ** (-updated.renown / 10000));
    if (!base) {
      if (brilliance) creditDungeonRenown(updated, brilliance * (hours - elapsed));
      break;
    }
    creditDungeonRenown(updated, base + brilliance);
  }
  return updated;
}

export function dungeonBounty(profile, now) {
  const maximum = Math.min(MAX_BOUNTY, Math.trunc(profile.renown / 20));
  if (profile.bountyClaimedAt === undefined) return maximum;
  // Bounties refill on eight-hour ticks. Use four equal installments.
  const steps = Math.max(0, Math.min(4, Math.floor((now - profile.bountyClaimedAt) / BOUNTY_INTERVAL)));
  return Math.trunc(maximum * steps / 4);
}

export function raidProtection(defender, attackerId, now) {
  const recent = (defender.recentThefts ?? []).filter(entry => entry.id === attackerId && entry.at + PROTECTION_WINDOW > now);
  const tier = Math.min(MAX_PROTECTION_TIER, recent.length);
  const expiry = tier ? Math.ceil((recent[0].at + PROTECTION_WINDOW) / 60000) - EPOCH_MINUTES : 0;
  return {tier, expiry};
}

export function recordDungeonTheft(defender, attackerId, now) {
  const recent = (defender.recentThefts ?? []).filter(entry => entry.at + PROTECTION_WINDOW > now);
  // Keep the latest four for each raider so the tier drops as their raids expire.
  let count = 0;
  defender.recentThefts = [{id: attackerId, at: now},
    ...recent.filter(entry => entry.id !== attackerId || ++count < MAX_PROTECTION_TIER)];
}
