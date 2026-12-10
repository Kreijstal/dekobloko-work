import {visiblePoolBalls} from './pool-aim.mjs';
import {KEEP_TURN, FREE_PLACEMENT, BREAK_PLACEMENT, STRIKER_WINS, STRIKER_LOSES,
  RESTORE_CUE, RERACK, CHANGE_TURN} from './pool-rules.mjs';

export const EXTRA_VISIT = 1 << 2;
export const CENTER_PLACEMENT = 1 << 6;
export const CHOOSE_GROUP = 1 << 9;
const ANNOUNCE_GROUPS = 1 << 13;
const FOUL_SNOOKER = 1 << 16;
const FOUL = CHANGE_TURN | EXTRA_VISIT;
const PLACEMENT = FREE_PLACEMENT | BREAK_PLACEMENT | CENTER_PLACEMENT;
const SNOOKER = FOUL | BREAK_PLACEMENT | FOUL_SNOOKER;

function groupOf(ball) {
  if (ball <= 0) return -1;
  return ball === 8 ? 2 : ball >> 3;
}

export function eightBallTargetGroup({balls}, group) {
  return group >= 0 && !balls.some((ball, index) => ball.inPlay && groupOf(index) === group) ? 2 : group;
}

export function isEightBallSnookered(table, group) {
  const target = eightBallTargetGroup(table, group);
  const visible = visiblePoolBalls(table);
  return ![...visible].some(ball => target === -1 ? ball !== 8 : groupOf(ball) === target);
}

export function resolveEightBallShot(group, opponentGroup, onBreak, {table, potted, firstContact}) {
  const scratch = potted.some(({ball}) => ball === 0);
  const contactFoul = firstContact < 0 || (group === -1 ? firstContact === 8 : groupOf(firstContact) !== group);
  let flags = scratch ? FOUL | BREAK_PLACEMENT | RESTORE_CUE : contactFoul ? FOUL : 0;
  if (potted.some(({ball}) => ball === 8)) {
    return {flags: flags === 0 && potted.length === 1 && group === 2 ? STRIKER_WINS : STRIKER_LOSES};
  }

  if (onBreak && !table.balls.some(ball => ball.cushions > 0)) flags |= RERACK | EXTRA_VISIT;
  if (flags && !(flags & PLACEMENT) && isEightBallSnookered(table, opponentGroup)) flags = SNOOKER;

  const groups = potted.map(({ball}) => groupOf(ball)).filter(pottedGroup => pottedGroup >= 0);
  if (!groups.length) return {flags};
  if (!flags && group === -1) {
    if (groups.some(pottedGroup => pottedGroup !== groups[0])) {
      return {flags: KEEP_TURN | ANNOUNCE_GROUPS | CHOOSE_GROUP};
    }
    return {flags: KEEP_TURN | ANNOUNCE_GROUPS, group: groups[0]};
  }
  const expectedGroup = group === -1 ? groupOf(potted[0].ball) : group;
  if (groups.some(pottedGroup => pottedGroup !== expectedGroup)) flags |= FOUL;
  return {flags: flags || KEEP_TURN};
}

export function resolveEightBallTimeout(table, ballInHand, opponentGroup) {
  const placements = [0, BREAK_PLACEMENT, FREE_PLACEMENT, CENTER_PLACEMENT];
  return isEightBallSnookered(table, opponentGroup) ? SNOOKER : FOUL | placements[ballInHand];
}
