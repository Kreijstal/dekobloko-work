import {planArcanistsTurn} from './arcanists-planner.mjs';
import {chargePower} from './arcanists-physics.mjs';

// Produce the seven action fields consumed by our own Arcanists engine.
// A caller owns its seat, sequence, clock, and the final legality check.
// Never mutate the engine or send anything while considering a move.
export function proposeArcanistsMove(position, {sequence = 0} = {}) {
  if (!Number.isInteger(sequence) || sequence < 0 || sequence > 65535) throw new Error('Invalid sequence');
  if (!position) return null;
  const plan = planArcanistsTurn(position);
  const {action} = plan;
  if (!action) return null;
  const {seat, round, seed} = position;
  const move = {seat, round, seed, kind: plan.kind};
  if (plan.kind === 'walk') {
    // Movement batches are capped by the engine. A longer walk needs
    // another observation before deciding whether to continue walking.
    const steps = Math.min(51, action.steps);
    return {...move, fields: [seat, sequence, 0, action.key === 'left' ? 0 : 1, 0, 158, steps]};
  }
  const spell = position.spells.find(s => s.slot === action.slot);
  const actor = position.units.find(u => u.id === seat);
  let a = -1000, b = 0;
  let power = chargePower(action.holdTicks ?? 100);
  if (plan.kind === 'tower' || plan.kind === 'shield' || plan.kind === 'flash') {
    a = actor.x;
    b = actor.y;
  } else if (plan.kind === 'gate' || plan.kind === 'rain') {
    a = action.x;
    b = action.y;
    if (plan.kind === 'gate') power = sequence & 255;
  } else if (plan.kind !== 'fireball' && plan.kind !== 'thunder') {
    throw new Error('Unsupported engine action');
  }
  return {...move, fields: [seat, action.x, action.y, a, b, spell.id, power]};
}

// Bind the adviser to a single training seat. It can only inspect a settled
// position for that seat, and it never takes over a different current player.
export function createArcanistsPlayer(engine, seat) {
  if (!Number.isInteger(seat) || seat < 0 || seat >= 6) throw new Error('Invalid player seat');
  if (typeof engine?.observe !== 'function') throw new Error('Expected an observable Arcanists engine');
  return {
    propose({ticksRemaining, sequence = 0} = {}) {
      if (ticksRemaining != null && (!Number.isInteger(ticksRemaining) || ticksRemaining < 1)) return null;
      const decide = position => {
        if (position?.seat !== seat || position.current !== seat) return null;
        return proposeArcanistsMove(position, {sequence});
      };
      // Direct engines are synchronous. Room workers supply their own
      // clock and resolve a fresh snapshot through a private reply port.
      const position = engine.observe({seat, ticksRemaining});
      return position?.then ? position.then(decide) : decide(position);
    },
  };
}
