// Development server for the actual plugin UI and local knowledge service.
// State stays in this plugin's .artifacts/ directory; no installable package is built.
import { createServer } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

const root=resolve(import.meta.dirname,'..');
const state=join(root,'.artifacts/preview-state');
const previousHome=process.env.KB_HOME||join(homedir(),'Library/Application Support/work-knowledge-base');
const runtimeHome=join(state,'home');
mkdirSync(runtimeHome,{recursive:true});
let localConfig={};
try{localConfig=JSON.parse(readFileSync(join(previousHome,'config.json'),'utf8'));}catch{}
const documents=(process.env.KB_DOCUMENTS?process.env.KB_DOCUMENTS.split(';'):Array.isArray(localConfig.documents)?localConfig.documents:[localConfig.documents||join(homedir(),'Desktop/文档')]).filter(path=>typeof path==='string'&&existsSync(path)).map(path=>realpathSync(path));
let directories=documents.map((path,i)=>({id:'web-documents-'+i,name:basename(path),path,available:true}));
const storagePath=join(state,'storage.json');
let storage={};
try{storage=JSON.parse(readFileSync(storagePath,'utf8'));}catch{}
// Only the installed chat model is reused. Preview indexing is text-only.
for(const [source,target] of [[join(previousHome,'runtime'),join(runtimeHome,'runtime')]])if(existsSync(source)&&!existsSync(target))symlinkSync(source,target,'dir');
mkdirSync(join(runtimeHome,'models'),{recursive:true});
const models=JSON.parse(readFileSync(join(root,'src/core/models.json'),'utf8'));
const chatSource=join(previousHome,'models',models.chat.file),chatTarget=join(runtimeHome,'models',models.chat.file);
if(existsSync(chatSource)&&!existsSync(chatTarget))symlinkSync(chatSource,chatTarget);
writeFileSync(join(runtimeHome,'config.json'),JSON.stringify({documents,embedding:'embed-0.6b',candidates:localConfig.candidates||8,watch:true}));
process.env.KB_HOME=runtimeHome;
const {connect}=await import('../src/worker.mjs');
const listeners=new Set();
const save=(key,value)=>{storage[key]=value;writeFileSync(storagePath,JSON.stringify(storage));};
const methods=['storage.get','storage.set','directory.list','directory.remove','work.openPage'];
const work={
  host:{has:method=>methods.includes(method),call:async(method)=>{if(method==='directory.list')return directories;throw Error('Web 预览未连接此 Work 接口');}},
  storage:{get:async key=>storage[key]??null,set:async(key,value)=>save(key,value)},
  panels:{post:(event,payload)=>{for(const listener of listeners)listener(event,payload);}},
};
const connection=connect(work,{source:'local'});
const token=randomBytes(24).toString('hex');
function bootstrap({token,methods}){
  const view=location.pathname==='/panel'?'panel':'page',instance=crypto.randomUUID();
  const events=new Map();
  const on=(name,fn)=>{const group=events.get(name)||new Set();group.add(fn);events.set(name,group);return {dispose:()=>group.delete(fn)};};
  const emit=(name,payload)=>{for(const fn of events.get(name)||[])fn(payload);};
  const stream=new EventSource('/__kb/events?token='+token);
  stream.onmessage=e=>{const {event,payload}=JSON.parse(e.data);emit('plugin:'+event,payload);};
  async function request(method,params={},options={}){
    const response=await fetch('/__kb/request',{method:'POST',headers:{'Content-Type':'application/json','X-KB-Preview':token},body:JSON.stringify({method,params,view,instance}),signal:options.signal});
    const result=await response.json();if(result.error)throw Error(result.error);return result.value;
  }
  const dark=new URLSearchParams(location.search).get('theme')==='dark'||(!new URLSearchParams(location.search).has('theme')&&matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.add(dark?'dark':'light');document.documentElement.style.colorScheme=dark?'dark':'light';
  window.work={
    version:'1.14.0',surface:view,locale:'zh-CN',on,
    host:{has:method=>methods.includes(method),call:(method,params,options)=>method==='work.openPage'?(location.assign('/'+location.search),Promise.resolve({opened:true})):request(method,params,options)},
    storage:{get:key=>request('storage.get',{key}),set:(key,value)=>request('storage.set',{key,value})},
    plugin:{request:(name,input={},options)=>request('plugin.request',{name,input},options),on:(name,fn)=>on('plugin:'+name,fn)},
  };
  window.addEventListener('beforeunload',()=>stream.close());
  document.addEventListener('visibilitychange',()=>emit('visibility.changed',{visible:!document.hidden}));
}
const previewPlugin={name:'knowledge-web-preview',configureServer(server){
  server.middlewares.use(async(req,res,next)=>{
    const url=new URL(req.url,'http://127.0.0.1');
    if(!['/','/panel','/__kb/bootstrap.js','/__kb/request','/__kb/events'].includes(url.pathname))return next();
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    if(url.pathname==='/__kb/bootstrap.js'){
      res.setHeader('Content-Type','text/javascript; charset=utf-8');
      res.end('('+bootstrap.toString()+')('+JSON.stringify({token,methods})+');\nawait import(location.pathname==="/panel"?"/ui/panel.tsx":"/ui/page.tsx");');return;
    }
    if(url.pathname==='/'||url.pathname==='/panel'){
      const html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>知识库 Web 预览</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/__kb/bootstrap.js"></script></body></html>';
      res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await server.transformIndexHtml(url.pathname,html));return;
    }
    const origin=req.headers.origin;
    if(origin&&origin!=='http://'+req.headers.host){res.writeHead(403).end();return;}
    if(url.pathname==='/__kb/events'){
      if(url.searchParams.get('token')!==token){res.writeHead(403).end();return;}
      res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive'});res.write(': connected\n\n');
      const listener=(event,payload)=>res.write('data: '+JSON.stringify({event,payload})+'\n\n');listeners.add(listener);
      const heartbeat=setInterval(()=>res.write(': keepalive\n\n'),15000);heartbeat.unref();
      req.on('close',()=>{listeners.delete(listener);clearInterval(heartbeat);});return;
    }
    if(req.method!=='POST'||req.headers['x-kb-preview']!==token){res.writeHead(403).end();return;}
    const ctrl=new AbortController();res.on('close',()=>{if(!res.writableEnded)ctrl.abort();});
    try{
      let body='';for await(const part of req){body+=part;if(body.length>131072)throw Error('请求过大');}
      const {method,params={},view='page',instance}=JSON.parse(body);
      let value;
      if(method==='plugin.request')value=await connection.request(params.name,params.input,{panel:{id:'knowledge',view,instance},signal:ctrl.signal});
      else if(method==='storage.get')value=storage[params.key]??null;
      else if(method==='storage.set'){save(params.key,params.value);value={};}
      else if(method==='directory.list')value=directories;
      else if(method==='directory.remove'){
        directories=directories.filter(row=>row.id!==params.id);value={changed:true};
        for(const listener of listeners)listener('directory.linksChanged',value);
      }else throw Error('Web 预览未连接此 Work 接口');
      if(!res.destroyed){res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify({value}));}
    }catch(error){if(!res.destroyed){res.statusCode=400;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify({error:error.message}));}}
  });
}};
const server=await createServer({root,configFile:false,envDir:false,publicDir:false,plugins:[previewPlugin,tailwindcss()],resolve:{alias:{'@':join(root,'ui')}},server:{host:'127.0.0.1',port:Number(process.env.PORT||4173),strictPort:true,cors:false,fs:{allow:[root]}}});
await server.listen();
console.log('知识库 Web：http://127.0.0.1:'+server.config.server.port+'/');
console.log('侧栏：http://127.0.0.1:'+server.config.server.port+'/panel');
console.log('文档目录：'+directories.map(row=>row.path).join('、'));
async function close(){connection.close();await server.close();process.exit(0);}
process.once('SIGINT',close);process.once('SIGTERM',close);
