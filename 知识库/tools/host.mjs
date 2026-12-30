import { strict as assert } from 'node:assert';
import { spawn,execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync,realpathSync,rmSync,writeFileSync,readFileSync } from 'node:fs';
import { homedir,tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { fixture } from '../tests/fixtures.mjs';

const source=process.env.WORK_SOURCE||join(homedir(),'Desktop/应用/chat');
const host=existsSync(source)?realpathSync(source):source;
const plugin=resolve(import.meta.dirname,process.argv.includes('--src')?'../src':'../dist/knowledge-base');
const runtime=join(host,'internal/backend/plugin/worker.mjs');
export function parseHost(dir=plugin){
  if(!existsSync(runtime))throw Error('请通过 WORK_SOURCE 指定本地 Work 宿主源码根目录');
  const tmp=mkdtempSync(join(tmpdir(),'work-kb-go-'));
  try {
    const test=join(tmp,'load_test.go'),overlay=join(tmp,'overlay.json');
    writeFileSync(test,`package plugins
import ("testing"; "os"; "strings")
func TestLocalKnowledgeBaseLoad(t *testing.T) {
  tree,err:=ReadTree(os.Getenv("KB_PLUGIN_TEST_DIR"),false); if err!=nil {t.Fatal(err)}
  m,err:=Parse(tree,"");if err!=nil {t.Fatal(err)}
  if len(m.Problems)>0 || m.Execution!="trusted-worker" || m.Main!="worker.mjs" || len(m.Tasks)!=1 {t.Fatalf("%v %s %s",m.Problems,m.Main,m.Execution)}
  if len(m.Items)!=4 || m.Items[3].Action!="worker.run" || m.Items[0].Icon!="knowledge-base" || m.Items[0].LeftSidebarEntry!="chat.json" || m.Items[0].Frame!="declarative" || m.DeclarativeChat("chat.json")!="knowledge" { t.Fatal("missing panel icon or page") }
  for _,entry:=range []string{"panel.html","page.html"} {
    html,e:=tree.panelHTML(entry); if e!=nil || !strings.Contains(html,"root") {t.Fatalf("%s %v",entry,e)}
    if out:=os.Getenv("KB_HTML_OUTPUT");out!="" {if err:=os.WriteFile(out+"/"+entry,[]byte(html),0600);err!=nil {t.Fatal(err)}}
  }
  t.Log(m.Key,m.Engine,len(tree.Files),m.Hash)
}`);
    writeFileSync(overlay,JSON.stringify({Replace:{[join(host,'internal/plugins/knowledge_local_test.go')]:test}}));
    execFileSync('go',['test','-overlay',overlay,'-mod=readonly','-run','^TestLocalKnowledgeBaseLoad$','-count=1','-v','./internal/plugins'],{cwd:host,env:{...process.env,KB_PLUGIN_TEST_DIR:dir,GOPROXY:'off'},stdio:'inherit'});
  } finally {rmSync(tmp,{recursive:true,force:true});}
}
export async function workWorker({dir=plugin,env=process.env,post=()=>{},storage=new Map(),hostMethods={},directories}={}){
  const child=spawn(process.execPath,[runtime],{cwd:dir,env,stdio:['pipe','pipe','pipe']});
  const manifest=JSON.parse(readFileSync(join(dir,'work-plugin.json'),'utf8'));
  let seq=0;const queue=new Map();
  const exit=once(child,'exit');
  child.stderr.resume();
  child.once('exit',()=>{for(const q of queue.values())q.reject(Error('Work Worker 意外退出'));queue.clear();});
  createInterface({input:child.stdout}).on('line',line=>{
    const msg=JSON.parse(line);
    if(msg.type==='post')post(msg.params);
    if(msg.type==='host'){
      const {method,id,params}=msg;
      let response;
      if(method==='storage.get')response={value:{value:storage.get(params.key)??null}};
      else if(method==='directory.list'){
        const config=JSON.parse(readFileSync(join(env.KB_HOME,'config.json'),'utf8'));
        response={value:directories?directories():[{id:'fixture-documents',name:'docs',path:realpathSync(config.documents),available:true}]};
      }else if(method==='storage.set'){
        storage.set(params.key,params.value);response={value:{ok:true}};
      }else if(Object.hasOwn(hostMethods,method))response={value:hostMethods[method]};
      else response={error:'Unexpected Worker host method '+method};
      child.stdin.write(JSON.stringify({type:'answer',id,...response})+'\n');
    }
    if(msg.type!=='reply')return;
    const pending=queue.get(msg.id);if(!pending)return;
    queue.delete(msg.id);if(msg.error)pending.reject(Error(msg.error));else pending.resolve(msg.value);
  });
  function call(method,params,signal){
    const id=++seq;
    const abort=()=>child.stdin.write(JSON.stringify({type:'cancel',id})+'\n');
    const timeout=AbortSignal.timeout(116000);
    const result=new Promise((resolve,reject)=>{
      queue.set(id,{resolve,reject});
      signal?.addEventListener('abort',abort,{once:true});
      timeout.onabort=()=>{abort();reject(Error('Work 请求超时'));};
      child.stdin.write(JSON.stringify({id,method,params})+'\n');
    });
    return result.finally(()=>{signal?.removeEventListener('abort',abort);timeout.onabort=null;queue.delete(id);});
  }
  const close=async()=>{child.stdin.end();await exit;};
  try {await call('activate',{entry:manifest.main,capabilities:manifest.capabilities,methods:['storage.get','storage.set','directory.list',...Object.keys(hostMethods)],service:{scope:'application',protocol:1}});}
  catch(e){await close();throw e;}
  return {pid:child.pid,close,async request(name,input={},view='page',signal){
    const reply=await call('panel.request',{name,input,panel:{id:'knowledge',surface:'panels',view}},signal);
    return reply.output;
  }};
}
async function main(){
  parseHost();
  const f=fixture();
  try {
    const overlay=join(f.root,'host.json');
    writeFileSync(overlay,JSON.stringify({Replace:{[join(host,'internal/backend/knowledge_integration_test.go')]:resolve(import.meta.dirname,'../tests/host_integration.go')}}));
    execFileSync('go',['test','-overlay',overlay,'-mod=readonly','-run','^TestKnowledgeBaseInstalledWorker$','-count=1','-v','./internal/backend'],{cwd:host,env:{...process.env,KB_PLUGIN_TEST_DIR:plugin,KB_HOME:f.home,GOPROXY:'off'},stdio:'inherit'});
  }finally{f.cleanup();}
  const events=[];const worker=await workWorker({post:p=>events.push(p)});
  async function call(...args){const result=await worker.request(...args);assert(!result.error,result.error);return result.value;}
  try {
    let state=await call('kb.status');
    for(let index=0;state.active&&index<240;index++){await delay(500);state=await call('kb.status');}
    assert(state.total>0,'需先索引本地文档');
    const docs=await call('kb.list',{layer:'primary'});assert(docs.docs.length);
    const first=docs.docs[0];
    const token=randomUUID();
    const query=process.env.KB_SMOKE_QUERY || first.title+'的业务规则是什么';
    const result=await call('kb.search',{query,requestId:token},'panel');
    assert(result.hits.length>0);
    if(state.ready && !result.exact)assert.equal(result.engine,'relations');
    assert(events.some(e=>e.event==='kb.stream'&&e.payload.requestId===token));
    const {id,path,start,end,digest}=result.hits[0];
    const preview=await call('kb.document',{path,digest,line:start,until:end});assert.equal(preview.focus,start);
    const {input}=await call('kb.evidence',{refs:[{id,digest}]});assert(input.includes(path));
    const ctrl=new AbortController();
    const cancelled=worker.request('kb.ask',{query,requestId:randomUUID()},'panel',ctrl.signal);ctrl.abort();
    assert.equal((await cancelled).error,'已停止');
    const requestId=randomUUID();
    const live=worker.request('kb.ask',{query,requestId});
    const stop=await call('kb.cancel',{requestId});
    assert(stop.cancelled);assert.equal((await live).error,'已停止');
    console.log('Work 原生 Worker 两个入口和流事件、引用、草稿、取消已核验',state.total,'篇',state.gpu||'全文检索',result.engine);
  } finally {await worker.close();}
}
if(fileURLToPath(import.meta.url)===process.argv[1])main().catch(e=>{console.error(e.message);process.exitCode=1;});
