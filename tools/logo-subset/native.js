(async()=>{
const out=document.getElementById('result'),started=performance.now();
const [asts,state,methods,golden,manifest]=await Promise.all(['asts','state','methods','golden','manifest'].map(n=>fetch('/'+n+'.json').then(r=>{if(!r.ok)throw Error(n+' unavailable');return r.json();})));
const {decodeJvmState}=await import('/state.mjs'),{JVM,Frame}=JVMDebug;
const defaults=new JVMDebug.BrowserJVMDebug().debugController.options;
const j=new JVM({...defaults,wasmHeap:true,wasmHeapMb:512,wasmFields:true,jit:{...defaults.jit,enabled:true,codegen:true,rendererPipeline:true,scalarLoops:true,scalarGuestBodies:true,scalarSsaOptimizations:false,compileWorker:false,structuredSsa:true,structuredDeferredCallMaterialization:true,ordinaryAdaptiveFramelessPositional:true,adaptiveFramelessBudgetMultiplier:100,adaptiveWholeMethodEscalationThreshold:16,checkedLeafDirectPositional:true,wasmSynchronizedInstanceLinks:true,wasmSynchronizedStaticLinks:true,preferWholeMethodJs:true,profileTimings:false,wasm:{...defaults.jit.wasm,deepInline:true,checkcast:true}}});
j.jit.lazyStaticRelinkEnabled=false;
window.logoJvm=j;
for(const [owner,ast] of Object.entries(asts)){
 if(j.jre[owner]&&!j.jre[owner].applicationFallback)continue;
 const fields=new Map();for(const i of ast.classes[0].items)if(i.type==='field'&&i.field.flags.includes('static'))fields.set(i.field.name+':'+i.field.descriptor,'L['.includes(i.field.descriptor[0])?null:i.field.descriptor==='J'?0n:0);
 j.classes[owner]={ast,staticFields:fields,staticFieldsInitialized:true};j._markClassInitialized(owner);
}
j.bumpClassEpoch();
for(const [owner,key,value] of await decodeJvmState(state,j))j.classes[owner]?.staticFields.set(key,value);
const readyAt=performance.now();
const prepared=await j.precompileInitializedClasses({effectful:true,wasm:true,wasmPreparedUpgradesOnly:true,preparationPolicy:{priorityMethods:methods,maxMethods:methods.length}});
const preparedAt=performance.now(),reached=new Set(),known=new Set(methods);
const Stack=(new Frame(j.findMethod(j.classes.hk,'b','()V'))).stack.constructor;
async function invoke(owner,name,descriptor,args){
 const method=j.findMethod(j.classes[owner],name,descriptor),f=new Frame(method);f.className=owner;f.locals=args;
 // Frame.stack and the call stack share the same stack operations.
 const thread={id:0,status:'runnable',callStack:new Stack(),pendingException:null};thread.callStack.push(f);j.threads=[thread];j.currentThreadIndex=0;
 let ticks=0;
 while(!thread.callStack.isEmpty()&&thread.status!=='terminated'){
  const f=thread.callStack.peek(),o=f.className||j.findClassNameForMethod(f.method),key=o+'.'+f.method.name+f.method.descriptor;
  reached.add(key);if(!known.has(key))throw Error('Unprepared render dependency: '+key);
  await j.executeTick();if(++ticks>100000000)throw Error('bounded renderer exceeded');
 }
 if(thread.pendingException)throw Error('Java exception: '+thread.pendingException.type);
}
const samples=[];
for(const expected of golden){
 j.classes.gd.staticFields.set('e:I',expected.tick);
 const t=performance.now();await invoke('hk','b','()V',[]);await invoke('vk','a','(I)V',[0]);const renderMs=performance.now()-t;
 const pixels=j.classes.hk.staticFields.get('l:[I'),bytes=new Uint8Array(pixels.buffer,pixels.byteOffset,pixels.byteLength);
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 samples.push({tick:expected.tick,renderMs,sha256});if(sha256!==expected.sha256)throw Error('Full-world pixel mismatch at tick '+expected.tick);
 const width=j.classes.hk.staticFields.get('j:I'),height=j.classes.hk.staticFields.get('i:I'),canvas=document.querySelector('canvas');canvas.width=width;canvas.height=height;
 const image=new ImageData(width,height);for(let i=0;i<width*height;i++){const c=pixels[i];image.data[i*4]=c>>16&255;image.data[i*4+1]=c>>8&255;image.data[i*4+2]=c&255;image.data[i*4+3]=255;}canvas.getContext('2d').putImageData(image,0,0);
 out.textContent=JSON.stringify({state:'checking',tick:expected.tick,renderMs});
 await new Promise(r=>setTimeout(r,0));
}
const clear=j.jit.wasmJit.state.get(j.findMethod(j.classes.hk,'b','()V'));
window.logoResult={passed:true,clear:clear&&{bytes:clear.meta?.intZeroClearEntryBytes,calls:clear.meta?.box?.intZeroClearCalls,elements:clear.meta?.box?.intZeroClearElements,runs:clear.runs,exits:clear.exits},manifest,loadMs:readyAt-started,prepareMs:preparedAt-readyAt,prepared,reached:[...reached],samples,totalMs:performance.now()-started};
out.textContent=JSON.stringify(window.logoResult,null,2);
})().catch(e=>{window.logoResult={passed:false,error:String(e),stack:e.stack};document.getElementById('result').textContent=JSON.stringify(window.logoResult,null,2);});
