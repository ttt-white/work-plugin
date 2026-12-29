import { KnowledgeService } from './service.mjs';

// The trusted Worker is the sole client. No listener, URL endpoint or remote fallback.
const send=m=>{if(process.connected)process.send(m,()=>{});};
const calls=new Map();
let service,closing=false;
function message(e) {
  if(e?.name==='AbortError')return '已停止';
  if(typeof e?.message==='string' && /^[一-鿿]/.test(e.message))return e.message.slice(0,240);
  return '本地知识库未能处理请求，请检查运行环境和文件访问权限。';
}
async function stop(){
  if(closing)return;closing=true;
  for(const {ctrl} of calls.values())ctrl.abort();
  setTimeout(()=>process.exit(0),4000).unref();
  try {await Promise.allSettled([...calls.values()].map(c=>c.task));await service?.close();}finally{process.exit(0);}
}
if(process.send){
  process.once('disconnect',stop);process.once('SIGTERM',stop);process.once('SIGINT',stop);
  process.on('message',m=>{
    if(closing)return;
    if(m.type==='stop'){void stop();return;}
    const id=m.id;
    if(m.type==='cancel'){calls.get(id)?.ctrl.abort();return;}
    if(m.type!=='request' || calls.has(id))return;
    const ctrl=new AbortController();
    const task=Promise.resolve().then(()=>{
      if(!service){
        service=new KnowledgeService(undefined,(event,value)=>send({type:'post',event,value}),m.localModels!==false);
        service.start();
      }
      service.setProjects(m.projects);
      return service.request(m.name,m.input,ctrl.signal,value=>{if(!ctrl.signal.aborted)send({type:'stream',id,value});});
    }).then(value=>send({type:'reply',id,value}),err=>send({type:'reply',id,error:message(err)})).finally(()=>calls.delete(id));
    calls.set(id,{ctrl,task});
  });
}
