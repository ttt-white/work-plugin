import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const panel='knowledge';
const methods=['kb.status','kb.list','kb.document','kb.search','kb.ask','kb.sync','kb.evidence','kb.cancel'];
const validID=id=>typeof id==='string' && /^[a-z0-9_-]{8,72}$/i.test(id);
const limit=(data,n)=>Buffer.byteLength(JSON.stringify(data??null))<=n;

export function connect(work){
  const pending=new Map();let seq=0,child,closed=false;
  function sendEvent(event,payload){
    if(!closed && limit(payload,240*1024))work.panels.post(event,payload,{panel});
  }
  function start(){
    if(child?.connected)return child;
    const proc=fork(fileURLToPath(new URL('./core/daemon.mjs',import.meta.url)),[],{
      execArgv:[],silent:true,env:{...process.env,GGML_METAL_NO_RESIDENCY:'1',NODE_LLAMA_CPP_SKIP_DOWNLOAD:'true'}
    });
    child=proc;
    // Native libraries write diagnostics on both streams. Do not mix these with
    // Work's JSON protocol or publish business inputs to the host's runtime log.
    proc.stdout.resume();proc.stderr.resume();
    proc.on('message',m=>{
      if(proc!==child)return;
      if(m.type==='post' && m.event==='kb.progress'){sendEvent(m.event,m.value);return;}
      const req=pending.get(m.id);
      if(!req || req.proc!==proc || req.signal.aborted)return;
      if(m.type==='stream' && req.token)sendEvent('kb.stream',{...m.value,requestId:req.token});
      if(m.type==='reply')req.finish(m.error?{error:m.error}:limit(m.value,920*1024)?{value:m.value}:{error:'返回的原文过长，请缩小阅读范围'});
    });
    const fail=()=>{
      if(child===proc)child=null;
      for(const req of pending.values())if(req.proc===proc)req.finish({error:'本地进程已停止，请重试启动知识库。'});
    };
    proc.once('exit',fail);proc.once('error',fail);proc.once('disconnect',fail);
    return proc;
  }
  async function request(name,input,{panel:origin,signal}) {
    if(closed || origin?.id!==panel || !methods.includes(name))return {error:'无效的知识库入口'};
    if(signal.aborted)return {error:'已停止'};
    if(name==='kb.cancel'){
      if(!validID(input?.requestId))return {error:'无效的请求标识'};
      const req=[...pending.values()].find(p=>p.token===input.requestId && p.view===origin.view);
      req?.abort();return {value:{cancelled:!!req}};
    }
    if(!limit(input,28*1024)||pending.size>=16)return {error:'请求过大或过于频繁，请稍后重试'};
    const id=++seq,proc=start(),token=validID(input?.requestId)?input.requestId:null;
    return new Promise(resolve=>{
      const finish=reply=>{clearTimeout(timer);signal.removeEventListener('abort',abort);pending.delete(id);resolve(reply);};
      const abort=(timeout=false)=>{if(proc.connected)proc.send({type:'cancel',id},()=>{});finish({error:timeout===true?'请求超时，请重试。':'已停止'});};
      const timer=setTimeout(()=>abort(true),110000);timer.unref();
      pending.set(id,{finish,signal,token,proc,abort,view:origin.view});signal.addEventListener('abort',abort,{once:true});
      proc.send({type:'request',id,name,input:input??{}},err=>{if(err)finish({error:'无法连接本地进程'});});
    });
  }
  function close(){
    if(closed)return;closed=true;
    if(child?.connected)child.send({type:'stop'},()=>{});
    for(const req of pending.values())req.finish({error:'已停止'});
  }
  return {request,close};
}
export function activate(work){
  const connection=connect(work);
  for(const method of methods)work.panels.handle(method,(input,ctx)=>connection.request(method,input,ctx));
  // On revocation Work terminates this Worker. The daemon observes IPC disconnect,
  // aborts outstanding inference and indexing, and releases the model contexts.
  process.once('exit',connection.close);
}
