import { readFileSync,existsSync,mkdirSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { stripTypeScriptTypes } from 'node:module';
import { workWorker,parseHost } from '../tools/host.mjs';
import { fixture } from './fixtures.mjs';

const host=process.env.WORK_SOURCE||join(homedir(),'Desktop/应用/chat');
const read=p=>readFileSync(join(host,p),'utf8');
const guard=new URL('./offline.mjs',import.meta.url).href;
const output=process.env.KB_SCREENSHOTS;
export async function prepare({real=false,setup}={}){
  const fixtureDir=fixture();setup?.(fixtureDir);
  const html=join(fixtureDir.root,'frames');mkdirSync(html);
  const audit=join(fixtureDir.root,'net.log');
  const previous=process.env.KB_HTML_OUTPUT;
  try{process.env.KB_HTML_OUTPUT=html;parseHost();}finally{if(previous)process.env.KB_HTML_OUTPUT=previous;else delete process.env.KB_HTML_OUTPUT;}
  const script=frameScript();
  const {frameHTML}=await import('data:text/javascript;base64,'+Buffer.from(script).toString('base64'));
  const contents=(view,methods)=>frameHTML(readFileSync(join(html,view+'.html'),'utf8'),['storage.get','storage.set','plugin.request','directory.list','directory.select','directory.remove'],'kb-demo',view,['work.openTask',...(view==='panel'?['work.openPage']:[]),...methods]);
  const listeners=new Set(),calls=[],storage=new Map();
  const env={...process.env,...(real?{}:{KB_HOME:fixtureDir.home}),NODE_OPTIONS:'--import='+guard,KB_NETWORK_AUDIT:audit};
  let directories=[{id:'fixture-documents',name:'docs',path:fixtureDir.docs,available:true}];
  const worker=await workWorker({env,storage,directories:()=>directories,post:msg=>{for(const cb of listeners)cb(msg);}});
  try{
    const deadline=Date.now()+15000;
    for(;;){
      const state=await worker.request('kb.status',{});
      if(state.error)throw Error(state.error);
      if(!state.value?.active)break;
      if(Date.now()>=deadline)throw Error('知识库测试索引未能就绪');
      await delay(25);
    }
  }catch(error){await worker.close();fixtureDir.cleanup();throw error;}
  async function connect(browser,view,width=1280,height=850,scheme='light',methods={}){
    const context=await browser.newContext({viewport:{width,height},colorScheme:scheme,locale:'zh-CN',offline:true});
    const failures=[];
    await context.route('**/*',route=>{failures.push('network request');return route.abort();});
    const page=await context.newPage();page.setDefaultTimeout(10000);
    page.on('pageerror',e=>failures.push(e.message));
    const hostCalls=[];
    const theme=colorScheme=>({colorScheme,tokens:colorScheme==='light'?{'--work-background':'#ffffff','--work-foreground':'#17202a','--work-muted-foreground':'#647184','--work-primary':'#2456cb','--work-status-success':'#177a58','--work-status-warning':'#99681b'}:{'--work-background':'#18191d','--work-foreground':'#f1f4fa','--work-muted-foreground':'#b2b6c2','--work-primary':'#9fb8ff','--work-status-warning':'#f8d681'}});
    await page.exposeFunction('dispatch',async m=>{
      const {method,params:p}=m;calls.push(method);hostCalls.push({id:m.id,method,params:p});
      if(method==='plugin.request')return {output:await worker.request(p.name,p.input,view)};
      if(method==='storage.get')return {value:storage.get(p.key)??null};
      if(method==='storage.set'){storage.set(p.key,p.value);return {};}
      if(Object.hasOwn(methods,method))return methods[method](p);
      if(method==='directory.list')return directories;
      if(method==='directory.remove'){directories=directories.filter(row=>row.id!==p.id);return {changed:true};}
      if(['work.openTask','work.openPage'].includes(method))return {opened:true};
      throw Error('Unexpected method '+method);
    });
    await page.setContent('<!doctype html><html><body style="margin:0"><iframe sandbox="allow-scripts" title="Work" style="display:block;width:100vw;height:100vh;border:0"></iframe></body></html>');
    await page.evaluate(({src,theme})=>{
      window.addEventListener('message',e=>{
        if(e.data?.protocol!=='work.plugin.1'||e.data?.nonce!=='kb-demo')return;
        const port=e.ports[0];window.kbPort=port;
        port.onmessage=async ({data:m})=>{
          if(m.kind!=='req')return;
          try{port.postMessage({kind:'res',id:m.id,result:await window.dispatch(m)});}catch(e){port.postMessage({kind:'res',id:m.id,error:e.message});}
        };
        port.postMessage({kind:'evt',event:'hello',payload:{theme}});
      });
      document.querySelector('iframe').srcdoc=src;
    },{src:contents(view,Object.keys(methods)),theme:theme(scheme)});
    const post=m=>page.evaluate(m=>window.kbPort?.postMessage(m),m);
    const onEvent=({event,payload})=>{post({kind:'evt',event:'post:'+event,payload}).catch(()=>{});};
    listeners.add(onEvent);
    const frame=page.frameLocator('iframe');
    const capture=async name=>{if(!output)return;mkdirSync(output,{recursive:true});await page.screenshot({path:resolve(output,name+'.png'),animations:'disabled'});};
    return {page,frame,hostCalls,failures,post,capture,theme:scheme=>post({kind:'evt',event:'theme',payload:theme(scheme)}),
      close:async()=>{listeners.delete(onEvent);await context.close();}};
  }
  return {connect,worker,calls,storage,setDirectories:rows=>{directories=rows;},offline:()=>!existsSync(audit),close:async()=>{await worker.close();fixtureDir.cleanup();}};
}
export function frameScript(){
  const frame=read('src/chat/plugins/frame-shell.ts').replace(/^import .+$/gm,'');
  const api=read('src/chat/plugins/panel-host.ts').match(/export const panelAPIVersion = (.+);/)?.[1];
  const max=frame.includes('maxPageState')?read('src/chat/plugins/page-memory.ts').match(/export const maxPageState = (.+);/)?.[1]:0;
  const source='const PLUGIN_FRAME_DOCUMENT_SCRIPT='+JSON.stringify(read('internal/pluginwindow/bridge/document.js.txt'))+'; const panelAPIVersion='+api+';const maxPageState='+max+';'+frame;
  return stripTypeScriptTypes(source);
}
