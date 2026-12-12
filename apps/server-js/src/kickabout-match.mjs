import {existsSync} from 'node:fs';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {loadClub, playerStats} from './kickabout-club.mjs';
import {opening, fullState, deltaState} from './kickabout-packets.mjs';

const engine = {
  gamepack: path.resolve(process.env.KICKABOUT_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/kickabout.jar')),
  toolsDirectory: path.resolve(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools')),
};
const workers = new Set();
const limit = Number(process.env.KICKABOUT_MAX_MATCHES);
const maxWorkers = Number.isSafeInteger(limit) && limit > 0 ? limit : 2;
const phaseTimes = [1549, 799, 1049, 3049, -1, -1];

function updateStats(match) {
  match.stats = Buffer.concat(match.owners.map((owner, i) => playerStats(match.clubs[owner].squad[match.choices[i]])));
}

function selectTeams(match) {
  const {teams, clubs} = match;
  const counts = [0, 1].map(t => teams.filter(team => team === t).length);
  for (const [i, team] of teams.entries()) {
    if (team !== -1) continue;
    teams[i] = counts[0] <= counts[1] ? 0 : 1;
    counts[teams[i]]++;
  }
  if (!counts[0] || !counts[1]) teams[teams.length - 1] = counts[1] ? 0 : 1;
  match.captains = [teams.indexOf(0), teams.indexOf(1)];
  const pitch = clubs[match.captains[0]].pitch;
  match.surface = pitch & 15;
  match.tier = pitch >> 4;
  match.owners = [];
  match.choices = [];
  for (const team of [0, 1]) {
    const seats = teams.flatMap((t, i) => t === team ? [i] : []);
    for (let slot = 0; slot < 4; slot++) {
      match.owners.push(seats[slot % seats.length]);
      match.choices.push(-1);
    }
  }
  for (const seat of teams.keys()) fillLineup(match, seat);
  updateStats(match);
}

function fillLineup(match, seat) {
  const {owners, choices, clubs} = match;
  const club = clubs[seat];
  const used = new Set(choices.filter((_, i) => owners[i] === seat));
  const available = club.order.filter(index => club.squad[index] && !used.has(index));
  for (const [slot, owner] of owners.entries()) {
    if (owner === seat && choices[slot] < 0) choices[slot] = available.shift();
  }
}

function changeLineup(match, seat, value) {
  const {owners, choices} = match;
  if (value === -1) {
    if (!choices.some((id, i) => id < 0 && owners[i] === seat)) match.ready ^= 1 << seat;
    return;
  }
  if (value === -2) {
    fillLineup(match, seat);
  } else {
    const slot = match.teams[seat] * 4 + (value & 3);
    const choice = (value >> 2) - 1;
    if (owners[slot] !== seat || (choice !== -1 && !match.clubs[seat].squad[choice])) return;
    if (choice >= 0) {
      const other = choices.findIndex((id, i) => id === choice && owners[i] === seat);
      if (other >= 0) choices[other] = choices[slot];
    }
    choices[slot] = choice;
  }
  match.ready &= ~(1 << seat);
  updateStats(match);
}

export function createKickaboutMatch({members, options, send, abortMatch, finishMatch, startUnratedRematch,
  rated = false, rateResult, getRating}, getClub) {
  const [clock, league, exhibition, tournament] = options;
  if (tournament || league || members.length > 8) return;
  const players = new Set(members), watchers = new Set();
  const names = members.map(player => player.accountName);
  const clubs = members.map(player => loadClub(player.accountName, getClub(player)));
  const everyone = (1 << members.length) - 1;
  const match = {names, clubs, clock, rated, exhibition: !!exhibition};
  const events = [];
  const departed = new Set();
  const ping = names.map(() => 0);
  const awaitingPing = new Set();
  let timer, worker, pending, lastTick, pingSent, closed = false;
  function pingPlayers() {
    pingSent = performance.now();
    const packet = Buffer.alloc(4 + 2 * members.length);
    packet.writeUInt32BE(pingSent >>> 0);
    ping.forEach((delay, seat) => packet.writeUInt16BE(delay, 4 + 2 * seat));
    for (const player of players) awaitingPing.add(player);
    broadcast(74, packet);
  }
  function broadcast(opcode, payload) {
    for (const player of [...players, ...watchers]) send(player, opcode, payload);
  }
  function full() {
    for (const player of players) send(player, 69, fullState(match, members.indexOf(player)));
    for (const player of watchers) send(player, 69, fullState(match, -1));
  }
  function update(ticks, before) {
    const payload = deltaState(match, ticks, before);
    if (payload.length > 255) full();
    else broadcast(68, payload);
  }
  function stop() {
    clearInterval(timer);
    clearTimeout(pending);
    pending = null;
    if (worker) {
      workers.delete(worker);
      worker.terminate();
      worker = null;
    }
  }
  function fail(error) {
    if (closed) return;
    console.error('Kickabout simulation', error.message);
    abortMatch('Kickabout simulation stopped. Please try again.');
  }
  function enter(phase) {
    match.phase = phase;
    match.ready = 0;
    match.state.time = phaseTimes[phase];
    lastTick = performance.now();
    full();
  }
  function finish(winner) {
    stop();
    match.winner = winner;
    if (match.rated) {
      const places = match.teams.map(team => winner === -1 || team === winner ? 0 : 1);
      rateResult(members, places, winner === -1);
      match.ratings = members.map(player => getRating(player).rating);
    } else {
      finishMatch();
    }
    enter(5);
  }
  function received({state, before}) {
    clearTimeout(pending);
    pending = null;
    match.state = state;
    if (!before) {
      match.phase = 4;
      lastTick = performance.now();
      full();
    } else {
      update(match.ticks, before);
    }
    const active = state.status.map((p, i) => !p.s && !p.v ? match.teams[i] : -1);
    if (!active.includes(0)) return finish(active.includes(1) ? 1 : -1);
    if (!active.includes(1)) return finish(0);
    if (state.status.every(p => p.s || p.v || p.q)) return finish(-1);
    if (state.time <= 0) {
      const [home, away] = state.goal.j;
      finish(home === away ? -1 : home > away ? 0 : 1);
    }
  }
  function request(message) {
    pending = setTimeout(() => fail(Error('Match worker timed out')), 30000);
    worker.postMessage(message);
  }
  function advance() {
    if (pending || closed || match.phase === 5) return;
    if (performance.now() - pingSent >= 5000) pingPlayers();
    const ticks = Math.min(match.state.time, 6, Math.floor((performance.now() - lastTick) / 20));
    if (ticks <= 0) return;
    lastTick += ticks * 20;
    if (match.phase === 4) {
      match.ticks = ticks;
      request({ticks, events: events.splice(0)});
      return;
    }
    match.state.time -= ticks;
    const ready = match.phase === 2 ? 3 : everyone;
    if (match.state.time && match.ready !== ready) return update(ticks);
    if (match.phase === 0) selectTeams(match);
    if (match.phase < 3) return enter(match.phase + 1);
    for (const seat of members.keys()) fillLineup(match, seat);
    updateStats(match);
    request({setup: match});
  }
  function start() {
    if (!existsSync(engine.gamepack) || !existsSync(path.join(engine.toolsDirectory, 'src/core/jvm.js'))) {
      return abortMatch('This match requires the Kickabout gamepack and JavaScript JVM.');
    }
    if (clubs.some(club => club.squad.filter(Boolean).length < 4)) {
      return abortMatch('Each club needs at least four footballers.');
    }
    if (workers.size >= maxWorkers) return abortMatch('All Kickabout pitches are busy. Please try again shortly.');
    const active = new Worker(new URL('./kickabout-engine.mjs', import.meta.url), {workerData: {kickabout: engine}});
    worker = active;
    workers.add(active);
    active.on('message', response => {
      if (worker !== active) return;
      try { received(response); } catch (error) { fail(error); }
    });
    active.on('error', error => { if (worker === active) fail(error); });
    active.on('exit', code => {
      workers.delete(active);
      if (worker === active) fail(Error('Match worker exited with code ' + code));
    });
    match.ratings = members.map(player => getRating?.(player).rating ?? 0);
    match.teams = names.map((_, i) => i % 2);
    match.formations = [0, 0];
    match.state = {status: names.map(() => ({g: -1, p: -1}))};
    events.length = 0;
    selectTeams(match);
    for (const player of players) send(player, 64, opening(match, members.indexOf(player)));
    for (const player of watchers) send(player, 65, opening(match, -1));
    enter(members.length === 2 ? 1 : 0);
    pingPlayers();
    timer = setInterval(advance, 60);
  }
  function leave(player) {
    if (!players.delete(player)) return false;
    send(player, 66, []);
    if (match.rated && match.phase < 4) {
      abortMatch('The other player left before kickoff. Ratings are unchanged.');
      return false;
    }
    if (!players.size || match.phase < 4) return true;
    const seat = members.indexOf(player);
    departed.add(seat);
    if (match.phase === 4) events.push([6, seat, 0, 0, 0]);
    else {
      match.state.status[seat].v = 1;
      update(0);
    }
    return false;
  }
  function command(player, opcode, payload) {
    if (!players.has(player)) return;
    const seat = members.indexOf(player), value = payload[0];
    const {phase, teams, state} = match;
    const team = teams[seat];
    if (opcode === 57) {
      if (Buffer.from(payload).readUInt32BE() === (pingSent >>> 0) && awaitingPing.delete(player)) {
        ping[seat] = Math.min(5000, Math.round(performance.now() - pingSent));
      }
      return;
    }
    if (opcode === 75 && value === 0) return leave(player);
    if (phase === 5) {
      if (opcode !== 75 || value !== 3 || departed.size) return;
      state.status[seat].k ^= 1;
      if (!state.status.every(person => person.k)) return update(0);
      match.rated = false;
      startUnratedRematch();
      start();
      return;
    }
    if (phase === 4) {
      if (state.status[seat].s) return;
      if (opcode === 75 && (value === 1 || value === 2)) {
        if (!events.some(e => e[0] === 6 && e[1] === seat && e[2] === value)) events.push([6, seat, value, 0, 0]);
        return;
      }
      if (events.filter(e => e[1] === seat).length >= 8) return;
      if (opcode === 68 && value < 16) events.push([0, seat, value, 0, 0]);
      if (opcode === 70 && value < 8) events.push([1, seat, value, 0, 0]);
      if (opcode === 71) events.push([2, seat, value, payload[1], payload[2]]);
      return;
    }
    if (opcode === 75 && value === 1) {
      if (match.rated) return leave(player);
      return true;
    }
    if (phase === 0 && opcode === 72) {
      if (value === 2) match.ready ^= 1 << seat;
      else if (value < 2) {
        if (team === 1 - value) teams[seat] = -1;
        else if (teams.filter(t => t === value).length < 4) teams[seat] = value;
        match.ready &= ~(1 << seat);
      }
    } else if (phase === 1 && opcode === 75 && value === 4) {
      match.ready |= 1 << seat;
      state.status[seat].i = 1;
    } else if (phase === 2 && opcode === 73 && seat === match.captains[team] && !(match.ready & (1 << team))) {
      if (value === 2) match.ready |= 1 << team;
      else if (value < 2) match.formations[team] = Math.max(0, Math.min(7, match.formations[team] + (value ? 1 : -1)));
    } else if (phase === 3 && opcode === 74 && !pending) {
      changeLineup(match, seat, Buffer.from(payload).readInt16BE());
    }
  }
  return {
    start, command, leave,
    watch(player) {
      if (closed || match.phase === 5) return false;
      watchers.add(player);
      send(player, 65, opening(match, -1));
      send(player, 69, fullState(match, -1));
      return true;
    },
    unwatch(player) {
      if (watchers.delete(player)) send(player, 66, []);
    },
    close() {
      closed = true;
      stop();
      broadcast(66, []);
      players.clear();
      watchers.clear();
    },
  };
}
