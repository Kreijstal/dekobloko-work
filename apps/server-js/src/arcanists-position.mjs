import {once} from 'node:events';
import {MessageChannel} from 'node:worker_threads';

// The same pinned gamepack as ArcBridge. Read fields between completed
// simulation steps. Calling the game's deque methods mutates its cursor.
function ranges(length, occupied) {
  const edges = [];
  let inside = false;
  for (let i = 0; i < length; i++) {
    const next = occupied(i);
    if (next !== inside) {
      edges.push(i);
      inside = next;
    }
  }
  if (inside) edges.push(length);
  return edges;
}

export function arcanistsPosition(jvm, readField, {seat, ticksRemaining}) {
  const stat = (name, field) => jvm.classes[name]?.staticFields.get(field);
  const object = (ref, key) => ref?.fields && readField(ref.fields, key);
  const battle = stat('ArcBridge', 'battle:Lnf;');
  if (!battle || stat('ArcBridge', 'over:I') || stat('ArcBridge', 'ended:I')) return null;
  const get = name => object(battle, 'nf.' + name);
  if (!Number.isInteger(seat) || seat < 0 || seat >= get('q') || seat !== get('J') ||
      !Number.isInteger(ticksRemaining) || ticksRemaining < 1 || get('D') || get('Gb') || get('ub')) return null;
  const arena = {width: get('y'), height: get('H')};
  const pixels = object(get('Jb'), 'll.m');
  if (pixels?.length !== arena.width * arena.height / 4) throw new Error('Missing Arcanists terrain');
  const terrain = ranges(pixels.length, i => pixels[i] !== 0 && (pixels[i] & 255) !== 255);
  const units = [];
  const head = object(get('i'), 'vn.e');
  const next = node => object(node, 'pg.b');
  const seen = new Set([head]);
  for (let node = next(head); node && !seen.has(node); node = next(node)) {
    seen.add(node);
    const field = name => object(node, 'ml.' + name);
    const unit = {
      id: field('T'), seat: field('u'), type: field('jb'), hp: field('ib'), towerHp: field('q'),
      size: field('Y'), x: field('lb'), y: field('db'), pendingDamage: field('x'), moving: !!field('z'),
      effect: object(field('gb'), 'mi.I'),
    };
    const mask = object(field('w'), 'qb.A');
    const size = unit.size;
    if (mask && size > 0 && size % 2 === 0 && mask.length === size * size) {
      unit.mask = ranges(mask.length / 4, i => {
        const j = 2 * i + Math.floor(2 * i / size) * size;
        return !!((mask[j] | mask[j + 1] | mask[j + size] | mask[j + size + 1]) & 255);
      });
    }
    units.push(unit);
  }
  const slots = get('v')[seat], charges = get('vb')[seat], recharge = get('lb')[seat];
  const spells = [];
  for (let slot = 0; slot < slots.length; slot++) {
    const id = slots[slot];
    if (id >= 0) spells.push({id, slot, charges: charges[slot], recharge: recharge[slot],
      unlock: stat('le', 'd:[I')?.[id], castType: stat('rd', 'e:[I')?.[id]});
  }
  return {
    phase: 'battle', seat, current: seat, myTurn: true, selectedUnit: seat, round: get('jb'),
    players: get('q'), theme: get('O'), seed: get('Q'), teamMode: !!get('d'), openingRestricted: !!get('f'),
    fireLevel: get('x')[seat] === 0 ? Math.floor(get('X')[seat] / 20) : 0,
    ticksRemaining, canWalk: true, arena, terrain, units, spells,
  };
}

// A room worker's main reply channel is reserved for simulation steps.
// Return observations on their own port so they can never advance the
// room's step callback or become part of the replay.
export function replyArcanistsPosition(engine, {observe, reply}) {
  try {
    reply.postMessage({position: engine.observe(observe)});
  } catch (error) {
    reply.postMessage({error: error.message});
  } finally { reply.close(); }
}

export function createArcanistsRoomObserver(active) {
  let reading = false;
  return async ({seat} = {}) => {
    if (reading || !Number.isInteger(seat) || seat < 0 || seat >= 6) return null;
    const before = active(seat);
    if (!before || before.ticksRemaining <= 0) return null;
    const {worker, state, ticksRemaining} = before;
    const {port1, port2} = new MessageChannel();
    reading = true;
    try {
      worker.postMessage({observe: {seat, ticksRemaining}, reply: port2}, [port2]);
      const [result] = await once(port1, 'message', {signal: AbortSignal.timeout(2000)});
      if (result.error) throw new Error(result.error);
      const after = active(seat);
      // Another move on the same turn also replaces the state object.
      // Never use the old position, even if its round number still matches.
      if (!after || after.worker !== worker || after.state !== state || after.ticksRemaining <= 0 ||
          result.position?.seat !== seat || result.position.round !== after.state.round) return null;
      return {...result.position, ticksRemaining: after.ticksRemaining};
    } catch (error) {
      if (error.name === 'AbortError') return null;
      throw error;
    } finally {
      port1.close();
      port2.close();
      reading = false;
    }
  };
}
