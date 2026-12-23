import {readFileSync} from 'node:fs';
import path from 'node:path';
import {isMainThread, parentPort, workerData} from 'node:worker_threads';
import {openGamepackBridge} from './gamepack-bridge.mjs';

const packHash = '2c9e1bb80b5ed210033bbe6e95c1038325500fbd2b8c65efaed4a1444ea5284e';

// The archive provider supplies the existing gamepack with the two JS5
// archives it needs for arena generation, move definitions and turn execution.
const binding = `
class FridgeBridge extends tja {
  static byte[] index, group, manifest, bytes, output;
  static int[] input, stats;
  static int size, snapshotSize;
  static byte[] snapshot;
  static op world;

  int a(int a,int b){return 100;}
  rf b(int guard){return new rf(index,wc.a(index,-31303,index.length),null);}
  byte[] a(byte guard,int id){return id==0?group:manifest;}

  static void choose(op game, int count) {
    lu data=new lu(bytes);
    for(int s=0;s<count;s++){
      rk[] team=new rk[7];
      for(int i=0;i<7;i++) team[i]=gka.a(data,255);
      game.a(1,team,s);
    }
    game.i((byte)-99);
    game.i(0);
    game.A=1;
  }

  static boolean onBoard(op game, aga actor, int dir, int distance) {
    int x=actor.x;
    int y=actor.J;
    if(dir==1) y-=distance;
    if(dir==2) x-=distance;
    if(dir==3) y+=distance;
    if(dir==4) x+=distance;
    return x>=0 && x<game.z && y>=0 && y<game.B && (dir!=0 || distance==0);
  }

  static sfa order(op game, aga actor, int offset) {
    int kind=input[offset+2];
    int move=input[offset+3];
    int x=input[offset+4];
    int y=input[offset+5];
    if(actor==null || actor.i(-85) || !actor.a(move,9)) return null;
    oha definition=al.a(94,move);
    if(definition.a!=kind) return null;
    if(kind==2) {
      int range=actor.f((byte)127);
      if(game.E==0 && actor.y!=32 && !game.a[actor.x][actor.J].i) range=range>>1;
      if(move>=1 && move<=3) range=2*range+definition.l;
      if(y>range || !onBoard(game,actor,x,y)) return null;
      gm walk=new gm(move,actor);
      walk.i=x;
      walk.l=y;
      return walk;
    }
    if(kind==1) {
      t attack=(t)definition;
      int distance=y;
      if(attack.p!=2 && attack.p!=3) distance++;
      if(distance<attack.w || distance>actor.c(87,move) || !onBoard(game,actor,x,distance)) return null;
      hia hit=new hia(move,actor);
      hit.j=x;
      hit.k=y;
      return hit;
    }
    td special=new td(move,actor,input[offset+7]!=0);
    hd ability=(hd)definition;
    if(ability.c(0)==3) {
      if(x>=game.S.length || y>=7 || game.S[x].b[y]==null) return null;
      special.j=new nq(x,y);
    } else {
      if(x>=game.z || y>=game.B) return null;
      special.k=x;
      special.n=y;
    }
    special.i=input[offset+6];
    return special;
  }

  static void turn(op game, lu buf) {
    game.v=input[1];
    for(int s=0;s<game.S.length;s++) {
      sfa[] actions=new sfa[7];
      ib roster=game.S[s];
      for(int i=2;i<input.length;i+=8) {
        if(input[i]==s) {
          int slot=input[i+1];
          actions[slot]=order(game,roster.b[slot],i);
        }
      }
      game.a(actions,s,(byte)-31);
    }
    game.b(0);
    game.a(buf,-1);
    game.h((byte)-111);
  }

  public static void main(String[] args) {
    if(input==null) return;
    if(input[0]==15) {
      ce.a(new vr(new FridgeBridge(),false,0),15);
      return;
    }
    if(input[0]==16) {
      nw.a(new vr(new FridgeBridge(),false,0),(byte)2);
      kk.e((byte)113);
      gha.b(16);
      og.a(12);
      return;
    }
    lu buf=new lu(new byte[65536]);
    if(input[0]==0) world=new op(input[1],input[2],input[3],input[4],input[5],args);
    op game=world;
    if(input[0]==1) choose(game,input[1]);
    if(input[0]==2) turn(game,buf);
    else game.b(buf,(byte)123);
    output=buf.h;
    size=buf.g;
    if(input[0]==2) {
      lu full=new lu(new byte[65536]);
      game.b(full,(byte)123);
      snapshot=full.h;
      snapshotSize=full.g;
    }
    paa totals=game.T;
    stats=new int[18*game.S.length];
    int living=0;
    for(int i=0;i<game.S.length;i++) {
      ib roster=game.S[i];
      if(roster.b((byte)84)>0) living=living|(1<<i);
      int score=game.o==1?totals.w[i]:(game.o==2?totals.A[i]:totals.s[i]);
      int[] row=new int[]{totals.f[i],totals.b[i],totals.F[i],totals.i[i],totals.l[i],totals.v[i],
        totals.E[i],totals.e[i],totals.p[i],totals.I[i],totals.D[i],totals.B[i],totals.k[i],
        totals.c[i],totals.o[i],totals.g[i],totals.q[i],score};
      for(int j=0;j<18;j++) stats[i*18+j]=row[j];
    }
    input=new int[]{game.A,game.N?1:0,game.M,game.Q,living,game.c((byte)-81)};
  }
}
`;

export async function createFridgeEngine({gamepack, toolsDirectory, assetDirectory}) {
  const name = 'FridgeBridge';
  const jvm = await openGamepackBridge({gamepack, toolsDirectory, packHash, binding, name,
    jit: {structuredLinearPartition: false},
    signatures: 'tja rf wc ce vr nw kk gha og op lu bw rk gka sfa ib aga gm hia td nq al oha hd t wia paa'.split(' ')});
  const fields = jvm.classes[name].staticFields;
  async function run(input, args = []) {
    fields.set('input:[I', Int32Array.from(input));
    await jvm.run(name, {args});
  }
  const load = (field, key) => fields.set(field + ':[B', new Int8Array(readFileSync(path.join(assetDirectory, key + '.bin'))));
  load('manifest', '15-1');
  for (const id of [15, 16]) {
    load('index', '255-' + id);
    load('group', id + '-0');
    await run([id]);
  }
  return async ({settings, names, teams, orders, resigned = 0}) => {
    if (settings) await run([0, ...settings], names);
    else if (teams) {
      fields.set('bytes:[B', new Int8Array(Buffer.concat(teams)));
      await run([1, teams.length]);
    } else await run([2, resigned, ...orders]);
    const [turn, alternate, owner, control, living, checksum] = fields.get('input:[I');
    const data = Buffer.from(fields.get('output:[B').subarray(0, fields.get('size:I')));
    const snapshot = orders ? Buffer.from(fields.get('snapshot:[B').subarray(0, fields.get('snapshotSize:I'))) : data;
    // The client compares the final update checksum after all animations.
    // The offline writer leaves this field zero. An empty turn contains
    // just the turn order and one status byte, with no checksum field.
    if (orders && data.length > data[0] + 2) data.writeInt32BE(checksum, data.length - 4);
    return {turn, alternate, owner, control, living, checksum, data, snapshot, stats: Array.from(fields.get('stats:[I'))};
  };
}

if (!isMainThread && workerData?.fridge) {
  const execute = await createFridgeEngine(workerData.fridge);
  parentPort.on('message', async request => parentPort.postMessage(await execute(request)));
}
