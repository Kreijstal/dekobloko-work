import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {openGamepackBridge} from './gamepack-bridge.mjs';
import {arcanistsPosition, replyArcanistsPosition} from './arcanists-position.mjs';
import path from 'node:path';
import {isMainThread, parentPort, workerData} from 'node:worker_threads';
import js5 from './js5.js';

// The obfuscated signatures below target the exact gamepack identified by the catalog.
// The JS compiler and JVM run it in-process. No Java installation is required.
const packHash = '1c238e66071fdafef71cad4bd8c09a0162b6809debab287503e83937598986cd';
// Expose Battle's package-private operations and scene archive to the JS JVM.
// The guard arguments and the order of updates follow BattleScreen's backup
// simulation, which is the one the client uses for its turn checksums.
const binding = `
class ArcBridge extends tl {
  static byte[] index, group;
  static nf battle;
  static int[] input, awards;
  static int opcode, accepted, animationTicks, current, round, checksum, ended, over, live;
  int a(int id, byte guard) { return 100; }
  jk d(byte guard) { return new jk(index, mj.a(index.length, (byte)-104, index), null); }
  byte[] a(int id, boolean guard) { return id == 0 ? group : null; }

  static void load(String[] names) {
    if (battle == null) dh.a(new eg(new ArcBridge(), false, 0), (byte)-66);
    // Online Battle checks the multiplayer page sentinel before applying
    // Arcane Zero Shield's first-round restriction to all wizards.
    mj.p = -1;
    int size = names.length;
    int[][] colors = new int[size][18];
    int[][] spells = new int[size][16];
    int pos = 6;
    for (int i = 0; i < size; i++) {
      for (int j = 0; j < 18; j++) colors[i][j] = input[pos++];
      for (int j = 0; j < 16; j++) spells[i][j] = input[pos++];
    }
    int[] prestige = new int[size];
    for (int i = 0; i < size; i++) prestige[i] = input[pos++];
    battle = new nf(false, false, input[0], input[1], input[2] != 0, names, input[3],
      input[4], colors, spells, prestige, input[5], new boolean[size]);
    battle.p(63);
    battle.c(true);
    over = 0;
  }

  static boolean legal(int unitId, int spell, int x, int y) {
    ml unit = battle.a(unitId, true);
    if (unit == null || unit.u != current || unit.ib <= 0) return false;
    if (spell == 158) return true;
    if (spell == 159) return unitId == current;
    if (!battle.a(spell, true, unitId)) return false;
    int kind = rd.e[spell];
    if (kind == 2 || kind == 4) return battle.a(unit, y, x, -129, spell);
    if (kind == 3) return battle.a(unit, unit.i((byte)-111), unit.f(-80), -129, spell);
    return true;
  }

  public static void main(String[] names) {
    if (input == null) return;
    accepted = 1;
    animationTicks = 0;
    if (opcode == 57) load(names);
    if (opcode == 61) {
      battle.t(-111);
      battle.e((byte)72);
      battle.f((byte)-20);
    }
    if (opcode == 63) {
      if (!legal(input[0], input[5], input[1], input[2])) {
        accepted = 0;
        return;
      }
      battle.a(current, input[5], (byte)-107, input[6], input[1], input[2], input[4], input[0], input[3]);
      animationTicks = battle.e((byte)72);
    }
    if (opcode == 64) battle.e(true);
    if (opcode == 65) {
      battle.b((byte)88, input[0]);
      battle.e((byte)72);
    }
    if (opcode == 66) battle.c(-1);
    if (opcode == 61 || opcode == 63 || opcode == 65) {
      if (battle.b(input[input.length - 1], -93)) over = 1;
    }
    if (opcode == 67) {
      battle.a(-1, (byte)63, input[0]);
      over = 1;
    }
    if (over != 0) {
      awards = new int[battle.q];
      for (int i = 0; i < battle.q; i++) awards[i] = battle.d(-108, i);
    }
    current = battle.d(false);
    round = battle.n((byte)-75);
    ended = battle.a(true) ? 1 : 0;
    if (opcode == 66) checksum = battle.o(4);
    live = 0;
    for (int i = 0; i < battle.q; i++) {
      if (battle.a(i, true) != null) live |= 1 << i;
    }
  }
}
`;

function container(file) {
  const data = Buffer.from(js5._decompress(readFileSync(file)));
  const bytes = Buffer.alloc(5 + data.length);
  bytes.writeUInt32BE(data.length, 1);
  data.copy(bytes, 5);
  return new Int8Array(bytes);
}

export async function createArcanistsEngine({assetDirectory, gamepack, toolsDirectory}) {
  const jvm = await openGamepackBridge({gamepack, toolsDirectory, packHash, binding, name: 'ArcBridge',
    signatures: ['tl', 'jk', 'mj', 'dh', 'eg', 'nf', 'ml', 'rd']});
  const fields = jvm.classes.ArcBridge.staticFields;
  fields.set('index:[B', container(path.join(assetDirectory, '255-1.bin')));
  fields.set('group:[B', container(path.join(assetDirectory, '1-0.bin')));
  let canObserve = false, readField;
  const step = async ({opcode, input, names}) => {
    canObserve = false;
    fields.set('opcode:I', opcode);
    fields.set('input:[I', Int32Array.from(input));
    await jvm.run('ArcBridge', {args: names});
    const result = Object.fromEntries(['accepted', 'animationTicks', 'current', 'round', 'checksum', 'ended', 'over', 'live']
      .map(key => [key, fields.get(key + ':I')]));
    if (result.over) result.awards = Array.from(fields.get('awards:[I'));
    canObserve = (opcode === 61 || opcode === 63) && !result.over && !result.ended;
    return result;
  };
  // Only a local caller can request a snapshot. There is no new network
  // command and normal matches incur no terrain-copy or planning cost.
  step.observe = options => {
    if (!canObserve) return null;
    readField ??= createRequire(path.join(toolsDirectory, 'package.json'))('./src/core/objectModel').readField;
    return arcanistsPosition(jvm, readField, options);
  };
  return step;
}

if (!isMainThread && workerData?.arcanists) {
  const step = await createArcanistsEngine(workerData.arcanists);
  // Only one step is in flight per room. A reply is required before the next request.
  parentPort.on('message', async request => {
    if (request.observe) return replyArcanistsPosition(step, request);
    parentPort.postMessage(await step(request));
  });
}
