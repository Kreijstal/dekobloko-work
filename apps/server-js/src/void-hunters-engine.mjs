import {isMainThread, parentPort, workerData} from 'node:worker_threads';
import {openGamepackBridge} from './gamepack-bridge.mjs';

const packHash = '4bb086ef9b0ec1f6f5362df92d634a2b4d997b4b5037f213fd3d5e5ea219bba4';

// Carousel's advanceSimulation reads only the previous slot's player array.
// Copy that array before each step and keep one world in place. The server
// only steps forward. Predicting clients retain their full rollback history.
// The checksum covers the compact GameSnapshot. Joining spectators need the
// full CommonGameState with the current tick, followed by outstanding actions.
const binding = `
class VoidBridge {
  static int[] input;
  static byte[] actions, snapshot;
  static int tick, crc, phase, size;
  static mib timeline;
  static oma game;

  static void init(String[] args) {
    if (game==null) {
      pcb.a(114,false,false);
      dva.e((byte)117);
      coa settings=new coa();
      settings.a((byte)-65);
      fwa.g=settings;
    }
    oma state=new oma(args,-1,input[0],input[1],true);
    game=state;
    timeline=state.l;
  }

  static void save(oma state) {
    faa packet=new faa(snapshot);
    packet.q(-127);
    state.b(packet,-114);
    packet.r(32712);
    size=packet.e;
  }

  static void run(mib sim) {
    int pos=0;
    int index=4;
    tja slot=sim.b(28120);
    tja players=new tja();
    tja previous=new tja();
    for (int i=0;i<input[2];i++) {
      players.c=slot.c;
      players.b((byte)77,previous);
      slot.a(false,sim.g);
      while (index<input.length && input[index]==sim.g) {
        faa packet=new faa(actions);
        packet.e=pos;
        packet.p(-23497);
        hna event=new hna();
        event.a(packet,false);
        event.a((byte)-122,game,slot);
        pos+=input[index+1];
        index+=2;
      }
      slot.a(previous,sim.g,1,true);
      sim.g=sim.g+1;
    }
    tick=sim.g;
    crc=tmb.a(slot,(byte)-9);
    rsb snap=(rsb)slot;
    lbb mission=snap.e;
    phase=mission.e(8);
    if (input[3]!=0) save(game);
  }

  public static void main(String[] args) {
    if (input==null) return;
    if (args.length>0) init(args);
    run(timeline);
  }
}
`;

export async function createVoidHuntersEngine({gamepack, toolsDirectory}) {
  const jvm = await openGamepackBridge({gamepack, toolsDirectory, packHash, binding, name: 'VoidBridge',
    signatures: ['pcb', 'dva', 'rqa', 'coa', 'ntb', 'tv', 'fwa', 'oma', 'mfa', 'mib', 'tja', 'rsb', 'tmb',
      'lbb', 'utb', 'faa', 'ds', 'hna', 'uqb', 'pca', 'ksa', 'bha']});
  const fields = jvm.classes.VoidBridge.staticFields;
  let current = 0;
  return async ({names = [], mode = 0, seed = 0, ticks = 0, events = [], snapshot = false}) => {
    if (names.length) current = 0;
    const offsets = [];
    let last = current;
    for (const event of events) {
      const tick = (event[0] << 16) | (event[1] << 8) | event[2];
      if (tick < last || tick >= current + ticks) throw Error('Action outside simulation step');
      last = tick;
      offsets.push(tick, event.length);
    }
    fields.set('input:[I', Int32Array.of(mode, seed, ticks, +snapshot, ...offsets));
    fields.set('actions:[B', new Int8Array(Buffer.concat(events)));
    fields.set('snapshot:[B', snapshot ? new Int8Array(1024 * 1024) : null);
    await jvm.run('VoidBridge', {args: names});
    current += ticks;
    if (current !== fields.get('tick:I')) throw Error('Void Hunters timeline drift');
    const result = {tick: current, checksum: fields.get('crc:I'), phase: fields.get('phase:I')};
    if (snapshot) result.snapshot = Buffer.from(fields.get('snapshot:[B').subarray(0, fields.get('size:I')));
    return result;
  };
}

if (!isMainThread && workerData?.voidHunters) {
  const step = await createVoidHuntersEngine(workerData.voidHunters);
  parentPort.on('message', async request => parentPort.postMessage(await step(request)));
}
