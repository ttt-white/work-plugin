// Exercise native libraries and real file events against an isolated synthetic collection.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync,mkdirSync,symlinkSync,unlinkSync,writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { home,models,modelPresent,modelPath,hasRuntime,settings } from '../src/core/paths.mjs';
import { KnowledgeService } from '../src/core/service.mjs';
import { runIndex } from '../src/core/index-job.mjs';
import { vectorReady } from '../src/core/qmd.mjs';
import { connect } from '../src/worker.mjs';
import { fixture } from '../tests/fixtures.mjs';

// Use the same collection and installed GGUFs for both sources. Exercise the
// real daemon boundary so a stale native context cannot survive a source change.
async function switchModels(){
  const phases=[];
  const work={host:{has:()=>true},storage:{set:async()=>{}},panels:{post:(event,data)=>{
    if(event==='kb.progress')phases.push(data.phase);
  }}};
  const selection={source:'work',agent:'pi',model:'test/offline'};
  const worker=connect(work,selection);
  const request=async(name,input={})=>{
    const {value,error}=await worker.request(name,input,{panel:{id:'knowledge',view:'page'},signal:new AbortController().signal});
    assert(!error,error);return value;
  };
  const ready=async source=>{
    for(let i=0;i<400;i++){
      const state=await request('kb.status');
      if(!state.active){
        assert.equal(state.preference.source,source);assert.deepEqual(state.warnings,[]);
        assert(state.runtime && state.models.slice(0,2).every(m=>m.present));
        assert.equal(state.ready,source==='local');
        if(source==='work'){
          assert(state.models.every(m=>!m.loaded));
          assert(!phases.some(p=>['prepare','embedding','warm'].includes(p)));
        }
        phases.length=0;return;
      }
      await delay(150);
    }
    assert.fail('切换检索模型超时');
  };
  try{
    const query='工单开工需要什么条件';
    await ready('work');
    assert((await request('kb.prepare',{...selection,query})).candidates.length);
    await request('kb.configure',{source:'local'});await ready('local');
    assert.equal((await request('kb.search',{query})).engine,'relations');
    await request('kb.configure',selection);await ready('work');
    assert.equal((await request('kb.prepare',{...selection,query})).result.engine,'lexical');
    console.log('有本地模型时 Work 冷启动、切回本地混合检索与释放模型已通过');
  }finally{worker.close();}
}

async function exercise(){
  const config=settings(),service=new KnowledgeService(config);
  const initial=join(config.root,'CPS/生产/工作单.md');
  const extra=join(config.root,'DMP/调度/交接.md');
  async function refresh(predicate){
    for(let i=0;i<400;i++){
      const state=service.snapshot();
      if(!state.active && predicate(state)){
        assert(!state.warnings.length,JSON.stringify(state.warnings));assert(state.ready,'vector index not ready');return state;
      }
      await delay(150);
    }
    throw Error('自动同步未完成 '+JSON.stringify(service.snapshot().warnings));
  }
  try {
    const stop=new AbortController();
    const interrupted=runIndex(config,{rebuild:true,signal:stop.signal,progress:p=>{if(p.phase==='prepare')stop.abort();}});
    await assert.rejects(interrupted);await delay(350);
    assert.equal(vectorReady(service.db,config),false);
    service.start();await service.settled();
    const base=await refresh(s=>s.total===5);assert(base.watching);
    const ask=async(query,filter={})=>service.request('kb.search',{query,...filter});
    let result=await ask('工单开工需要什么条件');
    assert.equal(result.engine,'relations');assert(result.hits.length);assert.equal(result.hits[0].system,'CPS');
    const stale=result.hits[0];assert(service.model.embeddings.size);assert(service.model.ranked.size);
    const sizes=[service.model.embeddings.size,service.model.ranked.size];
    assert.deepEqual((await ask('工单开工需要什么条件')).hits,result.hits);
    assert.deepEqual(sizes,[service.model.embeddings.size,service.model.ranked.size]);
    writeFileSync(extra,'# 交接复核\n\n## 业务正文\n换班前必须核对队列，绑定交接人。\n');
    const afterAdd=await refresh(s=>s.total===6);
    assert.equal(service.model.embeddings.size,0);assert.equal(service.model.ranked.size,0);
    result=await ask('换班前如何复核交接人',{system:'DMP'});assert(result.hits.some(h=>h.path.endsWith('交接.md')));
    assert(result.hits.every(h=>h.system==='DMP' && h.layer==='current'));
    writeFileSync(initial,'# 工位放行\n\n## 业务正文\n放行前需要检查部件交接单。SampleRelayCheck');
    await assert.rejects(service.request('kb.evidence',{refs:[stale]}));
    await refresh(s=>s.total===6 && s.logs[0].changed>0 && s.generation!==afterAdd.generation);
    assert.equal((await ask('SampleRelayCheck')).hits[0].title,'工位放行');
    unlinkSync(extra);await refresh(s=>s.total===5);assert((await ask('交接',{system:'DMP'})).hits.every(h=>!h.path.endsWith('交接.md')));
    unlinkSync(join(config.root,'FMS/全量扫描/说明.md'));await refresh(s=>s.total===4);
    assert.equal((await ask('ScanService.GetDetail',{system:'FMS',layer:'scan'})).hits.length,0);
    await assert.rejects(ask('旧规则',{system:'CPS',layer:'history'}),/资料范围无效/);
    service.sync({rebuild:true});await service.settled();await refresh(s=>s.total===4);
    for(const rel of ['CPS/生产/工作单.md','CPS/全量扫描/说明.md','DMP/调度/调度.md','FMS/plugin/视图.md'])unlinkSync(join(config.root,rel));
    for(let i=0;i<240 && (service.snapshot().active || service.snapshot().total);i++)await delay(100);
    assert.equal(service.snapshot().total,0);assert.equal(service.snapshot().ready,false);
    assert.deepEqual(service.snapshot().warnings,[]);assert.equal(service.model,null);
    assert.equal((await ask('工位')).hits.length,0);
    writeFileSync(initial,'# 重新建立\n\n新建工位正式启用。ReopenOrderCheck');
    await refresh(s=>s.total===1);
    assert.equal((await ask('ReopenOrderCheck')).hits[0].title,'重新建立');
    console.log('本地模型中断恢复、缓存失效与复用、监听增改删、清空集合及重建已通过',base.gpu);
  } finally {await service.close();}
}
async function main(){
  if(!hasRuntime()||!modelPresent('embed-0.6b')||!modelPresent('rerank'))throw Error('验证需要 0.6B 向量模型和本地精排模型');
  const f=fixture();const audit=join(f.home,'network-audit');
  try {
    writeFileSync(join(f.home,'config.json'),JSON.stringify({documents:f.docs,embedding:'embed-0.6b',watch:true}));
    symlinkSync(join(home,'runtime'),join(f.home,'runtime'),'dir');mkdirSync(join(f.home,'models'));
    for(const id of ['embed-0.6b','rerank'])symlinkSync(modelPath(id),join(f.home,'models',models[id].file));
    const proc=spawn(process.execPath,[process.argv[1],'--child'],{stdio:'inherit',env:{...process.env,KB_HOME:f.home,GGML_METAL_NO_RESIDENCY:'1',NODE_OPTIONS:'--import='+new URL('../tests/offline.mjs',import.meta.url).href,KB_NETWORK_AUDIT:audit}});
    const [code]=await once(proc,'exit');assert.equal(code,0);assert.equal(existsSync(audit),false);
  } finally {f.cleanup();}
}
if(process.argv.includes('--child')){await switchModels();await exercise();}else await main();
