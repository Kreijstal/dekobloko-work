import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import {fileURLToPath} from 'node:url';
const [dirArg,bundleArg,portArg='3837']=process.argv.slice(2);if(!bundleArg)throw Error('server.mjs FIXTURE_DIRECTORY BUNDLE_JS [PORT]');
const dir=path.resolve(dirArg),here=path.dirname(fileURLToPath(import.meta.url)),bundle=path.resolve(bundleArg);
http.createServer((q,r)=>{
 const name=new URL(q.url,'http://localhost').pathname;
 let p=name==='/'?path.join(here,'index.html'):name==='/jvm-debug.js'?bundle:['/run.js','/native.js','/state.mjs'].includes(name)?path.join(here,name.slice(1)):path.resolve(dir,'.'+name);
 if(!p.startsWith(dir+path.sep)&&p!==bundle&&!p.startsWith(here+path.sep)){r.writeHead(403);r.end();return;}
 try{const bytes=fs.readFileSync(p);r.setHeader('Content-Type',p.endsWith('.js')||p.endsWith('.mjs')?'text/javascript':p.endsWith('.json')?'application/json':'text/html');r.end(bytes);}
 catch(e){r.writeHead(404);r.end('Missing fixture');}
}).listen(Number(portArg),'0.0.0.0',()=>console.log('Logo fixture on '+portArg));
