export function decodeState(state, heap, overrides=new Map()) {
 const typed={Int8Array,Uint8Array,Int16Array,Uint16Array,Int32Array,Uint32Array,Float32Array,Float64Array};
 const objects=state.nodes.map((n,id)=>{
  if(overrides.has(id))return overrides.get(id);
  if(n.kind==='array')return [];
  if(n.kind==='map')return new Map();
  if(n.kind==='string')return new String(n.value);
  if(typed[n.kind]) {
   const bytes=typeof Buffer!=='undefined'?Buffer.from(n.bytes,'base64'):Uint8Array.from(atob(n.bytes),c=>c.charCodeAt(0));
   const data=new typed[n.kind](bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
   if(heap&&n.props.type&&typeof n.props.type==='string') {const a=heap.alloc(n.props.type,data.length);a.set(data);return a;}
   return data;
  }
  return {};
 });
 const dec=v=>v&&typeof v==='object'?('$ref' in v?objects[v.$ref]:'$bigint' in v?BigInt(v.$bigint):'$number' in v?Number(v.$number):undefined):v;
 state.nodes.forEach((n,i)=>{
  const o=objects[i];
  if(n.items)n.items.forEach(x=>o.push(dec(x)));
  if(n.entries)n.entries.forEach(([k,v])=>o.set(dec(k),dec(v)));
  for(const [k,v] of Object.entries(n.props)){
   if(overrides.has(i)&&['cidx','toString'].includes(k))continue;
   o[k]=dec(v);
  }
 });
 return state.statics.map(([owner,key,value])=>[owner,key,dec(value)]);
}

export async function decodeJvmState(state,j) {
 const overrides=new Map();
 for(const [id,n] of state.nodes.entries()) {
  const owner=n.props?._className,fields=n.props?.fields?.$ref;
  if(n.kind!=='object'||typeof owner!=='string'||!Number.isInteger(fields)||!j.classes[owner])continue;
  const o=await j.createAppletInstance(owner);
  overrides.set(id,o);overrides.set(fields,o.fields);
 }
 return decodeState(state,j.wasmHeap,overrides);
}
