#!/usr/bin/env python3
"""Copy original classfiles and build a measured-method logo renderer fixture."""
import hashlib,json,sys,zipfile
from pathlib import Path
directory=Path(sys.argv[1]) if len(sys.argv)>1 else Path('.work/slow-host/logo/subset')
jar=Path(sys.argv[2]) if len(sys.argv)>2 and sys.argv[2]!='--compiler-metadata' else Path('.work/gamepacks/dekobloko.jar')
asts=json.loads((directory/'all-asts.json').read_text())
trace=json.loads((directory/'trace.json').read_text())
include_metadata='--compiler-metadata' in sys.argv
state=json.loads((directory/'state.json').read_text())
owners={m.split('.')[0] for m in trace['methods']}|{f.split('.')[0] for f in trace['fields']}
# Native compilation needs declarations even on unexecuted branches.
if include_metadata:
 for key in trace['methods']:
  owner,rest=key.split('.',1);name,desc=rest.split('(',1);desc='('+desc
  for i in asts[owner]['classes'][0]['items']:
   m=i.get('method')
   if not m or m['name']!=name or m['descriptor']!=desc:continue
   for a in m.get('attributes',[]):
    if a.get('type')!='code':continue
    for x in a['code']['codeItems']:
     instruction=x.get('instruction')
     arg=instruction.get('arg') if isinstance(instruction,dict) else None
     if isinstance(arg,list) and arg[0] in ('Field','Method','InterfaceMethod') and arg[1] in asts:owners.add(arg[1])
# Java instance type metadata and superclass chains remain available.
for n in state['nodes']:
 v=n.get('props',{}).get('type')
 if isinstance(v,str) and v in asts and not v.startswith('java/'):owners.add(v)
for owner in list(owners):
 while owner in asts:
  parent=asts[owner]['classes'][0].get('superClassName')
  if not parent or parent.startswith('java/'):break
  owners.add(parent);owner=parent
subset={o:asts[o] for o in sorted(owners) if o in asts}
def write_changed(p,data):
 if p.exists() and p.read_bytes()==data:return False
 p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data);return True
changed=0
with zipfile.ZipFile(jar) as z:
 classfiles={}
 for owner in subset:
  name=owner+'.class'
  if name not in z.namelist():continue
  b=z.read(name);classfiles[name]=b
  changed+=write_changed(directory/'classes'/name,b)
 target=directory/'logo.jar'
 import io
 buf=io.BytesIO()
 with zipfile.ZipFile(buf,'w',compression=zipfile.ZIP_DEFLATED) as out:
  for name,b in sorted(classfiles.items()):
   i=zipfile.ZipInfo(name,date_time=(1980,1,1,0,0,0));i.compress_type=zipfile.ZIP_DEFLATED;out.writestr(i,b)
 write_changed(target,buf.getvalue())
write_changed(directory/'asts.json',json.dumps(subset,separators=(',',':')).encode())
write_changed(directory/'methods.json',json.dumps(trace['methods'],indent=2).encode())
manifest={'originalJarSha256':hashlib.sha256(jar.read_bytes()).hexdigest(),'classes':len(classfiles),'compilerMetadata':include_metadata,'preparedMethods':len(trace['methods']),'classFilesChanged':changed,'classSha256':{n:hashlib.sha256(b).hexdigest() for n,b in sorted(classfiles.items())},'scope':'Original 3D logo render entry vk.a(I)V plus hk.b()V; captured post-boot model/texture state. Does not measure cold applet startup or AWT presentation.'}
write_changed(directory/'manifest.json',json.dumps(manifest,indent=2).encode())
print(json.dumps({k:v for k,v in manifest.items() if k!='classSha256'},indent=2))
