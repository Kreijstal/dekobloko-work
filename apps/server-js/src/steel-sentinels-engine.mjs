import {isMainThread, parentPort, workerData} from 'node:worker_threads';
import {PNG} from 'pngjs';
import {openGamepackBridge} from './gamepack-bridge.mjs';
import {openNamedArchive} from './named-archive.mjs';

const packHash = 'af313dbe7909b88560f3bd8199cf7b908ad6b3c12bccae8e7058039dcb8dc143';

// The original world has a server flag which skips rendering and sound.
// Terrain still samples the foreground sprites during construction.
const binding = `
class SteelBridge {
  static ee world;
  static int[] input, pixels;
  static byte[] sheet;
  static int tick, crc, done;
  static int[][] defaults, slots;

  static void load() {
    hd.a(false);
    defaults=new int[][]{ua.v,ua.x,ua.P,ua.z,ua.N,ua.O,ua.D,ua.J,ua.E};
    kc.x=new wk[5][];
  }

  static void terrain(wk[][] images) {
    int id=input[0];
    if(input[1]==0) images[id]=new wk[input[2]];
    wk[] row=images[id];
    if(sheet!=null) {
      ve.a(16,sheet);
      row[input[1]]=ij.j(-100);
    } else {
      int width=input[3];
      int height=input[4];
      row[input[1]]=new wk(width,height,0,0,width,height,pixels);
    }
  }

  static void init(String[] args) {
    int[][] designs=new int[args.length][];
    for(int i=0;i<args.length;i++) designs[i]=defaults[input[4+i]];
    ee game=new ee(input[0],input[1],args,designs,true,input[2],0,input[3],false,false);
    world=game;
    slots=new int[args.length][];
    for(int i=0;i<args.length;i++) {
      mb player=game.f(i,-128);
      slots[i]=player.Xb;
    }
  }

  static void step(ee game) {
    for(int i=1;i<input.length;i+=7) {
      int seat=input[i];
      int kind=input[i+1];
      int start=input[i+3];
      if(kind==10) game.a(start,28669,seat);
      else {
        mb player=game.f(seat,-128);
        if(player!=null) {
          je cmd=new je(kind,input[i+2],start);
          cmd.u=input[i+4];
          cmd.y=input[i+5];
          cmd.B=input[i+6];
          player.d((byte)79,cmd);
        }
      }
    }
    for(int i=0;i<input[0] && !game.j;i++) {
      game.b((byte)27);
      if(!game.j) game.e(-1);
    }
    tick=game.r;
    crc=game.b(false);
    done=game.j?1:0;
  }

  public static void main(String[] args) {
    if(input==null) return;
    if(defaults==null) load();
    if(input.length==0) return;
    if(sheet!=null || pixels!=null) terrain(kc.x);
    else {
      if(args.length>0) {
        init(args);
        input=new int[1];
      }
      step(world);
    }
  }
}
`;

// Fleet combines the two starcruiser sprites with smaller PNG obstacles.
// Co-op uses the Zone terrain generator. Lost and Moon need no images.
const terrainGroups = [[0], [], [2], [], [4, 1], [0]];

export function terrainFiles(directory, map) {
  if (map === 2 || map === 4) {
    const basic = openNamedArchive(directory, 5)('basic', true);
    return map === 4 ? [basic('starcruiser_base'), basic('starcruiser_top')]
      : Array.from({length: 6}, (_, i) => basic('ct_foreground_0' + (i + 1)));
  }
  const read = openNamedArchive(directory, 13)(map === 0 ? 'warzone/' : 'fleetbattle/', true);
  return Array.from({length: map === 0 ? 7 : 6}, (_, i) =>
    read((map === 0 ? 'wz' : 'sb') + '_foreground_0' + (i + 1) + '.png'));
}

export async function createSteelEngine({gamepack, toolsDirectory, assetDirectory}) {
  const jvm = await openGamepackBridge({gamepack, toolsDirectory, packHash, binding, name: 'SteelBridge',
    // Splitting the one-shot catalogue initializer costs nearly a minute.
    jit: {structuredLinearPartition: false},
    signatures: ['hd', 'ua', 'ee', 'mb', 'je', 'kc', 'wk', 've', 'ij', 'ck']});
  const fields = jvm.classes.SteelBridge.staticFields;
  async function run(input, args = []) {
    fields.set('input:[I', Int32Array.from(input));
    await jvm.run('SteelBridge', {args});
  }
  await run([]);
  // Keep the recursive sorted slot collector interpreted. Once hot, the
  // JS JIT loses the displaced element on insertion at index zero. That
  // changes co-op AI commands even before the first checksum mismatch.
  const collectSlots = jvm.findMethod(jvm.classes.nk, 'a', '([II)[I');
  jvm.jit.deoptedMethods.add(collectSlots);
  const defaults = Array.from(fields.get('defaults:[[I'), design => Buffer.from(design));
  const loaded = new Set();
  async function loadGroup(map) {
    if (loaded.has(map)) return;
    const files = terrainFiles(assetDirectory, map);
    for (const [i, file] of files.entries()) {
      const header = [map, i, files.length];
      if (map < 2) {
        const {width, height, data} = PNG.sync.read(file);
        // Only zero and the alpha channel participate in collision checks.
        const pixels = new Int32Array(width * height);
        for (let j = 0; j < pixels.length; j++) {
          const rgba = data.readInt32BE(j * 4);
          pixels[j] = (rgba >>> 8) | (rgba << 24);
        }
        fields.set('pixels:[I', pixels);
        header.push(width, height);
      } else fields.set('sheet:[B', new Int8Array(file));
      await run(header);
      fields.set('pixels:[I', null);
      fields.set('sheet:[B', null);
    }
    loaded.add(map);
  }
  return async ({names, seed, speed, mode, tier, designs, ticks = 0, events = []}) => {
    const result = {};
    if (names) {
      for (const group of terrainGroups[seed % 8]) await loadGroup(group);
      const indices = designs.map(bytes => {
        const id = defaults.findIndex(design => design.equals(bytes));
        return id < 0 || (!tier && id > 2) ? 1 : id;
      });
      await run([seed, speed, mode, tier, ...indices], names);
      result.designs = indices.map(i => defaults[i]);
      result.slots = Array.from(fields.get('slots:[[I'), row => Array.from(row));
    } else await run([ticks, ...events.flat()]);
    return {...result, tick: fields.get('tick:I'), checksum: fields.get('crc:I'), ended: !!fields.get('done:I')};
  };
}

if (!isMainThread && workerData?.steel) {
  const step = await createSteelEngine(workerData.steel);
  parentPort.on('message', async request => parentPort.postMessage(await step(request)));
}
