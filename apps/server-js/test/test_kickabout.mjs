import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {editClub, kickaboutClub, loadClub, playerStats} from '../src/kickabout-club.mjs';
import {createKickaboutEngine} from '../src/kickabout-engine.mjs';
import {createKickaboutMatch} from '../src/kickabout-match.mjs';
import {deltaState, fullState} from '../src/kickabout-packets.mjs';

const name = 'A1B2C3D4E5F6';
const batch = (...actions) => Buffer.of(actions.length, ...actions.flatMap(action => [1, ...action]));
const change = (club, ...actions) => editClub(name, club, batch(...actions));

test('Kickabout transfers use squad order and independent shop counters, including rollover', () => {
  const order = [0, 1, 2, 3, 8, 7, 6, 5, 4];
  const initial = change({}, [9, ...order]);
  let club = change(initial, [0, 1, 0], [0, 1, 1], [0, 1, 0]);
  assert.deepEqual(club.shop.slice(8, 10), [2, 1]);
  assert.notDeepEqual(club.squad[8], club.squad[6]);
  assert.equal(club.squad[4], null);
  assert.equal(club.squad[5], null);
  assert.equal(club.money, 500);
  assert.equal(kickaboutClub(name, club).readUInt16BE(44), 0x1cf);
  const first = club.squad[8];
  for (let i = 2; i < 16; i++) club = change(club, [1, 8], [0, 1, 0]);
  assert.equal(club.shop[8], 0);
  club = change(club, [1, 8], [0, 1, 0]);
  assert.deepEqual(club.squad[8], first);
  const full = change(club, [0, 1, 3], [0, 1, 7]);
  assert.equal(change(full, [0, 1, 0]), null);
  assert.deepEqual(initial.squad.slice(4), Array(5).fill(null));
});

test('Kickabout rejects invalid batches without changing the saved roster, inventory or balance', () => {
  const club = change({}, [0, 1, 1], [2, 4, 0, 4]);
  assert.equal(club.money, 400);
  const before = structuredClone(club);
  for (const invalid of [[0, 0, 0], [0, 2, 1], [0, 1, 8], [0, 1], [1, 6], [1, 9], [2, 1, 1, 4],
    [2, 6, 0, 4], [2, 0, 0, 1], [2, 0, 0, 111], [2, 0, 0, 22], [3, 1, 0], [3, 0, 3], [3, 8, 0]]) {
    assert.equal(change(club, [2, 0, 0, 6], [0, 1, 3], invalid), null, JSON.stringify(invalid));
    assert.deepEqual(club, before);
  }
  assert.equal(editClub(name, club, Buffer.of(1, 1, 1, 0, 1)), null);
  const sold = change(club, [1, 4]);
  assert.equal(sold.money, 405);
  assert.equal(sold.squad[4], null);
  assert.equal(change(sold, [1, 4]), null);
  club.squad[0].experience = 200;
  club.squad[0].speed = 99;
  assert.equal(change(club, [3, 0, 1], [3, 0, 1]), null);
  const upgraded = change(club, [3, 0, 1], [3, 0, 0]);
  assert.equal(upgraded.squad[0].speed, 100);
  assert.equal(upgraded.squad[0].experience, 0);
  assert.equal(change(upgraded, [3, 0, 2]), null);
});

const pack = process.env.KICKABOUT_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/kickabout.jar');
test('Kickabout matches the original club for 896 offers, 111 trinkets and sales, and all three upgrades', {
  skip: !existsSync(pack) || spawnSync('javac', ['-version']).status !== 0,
}, t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'kickabout-shop-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const classpath = [directory, pack, path.join(import.meta.dirname, '../../../lib/dekobloko-stubs.jar')].join(path.delimiter);
  const probe = path.join(import.meta.dirname, 'KickaboutClubProbe.java');
  const compile = spawnSync('javac', ['--release', '8', '-cp', classpath, '-d', directory, probe]);
  assert.equal(compile.status, 0, String(compile.stderr));
  const records = [];
  function add(club) {
    assert.ok(club);
    const bytes = kickaboutClub(name, club);
    records.push(Buffer.of(bytes.length >> 8, bytes.length), bytes);
  }
  const money = 1000000;
  for (let league = 0; league < 7; league++) {
    for (let slot = 0; slot < 8; slot++) {
      for (let count = 0; count < 16; count++) {
        const shop = Array(80).fill(0);
        shop[8 * (league + 1) + slot] = count;
        add(change({money, league, shop}, [0, league + 1, slot]));
      }
    }
  }
  for (let id = 0; id < 111; id++) {
    const club = change({money, flags: 1});
    let equipped;
    for (let shape = 0; shape < 4; shape++) {
      club.squad[0].gear = [shape];
      const result = change(club, [2, 0, 0, id]);
      if (!result) continue;
      assert.equal(equipped, undefined);
      records.push(Buffer.of(shape));
      equipped = result;
    }
    add(equipped);
    add(change(equipped, [1, 0]));
    if (id === 105 || id === 106) assert.equal(change({...equipped, flags: 0}, [2, 0, 0, id]), null);
  }
  for (let stat = 0; stat < 3; stat++) {
    const club = change({});
    club.squad[0].experience = 125;
    add(change(club, [3, 0, stat]));
  }
  const native = spawnSync('java', ['-Djava.awt.headless=true', '-cp', classpath, 'KickaboutClubProbe', 'shop'],
    {input: Buffer.concat(records), timeout: 10000});
  assert.equal(native.status, 0, String(native.stderr));
});

const toolsDirectory = process.env.JAVA_TOOLS_DIR || path.resolve(import.meta.dirname, '../../../../java-tools');
test('Kickabout original Java client decodes live play, inputs and mid-match snapshots with matching checksums', {
  skip: !existsSync(pack) || !existsSync(path.join(toolsDirectory, 'src/core/jvm.js')) ||
    spawnSync('javac', ['-version']).status !== 0, timeout: 60000,
}, async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'kickabout-match-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const classpath = [directory, pack, path.join(import.meta.dirname, '../../../lib/dekobloko-stubs.jar')].join(path.delimiter);
  const probe = path.join(import.meta.dirname, 'KickaboutMatchProbe.java');
  const compile = spawnSync('javac', ['--release', '8', '-cp', classpath, '-d', directory, probe]);
  assert.equal(compile.status, 0, String(compile.stderr));
  const names = ['A', 'B', 'C', 'D'];
  const clubs = names.map(name => loadClub(name));
  const owners = [0, 2, 0, 2, 1, 3, 1, 3], choices = [0, 1, 2, 3, 0, 1, 2, 3];
  const stats = Buffer.concat(owners.map((owner, i) => playerStats(clubs[owner].squad[choices[i]])));
  const match = {names, clubs, owners, choices, stats, teams: [0, 1, 0, 1], captains: [0, 1],
    clock: 0, exhibition: false, surface: 1, tier: 0, formations: [1, 3], ready: 0,
    state: {status: names.map(() => ({g: -1, p: -1})), time: 799}};
  const records = [];
  function record(opcode, payload) {
    if (opcode === 68) assert.ok(payload.length <= 255);
    const header = Buffer.alloc(11);
    header[0] = opcode;
    header.writeInt32BE(match.state.checksum ?? 0, 1);
    header.writeInt32BE(match.state.time, 5);
    header.writeUInt16BE(payload.length, 9);
    records.push(header, payload);
  }
  for (match.phase = 0; match.phase < 4; match.phase++) {
    record(69, fullState(match, 0));
    record(68, deltaState(match, 3));
  }
  const engine = await createKickaboutEngine({gamepack: pack, toolsDirectory});
  match.state = (await engine({setup: match})).state;
  record(69, fullState(match, 0));
  let changed = false;
  for (let i = 0; i < 4017; i++) {
    const ticks = i === 0 ? 141 : 3;
    const events = [[0, i % 4, 1 << (i % 4), 0, 0], [1, (i + 1) % 4, i % 8, 0, 0]];
    if (i % 3 === 0) events.push([2, 0, 7, -51, 96]);
    const {state, before} = await engine({ticks, events});
    changed ||= before.checksum !== state.checksum;
    match.state = state;
    record(68, deltaState(match, ticks, before));
    if (i % 500 === 40) record(69, fullState(match, 0));
  }
  assert.ok(changed);
  assert.equal(match.state.time, 0);
  match.phase = 5;
  match.winner = -1;
  match.state.time = -1;
  match.state.checksum = 0;
  record(69, fullState(match, 0).subarray(0, -1)); // MatchScreen reads the trailing statistics flag.
  const native = spawnSync('java', ['-Djava.awt.headless=true', '-cp', classpath, 'KickaboutMatchProbe', ...names],
    {input: Buffer.concat(records)});
  assert.equal(native.status, 0, String(native.stderr));
  assert.equal(+native.stdout, records.length / 2);
});

test('Kickabout eight-player team selection, lineup ownership, departure and team resignation', {
  skip: !existsSync(pack) || !existsSync(path.join(toolsDirectory, 'src/core/jvm.js')), timeout: 30000,
}, async t => {
  const members = [...'ABCDEFGH'].map(accountName => ({accountName}));
  const packets = [];
  let failure, finished = false;
  const match = createKickaboutMatch({members, options: [0, 0, 0, 0],
    send(player, opcode, payload) {
      if (player === members[7]) packets.push({opcode, payload: Buffer.from(payload)});
    },
    finishMatch() { finished = true; },
    abortMatch(reason) { failure = reason; },
  }, () => ({}));
  t.after(() => match.close());
  function send(seat, opcode, ...values) {
    match.command(members[seat], opcode, Buffer.of(...values));
  }
  async function next(opcode) {
    for (let i = 0; i < 1500; i++) {
      if (failure) assert.fail(failure);
      while (packets.length) {
        const packet = packets.shift();
        if (packet.opcode === opcode) return packet.payload;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('Timed out waiting for opcode ' + opcode);
  }
  async function phase(expected) {
    const packet = await next(69);
    assert.equal(packet[19] >>> 5, expected);
    return packet;
  }
  match.start();
  await phase(0);
  // Swap the first two participants, leaving both teams full.
  for (const seat of [0, 1, 0, 1]) send(seat, 72, 1 - seat);
  for (const seat of members.keys()) send(seat, 72, 2);
  const loaded = await phase(1);
  assert.equal((loaded.readUInt16BE(19) >>> 5) & 255, 0b10010101);
  for (const seat of members.keys()) send(seat, 75, 4);
  await phase(2);
  for (const seat of [0, 1]) send(seat, 73, 2);
  await phase(3);
  send(1, 74, 0, 0); // Remove and refill the first home slot.
  send(1, 74, 255, 254);
  send(1, 74, 0, 13); // Cannot change another participant's slot.
  send(1, 74, 0, 12); // Select own third player.
  for (const seat of members.keys()) send(seat, 74, 255, 255);
  const kickoff = await phase(4);
  // 8 * 19 bits of ratings, phase, teams, pitch, kits, formations, owners and IDs.
  const stats = Math.ceil((8 * 19 + 3 + 8 + 34 + 30 + 32) / 8);
  assert.deepEqual(kickoff.subarray(stats, stats + 13), playerStats(loadClub('B').squad[2]));
  assert.deepEqual(kickoff.subarray(stats + 13, stats + 26), playerStats(loadClub('C').squad[0]));
  assert.equal(match.leave(members[1]), false);
  await next(68);
  assert.equal(finished, false);
  for (const seat of [2, 4, 6]) send(seat, 75, 1);
  const result = await phase(5);
  assert.equal(result[stats + 8 * 13] >>> 5, 4); // Away won.
  assert.equal(finished, true);
});
