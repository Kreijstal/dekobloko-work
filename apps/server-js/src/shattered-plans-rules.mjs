import {shatteredRandom, SOL_SYSTEM} from './shattered-plans-map.mjs';

const SIMPLE_GARRISONS = 4;
const UNIFIED_TERRITORIES = 32;
const DESTRUCTIBLE_NETS = 64;
const POINTS_TARGETS = [800, 400, 200, 120, 80];

function territory(owner, capital, systems, map) {
  const resources = [0, 0, 0, 0];
  for (const id of systems) {
    for (const [type, amount] of map.systems[id].resources.entries()) resources[type] += amount;
  }
  const minimum = Math.min(...resources);
  return {owner, capital, systems, production: Math.max(0, minimum), surplus: resources.map(value => value - minimum)};
}

function updateTerritories(state) {
  for (const [seat, player] of state.players.entries()) {
    const remaining = new Set(player.owned);
    const forces = [];
    const oldCapitals = player.territories.map(force => force.capital).filter(id => remaining.has(id));
    for (const capital of [...oldCapitals, ...player.owned]) {
      if (!remaining.delete(capital)) continue;
      const systems = [capital];
      for (const id of systems) {
        for (const neighbor of state.map.systems[id].neighbors) {
          if (remaining.delete(neighbor)) systems.push(neighbor);
        }
      }
      forces.push(territory(seat, capital, systems, state.map));
    }
    player.territories = forces;
    player.combined = territory(seat, player.owned[0], player.owned, state.map);
  }
}

export function newShatteredGame(map, members, [, clock, gameType, size, classic]) {
  const players = members.map(({accountName}, seat) => ({
    name: accountName, owned: [map.capitals[seat]], territories: [], research: [0, 0, 0, 0], offers: 0, points: 0,
  }));
  const state = {map, players, clock, gameType, rules: classic ? 11 : 111,
    pointsTarget: gameType === 2 ? POINTS_TARGETS[size] : gameType === 3 ? 50 : undefined,
    turn: 0, defeated: 0, resigned: 0, drawVotes: 0, year: [0, 0], links: [],
    pacts: players.map(() => players.map(() => 0))};
  updateTerritories(state);
  return state;
}

function activeForces(state, player) {
  return state.rules & UNIFIED_TERRITORIES ? [player.combined] : player.territories;
}

export function validOrders(state, seat, orders) {
  const {map, players, pacts} = state;
  const player = players[seat];
  const troops = map.systems.map(system => system.garrison);
  const forces = activeForces(state, player);
  const budgets = new Map(forces.map(force => [force, force.production]));
  for (const {kind, target, type, source, quantity} of orders) {
    const system = map.systems[target];
    if (kind === 'build') {
      const force = forces.find(force => force.systems.includes(target));
      if (!force || quantity > budgets.get(force)) return false;
      budgets.set(force, budgets.get(force) - quantity);
      troops[target] += quantity;
    } else if (kind === 'project') {
      if (player.research[type] < 5) return false;
      if (type !== 2 && system.owner !== seat) return false;
      if (type === 1 && system.score !== 0) return false;
      if (type === 2 && system.owner !== seat && !system.neighbors.some(id => map.systems[id].owner === seat)) return false;
      // The first endpoint on the wire is friendly. The second may be any other system.
      if (type === 3 && (source === null || source === target)) return false;
    }
  }
  for (const {kind, source, target, quantity} of orders) {
    if (kind !== 'move') continue;
    const from = map.systems[source];
    const to = map.systems[target];
    if (from.owner !== seat || quantity > troops[source] || pacts[seat][to.owner]) return false;
    if (!from.neighbors.includes(target) &&
        !player.territories.some(force => force.systems.includes(source) && force.systems.includes(target))) return false;
    troops[source] -= quantity;
  }
  return true;
}

function buildAndResearch(state, orders, seed) {
  const {players, map} = state;
  for (const [seat, player] of players.entries()) {
    if (state.defeated & (1 << seat)) continue;
    const researchWeights = [1, 1, 1, 1];
    for (const force of activeForces(state, player)) {
      let spare = force.production;
      for (const order of orders) {
        if (order.kind !== 'build' || !force.systems.includes(order.target)) continue;
        map.systems[order.target].garrison += order.quantity;
        spare -= order.quantity;
      }
      if (spare) map.systems[force.capital].garrison += spare;
      for (const [type, surplus] of force.surplus.entries()) researchWeights[type] += surplus;
    }
    const random = shatteredRandom((seat + 1) ^ seed);
    let roll = random.below(researchWeights.reduce((a, b) => a + b, 0));
    for (const [type, weight] of researchWeights.entries()) {
      if (roll < weight) {
        player.research[type] = Math.min(5, player.research[type] + 1);
        break;
      }
      roll -= weight;
    }
  }
}

function bestRoll(fighters, random) {
  let best = fighters[0];
  let score = random.next();
  for (const fighter of fighters.slice(1)) {
    const roll = random.next();
    if (roll > score) {
      best = fighter;
      score = roll;
    }
  }
  return best;
}

function swapRemove(list, index) {
  list[index] = list.at(-1);
  list.pop();
}

function fight(counts, pacts, random) {
  const fighters = counts.flatMap((amount, id) => amount ? [id] : []);
  const enemies = counts.map((_, id) => fighters.filter(other => other !== id && !pacts[id]?.[other]));
  function removeUnopposed() {
    for (let i = 0; i < fighters.length;) {
      if (enemies[fighters[i]].length === 0) swapRemove(fighters, i);
      else i++;
    }
  }
  removeUnopposed();
  while (fighters.length > 1) {
    const opponents = enemies[bestRoll(fighters, random)];
    const hit = opponents[random.below(opponents.length)];
    if (--counts[hit] > 0) continue;
    swapRemove(fighters, fighters.indexOf(hit));
    for (const fighter of fighters) {
      const index = enemies[fighter].indexOf(hit);
      if (index >= 0) swapRemove(enemies[fighter], index);
    }
    removeUnopposed();
  }
}

function changeOwner(state, system, owner) {
  if (system.owner === owner) return;
  if (system.owner >= 0) {
    const owned = state.players[system.owner].owned;
    owned.splice(owned.indexOf(system.id), 1);
  }
  system.owner = owner;
  if (owner < 0) return;
  const player = state.players[owner];
  player.owned.push(system.id);
  if (owner !== system.lastOwner && system.resources[0] >= 0) {
    for (const [type, amount] of system.resources.entries()) player.research[type] = Math.min(5, player.research[type] + amount);
  }
}

function resolveBattles(state, moves, seed) {
  const {map, players, pacts} = state;
  const arrivals = map.systems.map(() => []);
  const returned = map.systems.map(() => 0);
  const evacuated = map.systems.map(() => 0);
  for (const {source, target, quantity} of moves) {
    arrivals[target].push({source, quantity, seat: map.systems[source].owner});
    map.systems[source].garrison -= quantity;
  }
  const neutral = players.length;
  for (const system of map.systems) {
    const owner = system.owner < 0 ? neutral : system.owner;
    const ships = Array(players.length + 1).fill(0);
    ships[owner] = system.garrison;
    for (const fleet of arrivals[system.id]) ships[fleet.seat] += fleet.quantity;
    if (!arrivals[system.id].some(fleet => fleet.seat !== owner)) {
      system.garrison = ships[owner];
      continue;
    }
    const random = shatteredRandom(system.id ^ seed);
    const survivors = ships.slice();
    if (system.net) survivors[owner] *= 2;
    fight(survivors, pacts, random);
    if (system.net) survivors[owner] = Math.max(owner !== neutral && survivors[owner] > 0 ? 1 : 0, survivors[owner] >> 1);
    if (owner !== neutral) {
      if (survivors[owner]) returned[system.id] += (ships[owner] - survivors[owner]) >> 1;
      else evacuated[system.id] = ships[owner] >> 1;
    }
    for (const {source, quantity, seat} of arrivals[system.id]) {
      if (seat !== owner) returned[source] += Math.floor(quantity * (ships[seat] - survivors[seat]) / ships[seat] / 2);
    }
    if (survivors[owner]) {
      system.garrison = survivors[owner];
      for (const {source, quantity, seat} of arrivals[system.id]) {
        if (seat !== owner) returned[source] += Math.floor(quantity * survivors[seat] / ships[seat]);
      }
      continue;
    }
    const candidates = players.flatMap((_, seat) => survivors[seat] > 0 ? [seat] : []);
    const remaining = survivors.slice();
    while (candidates.length > 1) {
      const losing = bestRoll(candidates, random);
      if (--remaining[losing] === 0) swapRemove(candidates, candidates.indexOf(losing));
    }
    const victor = candidates[0] ?? -1;
    changeOwner(state, system, victor);
    system.garrison = remaining[victor] ?? 0;
    for (const {source, quantity, seat} of arrivals[system.id]) {
      const returning = survivors[seat] - (seat === victor ? system.garrison : 0);
      returned[source] += Math.floor(quantity * returning / ships[seat]);
    }
  }
  return {returned, evacuated};
}

function collapseAndRetreat(state, {returned, evacuated}, seed) {
  const {map, rules} = state;
  const collapsed = new Set();
  let before;
  do {
    before = collapsed.size;
    for (const system of map.systems) {
      if (system.owner < 0 || collapsed.has(system.id)) continue;
      const minimum = rules & SIMPLE_GARRISONS ? 1 :
        system.neighbors.filter(id => map.systems[id].owner !== system.owner || collapsed.has(id)).length;
      if (system.garrison < minimum) collapsed.add(system.id);
    }
  } while (collapsed.size !== before);
  function relocate(system, count, owner) {
    const choices = system.neighbors.filter(id => map.systems[id].owner === owner && !collapsed.has(id));
    if (!choices.length) return;
    const random = shatteredRandom(system.id ^ seed);
    for (let i = 0; i < count; i++) map.systems[choices[random.below(choices.length)]].garrison++;
  }
  for (const system of map.systems) {
    if (evacuated[system.id]) relocate(system, evacuated[system.id], system.lastOwner);
    if (system.owner < 0) continue;
    if (system.owner === system.lastOwner && !collapsed.has(system.id)) system.garrison += returned[system.id];
    system.lastOwner = system.owner;
  }
  for (const system of map.systems) {
    if (!collapsed.has(system.id)) continue;
    relocate(system, system.garrison, system.owner);
    changeOwner(state, system, -1);
    system.garrison = 0;
  }
}

function prepareProjects(state, orders) {
  const systems = state.map.systems;
  for (const {kind, type, target} of orders) if (kind === 'project' && type === 0) systems[target].net = true;
  const bombed = new Set();
  for (const {kind, type, seat, target} of orders) {
    if (kind !== 'project') continue;
    const system = systems[target];
    if (type === 2) {
      if (system.owner === seat || state.pacts[seat][system.owner]) continue;
      if (system.net && (state.rules & DESTRUCTIBLE_NETS)) system.net = false;
      else system.garrison = Math.floor(system.garrison / 2);
      bombed.add(target);
    }
    state.players[seat].research[type] = 0;
  }
  return bombed;
}

function finishProjects(state, orders, seed) {
  const systems = state.map.systems;
  for (const {kind, type, source, target} of orders) {
    if (kind !== 'project') continue;
    const site = systems[target];
    if (type === 1 && site.score === 0) {
      const random = shatteredRandom(site.id ^ seed);
      site.resources.fill(1);
      site.resources[random.below(4)]++;
      site.resources[random.below(4)]++;
      site.score = 1;
    }
    if (type === 3 && !site.neighbors.includes(source)) {
      const a = Math.min(source, target);
      const b = Math.max(source, target);
      systems[a].neighbors.push(b);
      systems[b].neighbors.push(a);
      for (const id of [a, b]) systems[id].neighbors.sort((x, y) => x - y);
      state.links.push({a, b, turns: 4});
    }
  }
  state.links = state.links.filter(link => {
    if (--link.turns > 0) return true;
    systems[link.a].neighbors = systems[link.a].neighbors.filter(id => id !== link.b);
    systems[link.b].neighbors = systems[link.b].neighbors.filter(id => id !== link.a);
    return false;
  });
}

export function resolveShatteredTurn(state, orders, seed) {
  buildAndResearch(state, orders, seed);
  const bombed = prepareProjects(state, orders);
  const moves = orders.filter(order => order.kind === 'move' && !bombed.has(order.source));
  collapseAndRetreat(state, resolveBattles(state, moves, seed), seed);
  finishProjects(state, orders, seed);
  updateTerritories(state);
  for (const [seat, player] of state.players.entries()) {
    if (!player.owned.length) state.defeated |= 1 << seat;
    for (const [other, turns] of state.pacts[seat].entries()) if (turns) state.pacts[seat][other]--;
  }
  if ((state.gameType === 1 || state.pointsTarget) && state.players.filter(player => player.owned.length).length >= 2) {
    for (const player of state.players) {
      if (!player.owned.length) player.points = -1;
      else if (state.gameType === 2) {
        for (const id of player.owned) player.points += Math.max(1, state.map.systems[id].score);
      } else if (state.gameType === 3) {
        for (const id of player.owned) {
          const system = state.map.systems[id];
          if (system.score === 2) player.points -= system.resources[0];
        }
      }
    }
    if (state.gameType === 1) {
      const holder = state.map.systems[SOL_SYSTEM].owner;
      if (holder >= 0) state.players[holder].points++;
    }
  }
  state.turn++;
}

export function shatteredObjectiveLeaders(state, alive) {
  if (state.gameType === 0) return undefined;
  const best = Math.max(...alive.map(seat => state.players[seat].points));
  if (state.gameType === 1 ? state.turn < 20 : best < state.pointsTarget) return undefined;
  const leaders = alive.filter(seat => state.players[seat].points === best);
  if (state.gameType === 1) {
    const holder = state.map.systems[SOL_SYSTEM].owner;
    if (leaders.includes(holder)) return [holder];
  }
  return leaders;
}

export function resignShatteredSeat(state, seat) {
  state.resigned |= 1 << seat;
  state.defeated |= 1 << seat;
  for (const id of [...state.players[seat].owned]) changeOwner(state, state.map.systems[id], -1);
  updateTerritories(state);
}

export function shatteredChecksum({players, map, resigned, defeated, drawVotes, year, pacts, links}) {
  let result = 305494461 ^ (resigned << 11) ^ (defeated * 5 << 7) ^ (drawVotes * 13 << 19);
  for (const [seat, player] of players.entries()) {
    for (const [type, shift] of [0, 3, 7, 19].entries()) result += player.research[type] << (seat + shift);
    for (const [other, turns] of pacts[seat].entries()) result += turns << ((other * 5 + seat * 7) % 11);
  }
  for (const {id, neighbors, resources, net, garrison} of map.systems) {
    let value = net ? 79 : 0;
    for (const [i, neighbor] of neighbors.entries()) value += 23 * (i + 1) * neighbor;
    for (const [i, resource] of resources.entries()) value += resource * (13 << (i * 3));
    result += 17 * (id + 1) * (value + 37 * garrison);
  }
  for (const {a, b, turns} of links) result += 23 * ((b + 17) * (a + 13) ^ turns * 31);
  return (result ^ (47 * year[0]) ^ (61 * year[1])) >>> 0;
}
