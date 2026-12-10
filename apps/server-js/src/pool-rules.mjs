export const KEEP_TURN = 1 << 1;
export const FREE_PLACEMENT = 1 << 4;
export const BREAK_PLACEMENT = 1 << 5;
export const STRIKER_WINS = 1 << 7;
export const STRIKER_LOSES = 1 << 8;
export const RESTORE_CUE = 1 << 10;
export const RERACK = 1 << 11;
export const CHANGE_TURN = 1 << 12;

export function lowestPoolBall({balls}) {
  const index = balls.findIndex((ball, index) => index > 0 && ball.inPlay);
  return index < 0 ? 9 : index;
}

export function resolveNineBallShot(lowest, {potted, firstContact}) {
  const scratch = potted.some(({ball}) => ball === 0);
  const foul = scratch || firstContact !== lowest;
  if (potted.some(({ball}) => ball === 9)) return foul ? STRIKER_LOSES : STRIKER_WINS;
  if (foul) return CHANGE_TURN | FREE_PLACEMENT | (scratch ? RESTORE_CUE : 0);
  return potted.length ? KEEP_TURN : 0;
}

function killerResult(lives, shooter, flags) {
  // The client counts lives separately from resignations, which only
  // affect turn selection. The match also checks for the last connected seat.
  if (lives.filter(value => value > 0).length > 1) return flags;
  return flags | (lives[shooter] ? STRIKER_WINS : STRIKER_LOSES);
}

export function resolveKillerShot(lives, shooter, onBreak, {potted, firstContact, table}) {
  const scratch = potted.some(({ball}) => ball === 0);
  const foul = scratch || firstContact < 0;
  const objectPots = potted.filter(({ball}) => ball > 0);
  let flags = CHANGE_TURN | (scratch ? BREAK_PLACEMENT | RESTORE_CUE : 0);

  if (!foul && objectPots.some(({ball}) => ball === 8)) lives[shooter] = Math.min(15, lives[shooter] + 1);
  const lost = onBreak ? Number(foul) : Number(!objectPots.length) + Number(foul);
  lives[shooter] = Math.max(0, lives[shooter] - lost);
  if (onBreak && foul) flags |= BREAK_PLACEMENT | RERACK;
  if (onBreak && !foul && !objectPots.length) flags = KEEP_TURN;
  flags = killerResult(lives, shooter, flags);
  if (!(flags & (STRIKER_WINS | STRIKER_LOSES)) &&
      !table.balls.some((ball, index) => index > 0 && ball.inPlay)) flags |= RERACK | BREAK_PLACEMENT;
  return flags;
}

export function resolvePoolTimeout(ballInHand, lives, shooter, onBreak) {
  if (!lives) return CHANGE_TURN | (ballInHand === 1 ? BREAK_PLACEMENT : FREE_PLACEMENT);
  const placement = ballInHand === 1 ? BREAK_PLACEMENT : ballInHand === 2 ? FREE_PLACEMENT : 0;
  lives[shooter] = Math.max(0, lives[shooter] - 1);
  return killerResult(lives, shooter, CHANGE_TURN | placement | (onBreak ? RERACK : 0));
}
