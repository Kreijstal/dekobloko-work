import {advancePowerAnimation} from './zombie-dawn-powers.mjs';

export const SCREECHING = 15, MOBILE_SCREECHING = 34, SCREECHED_HUMAN = 16;
export const SCREECH_DURATION = 750;
const SCREECH_RADIUS_SQUARED = 258 ** 2;
const PULSE_INTERVAL = 12;
const FADE_TICKS = Math.ceil(256 / 3);

export function screechContains(screech, x, y) {
  return (Math.trunc(x) - screech.x) ** 2 + (Math.trunc(y) - screech.y) ** 2 < SCREECH_RADIUS_SQUARED;
}

export function moveScreech(screech, unit) {
  screech.x = Math.trunc(unit.x);
  screech.y = Math.trunc(unit.y) - 30;
}

export function advanceScreechWindup(screech, unit, tick, duration) {
  if (advancePowerAnimation(screech, 12, unit.slowUntil > tick) < 4) return false;
  moveScreech(screech, unit);
  screech.started = tick;
  screech.pulseAt = tick + PULSE_INTERVAL - 1;
  screech.ends = tick + duration + FADE_TICKS - 1;
  return true;
}

export function advanceZombieScreeches(world, paralyze) {
  for (const screech of world.screeches) {
    if (screech.finished) continue;
    if (world.tick >= screech.pulseAt) {
      screech.pulseAt += PULSE_INTERVAL;
      for (const human of world.humans.values()) {
        if (screechContains(screech, human.x, human.y)) paralyze(human, screech);
      }
    }
    if (world.tick >= screech.ends) screech.finished = true;
  }
  world.screeches = world.screeches.filter(screech => !screech.finished);
}
