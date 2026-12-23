import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {decodeState} from './state.mjs';
const require=createRequire(import.meta.url),root=process.env.JAVA_TOOLS_ROOT||path.resolve('../java-tools'),{JVM}=require(root+'/src/core/jvm'),Frame=require(root+'/src/core/frame'),CallStack=require(root+'/src/core/callStack');
const dir=process.argv[2];
const hashes=[];const {createHash}=await import('node:crypto');if(!dir)throw Error('trace.mjs STATE_DIRECTORY');
const asts=JSON.parse(fs.readFileSync(dir+'/all-asts.json'),(k,v)=>v?.geometryBigInt!==undefined?BigInt(v.geometryBigInt):v);
const state=JSON.parse(fs.readFileSync(dir+'/state.json'));
const j=new JVM({wasmHeap:true,wasmHeapMb:512,jit:{enabled:false,compileWorker:false}});
for(const [owner,ast] of Object.entries(asts)){
 if(j.jre[owner]&&!j.jre[owner].applicationFallback)continue;
 const fields=new Map();for(const i of ast.classes[0].items)if(i.type==='field'&&i.field.flags.includes('static'))fields.set(i.field.name+':'+i.field.descriptor,'L['.includes(i.field.descriptor[0])?null:i.field.descriptor==='J'?0n:0);
 j.classes[owner]={ast,staticFields:fields,staticFieldsInitialized:true};j._markClassInitialized(owner);
}j.bumpClassEpoch();
for(const [owner,key,value] of decodeState(state,j.wasmHeap))j.classes[owner]?.staticFields.set(key,value);
j.classes.gd.staticFields.set('e:I',1);
const methods=new Set(),fields=new Set(),reads=new Set();
for(const tick of [1,50,100,150,200,250]) {j.classes.gd.staticFields.set('e:I',tick);
for(const [owner,name,descriptor,args] of [['hk','b','()V',[]],['vk','a','(I)V',[0]]]){
 const method=j.findMethod(j.classes[owner],name,descriptor),f=new Frame(method);f.className=owner;f.locals=args;
 const thread={id:0,status:'runnable',callStack:new CallStack(),pendingException:null};thread.callStack.push(f);j.threads=[thread];j.currentThreadIndex=0;
 let ticks=0;
 while(!thread.callStack.isEmpty()&&thread.status!=='terminated') {
  const f=thread.callStack.peek();const o=f.className||j.findClassNameForMethod(f.method);methods.add(o+'.'+f.method.name+f.method.descriptor);
  const i=f.instructions[f.pc]?.instruction;
  if(i&&['getstatic','putstatic'].includes(i.op)&&Array.isArray(i.arg)){const k=i.arg[1]+'.'+i.arg[2][0]+':'+i.arg[2][1];fields.add(k);if(i.op==='getstatic')reads.add(k);}
  await j.executeTick();if(++ticks>100000000)throw Error('bounded interpreter trace exceeded');
 }console.log(JSON.stringify({entry:owner+'.'+name+descriptor,ticks,status:thread.status}));
 if(thread.pendingException)throw Error(JSON.stringify(thread.pendingException));
}
const pixels=j.classes.hk.staticFields.get('l:[I');hashes.push({tick,sha256:createHash('sha256').update(new Uint8Array(pixels.buffer,pixels.byteOffset,pixels.byteLength)).digest('hex')});
}
fs.writeFileSync(dir+'/golden.json',JSON.stringify(hashes,null,2));
fs.writeFileSync(dir+'/trace.json',JSON.stringify({methods:[...methods].sort(),fields:[...fields].sort(),reads:[...reads].sort()},null,2));
console.log(JSON.stringify({methods:methods.size,fields:fields.size}));
