// Bundle the same planner as the external agent. Only local computer
// matches install this hook. The Java battle owns all simulation changes.
import {proposeArcanistsMove} from './arcanists-player.mjs';
import {createField} from './arcanists-physics.mjs';

function plan(state, mask, out) {
  const [seat, round, players, width, height, fireLevel] = state;
  const terrain = [], units = [], spells = [];
  let solid = false;
  for (let i = 0; i < mask.length; i++) {
    const value = mask[i] & 255;
    const occupied = value !== 0 && value !== 255;
    if (occupied !== solid) terrain.push(i);
    solid = occupied;
  }
  if (solid) terrain.push(mask.length);
  let i = 6;
  for (let slot = 0; slot < 16; slot++) {
    const id = state[i++], charges = state[i++], recharge = state[i++], unlock = state[i++];
    if (id >= 0) spells.push({slot, id, charges, recharge, unlock});
  }
  while (i < state.length) {
    units.push({id: state[i++], seat: state[i++], type: state[i++], hp: state[i++],
      towerHp: state[i++], size: state[i++], x: state[i++], y: state[i++]});
  }
  // Limit walk search to one 51-step command, then aim from the predicted
  // footing. Both actions go into the practice engine's normal queue.
  const position = {phase: 'battle', seat, current: seat, myTurn: true, round, players,
    arena: {width, height}, fireLevel, units, terrain, spells, canWalk: true, ticksRemaining: 200};
  let move = proposeArcanistsMove(position);
  if (!move) return 0;
  if (move.kind !== 'walk') {
    out.set(move.fields);
    return 1;
  }
  const actor = units.find(u => u.id === seat);
  const field = createField(position, actor);
  const dx = move.fields[3] ? 1 : -1;
  for (let j = 0; j < move.fields[6]; j++) {
    actor.x += dx;
    actor.y = field.footing(actor.x, actor.y, 4);
  }
  out.set(move.fields);
  move = proposeArcanistsMove({...position, canWalk: false});
  if (!move) return 1;
  out.set(move.fields, 7);
  return 2;
}

export function installArcanistsPlanner(jvm, observeWizard) {
  jvm.jre.LocalArcPlanner = {methods: {
    'observe(IIII)V': (_jvm, _self, [seat, spell, hp, water]) =>
      observeWizard?.(seat, {spell, hp, underwater: !!water}),
    'plan([I[B[I)I': (_jvm, _self, args) => plan(...args.map(a => a.array ?? a)),
  }};
}
