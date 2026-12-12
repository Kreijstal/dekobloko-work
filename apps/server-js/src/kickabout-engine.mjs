import {isMainThread, parentPort, workerData} from 'node:worker_threads';
import {openGamepackBridge} from './gamepack-bridge.mjs';

const packHash = 'c6f693399f70424567ecce13e865674aba616ec0449739b54c1b2778e7ea10da';

// Use CommonGame's kickoff, physics and input queue, without the applet or renderer.
const binding = `
class FootballBridge {
  static int[] input;
  static byte[] stats;
  static int ticks, checksum;
  static nu game;
  static void clear(nu current) { tf queue=current.E; queue.b(22997); }
  public static void main(String[] names) {
    if (input == null) return;
    if (stats != null) {
      if (game == null) td.b(-120);
      game = new nu(names,input[0],(1 << names.length)-1,false,input[1]!=0,false,false,false,input[4]!=0);
      game.t=input[2];
      game.m=input[3];
      int pos=5;
      for (int i=0;i<names.length;i++) {
        game.g[i].p=input[pos++];
      }
      iw packet=new iw(stats);
      for (int t=0;t<2;t++) {
        game.r[t]=input[pos++];
        for (int s=0;s<4;s++) {
          game.i[t][s]=input[pos++];
          game.k[t][s]=input[pos++];
          up player=new up(); player.a(33,packet); game.b[t][s]=player;
        }
      }
      game.a(4,(byte)-125);
      for (int i=0;i<names.length;i++) game.a(new ki(6,i,4,(byte)0,(byte)0),-127);
      game.a((byte)-87);
      clear(game);
    } else {
      for (int i=0;i<ticks;i++) game.d(4);
      if (input.length>0) {
        for (int i=0;i<input.length;i+=5)
          game.a(new ki(input[i],input[i+1],input[i+2],(byte)input[i+3],(byte)input[i+4]),-127);
        game.a((byte)-87);
        clear(game);
      }
    }
    checksum=game.c(-98);
  }
}
`;

// Resolve by declaring class because agents inherit the control fields from mo.
// Copy only the scalar wire fields, never the JVM's cyclic object graph.
function snapshot(jvm, fields) {
  function read(object, owner, names) {
    const slots = jvm.classes[object._className]._denseFieldLayout.slots;
    const values = {};
    for (const key of names) {
      const slot = slots.get(owner + '.' + key);
      if (slot === undefined) throw Error('Missing Kickabout field ' + owner + '.' + key);
      values[key] = object.fields[slot];
    }
    return values;
  }
  function agent(object, keys) {
    const {b: age, e: source} = read(object, 'mo', 'be');
    return {age, source, ...read(object, object._className, keys)};
  }
  const game = read(fields.get('game:Lnu;'), 'nu', 'vJGVRPX');
  const goal = agent(game.X, 'jmn');
  goal.j = Array.from(goal.j);
  return {time: game.v, ai: game.J, bigHead: game.G, checksum: fields.get('checksum:I'),
    status: game.R.map(person => agent(person, 'gpkqsvinul')),
    footballers: game.P.flatMap(team => team.map(player => agent(player, 'MwvKGnjuLCIOskmrBhzxPAgqDot'))),
    ball: agent(game.V, 'mstpvqhnrAl'), goal};
}

export async function createKickaboutEngine({gamepack, toolsDirectory}) {
  const jvm = await openGamepackBridge({gamepack, toolsDirectory, packHash, binding, name: 'FootballBridge',
    signatures: ['td', 'nu', 'up', 'it', 'iw', 'ki', 'gt', 'tj', 'nl', 'ua', 'mo', 'am', 'gn', 'tf']});
  const fields = jvm.classes.FootballBridge.staticFields;
  async function run(ticks, input, stats, args = []) {
    fields.set('ticks:I', ticks);
    fields.set('input:[I', Int32Array.from(input));
    fields.set('stats:[B', stats ? new Int8Array(stats) : null);
    await jvm.run('FootballBridge', {args});
    return snapshot(jvm, fields);
  }
  return async ({setup, ticks = 0, events = []}) => {
    if (setup) {
      const {names, clock, exhibition, surface, tier, teams, formations, owners, choices, stats} = setup;
      const input = [clock, +exhibition, surface, tier, setup.rated ? 1 : 0, ...teams];
      for (let t = 0; t < 2; t++) {
        input.push(formations[t]);
        for (let s = t * 4; s < t * 4 + 4; s++) input.push(owners[s], choices[s]);
      }
      return {state: await run(0, input, stats, names)};
    }
    const before = await run(ticks, []);
    const state = events.length ? await run(0, events.flat()) : before;
    return {before, state};
  };
}

if (!isMainThread && workerData?.kickabout) {
  const step = await createKickaboutEngine(workerData.kickabout);
  parentPort.on('message', async request => parentPort.postMessage(await step(request)));
}
