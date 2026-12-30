import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { syncIndex } from '../src/core/corpus.mjs';
import { KnowledgeService } from '../src/core/service.mjs';
import { connect } from '../src/worker.mjs';
import { fixture } from './fixtures.mjs';

function context(t) {
  const f = fixture();
  syncIndex(f.config);
  const service = new KnowledgeService(f.config, () => {}, false);
  t.after(async () => { await service.close(); f.cleanup(); });
  const prepare = input => service.request('kb.prepare', input);
  const resolve = (input, snapshot, answer) => service.request('kb.resolve', {
    ...input, reply: {snapshot, text: typeof answer === 'string' ? answer : JSON.stringify(answer)},
  });
  return { ...f, service, prepare, resolve };
}

test('Work 无需本地模型，按范围提取候选，重排后只引用真实原文并可回看', async t => {
  const { service, prepare, resolve } = context(t);
  const input = {query:'工单开工',limit:2};
  const {snapshot,candidates,result} = await prepare(input);
  assert.equal(result.hits.length,2);
  assert(candidates.length>result.hits.length);
  for (const p of candidates) assert.deepEqual(Object.keys(p),['id','title','lines']);
  assert.doesNotMatch(JSON.stringify(candidates),/\.md|digest|Order.java#|LegacyHistory|AutoStartLegacy/);
  const dmp = candidates.find(p=>p.title.startsWith('DMP'));
  const cps = candidates.find(p=>p.title.includes('业务正文') && p.title.startsWith('CPS'));
  const matches = [{id:dmp.id,line:1,text:'模型伪造的文本'}, {id:cps.id,line:2}];
  const r = await resolve(input,snapshot,'\x60\x60\x60json\n'+JSON.stringify({matches})+'\n\x60\x60\x60');
  assert.equal(r.engine,'work');
  assert.deepEqual(r.hits.map(h=>h.system),['DMP','CPS']);
  assert.equal(r.answer,'调度队列接收工单，不代表设备已完成。 [1]\n工单开工 · 工位可用才能开工 [2]');
  const h = r.hits[0];
  const doc = await service.request('kb.document',{path:h.path,digest:h.digest,line:h.start,until:h.end});
  assert(doc.content.includes(dmp.lines[0]));
  const {input:draft} = await service.request('kb.evidence',{refs:[h]});
  assert.match(draft,/调度队列接收工单/);
  assert.doesNotMatch(draft,/模型伪造|工位可用/);
  const limited = await prepare({query:'工单开工',system:'CPS',layer:'primary'});
  assert(limited.candidates.length && limited.candidates.every(c=>c.title.startsWith('CPS')));
  assert.equal(service.model,null);assert(!service.chat.loaded);
});

test('智能检索不附带追问历史，模型选出原文后不生成回答',async t=>{
  const {prepare,resolve}=context(t);
  const input={query:'工单开工',history:['上一问仅用于智能问答'],searchOnly:true};
  const {snapshot,candidates,question}=await prepare(input);
  assert.equal(question,input.query);
  const ask={...input,searchOnly:false};
  assert.match((await prepare(ask)).question,/上一问/);
  const selected={matches:[{id:candidates.at(-1).id,line:1}]};
  const r=await resolve(input,snapshot,selected);
  assert.equal(r.engine,'work');assert(r.supported);
  assert.equal(r.hits[0].reason,'Work 模型精排');
  assert.equal(r.answer,undefined);assert.equal(r.quote,undefined);assert.equal(r.note,undefined);
  await assert.rejects(resolve(ask,snapshot,selected),/变化/);
});

test('向 Work 提供的候选数独立于本机结果数量，超出候选范围的选择不生效',async t=>{
  const {prepare,resolve,write,config}=context(t);
  for(let i=1;i<=8;i++)write('CPS/生产/工序'+i+'.md','# 工序'+i+'\n\n工单开工前检查第 '+i+' 个工位。');
  syncIndex(config);config.depth=4;
  const input={query:'工单开工',limit:8,system:'CPS'};
  const {snapshot,result,candidates}=await prepare(input);
  assert.equal(result.hits.length,8);assert.equal(candidates.length,4);
  const r=await resolve(input,snapshot,{matches:[{id:5,line:1}]});
  assert.equal(r.engine,'lexical');assert.deepEqual(r.hits,result.hits);
});

test('Work 扩展词可召回零命中的资料，系统、扫描范围和精确标识符仍受约束', async t => {
  const {prepare,resolve} = context(t);
  for (const [query,system,layer,term,expected] of [
    ['手工凭单','CPS','current','工单',true],['手工凭单','FMS','primary','工单',false],
    ['手工凭单','CPS','primary','AutoStartLegacy',false],['手工凭单','CPS','scan','AutoStartLegacy',true],
    ['NoKnownID','CPS','current','工单',false],['手工凭单','CPS','scan','LegacyHistory',false],
  ]) {
    const input = {query,system,layer};
    const {snapshot,candidates} = await prepare(input);
    assert.deepEqual(candidates,[]);
    const r = await resolve(input,snapshot,{matches:[],terms:[term]});
    assert.equal(!!r.hits.length,expected);
    assert(r.hits.every(h=>h.system===system && h.reason==='Work 扩展检索'));
    assert.equal(r.supported,false);assert.match(r.answer,expected?/找到了相关资料/:/不足/);
  }
});

test('失效快照、文档修改与取消均阻止使用旧的模型结果', async t => {
  const {service,prepare,resolve,write,config} = context(t);
  const input = {query:'工单开工',system:'CPS'};
  const {snapshot} = await prepare(input), reply = {matches:[{id:1,line:1}]};
  await assert.rejects(resolve({...input,system:'DMP'},snapshot,reply),/变化/);
  await assert.rejects(resolve({...input,query:'修改问题'},snapshot,reply),/变化/);
  await assert.rejects(prepare({...input,layer:'history'}),/范围无效/);
  await assert.rejects(service.request('kb.resolve',input),/缺少/);
  await assert.rejects(service.request('kb.ask',input),/已切换/);
  const ctrl = new AbortController();
  const run = service.request('kb.resolve',{...input,reply:{snapshot,text:JSON.stringify(reply)}},ctrl.signal);
  ctrl.abort(); await assert.rejects(run,/abort/i);
  write('CPS/生产/工作单.md','# 已改变\n工单开工必须核验。');
  await assert.rejects(resolve(input,snapshot,reply),/文档已变化/);
  syncIndex(config);
  await assert.rejects(resolve(input,snapshot,reply),/变化/);
});

test('越界行、重复编号、非法关键词和自由文本全部回退到本机，不渲染模型输出', async t => {
  const {prepare,resolve} = context(t);
  const input = {query:'工单开工'};
  const {snapshot,result} = await prepare(input);
  for (const bad of [null,'不是 JSON','x'.repeat(8193),{matches:[{id:99,line:1}]},{matches:[{id:1,line:110}]},
    {matches:[{id:1},{id:1}]},{matches:[{id:'1'}]},{matches:[{id:1,line:1.2}]},{matches:[null]},
    {matches:[],terms:['CPS" OR *']},{matches:[],terms:['word'.repeat(10)]}]) {
    const r = await resolve(input,snapshot,bad);
    assert.equal(r.engine,'lexical');assert.equal(r.answer,undefined);
    assert.deepEqual(r.hits,result.hits);assert.match(r.warnings.at(-1),/仅显示本机/);
  }
});

test('Work 原生 Worker 保存模型来源、冷启动读取、拒绝过期选择且不启动本地模型', async t => {
  const f = fixture();
  const previous = process.env.KB_HOME;
  const network = join(f.home,'network-audit');
  const opts = process.env.NODE_OPTIONS, audit = process.env.KB_NETWORK_AUDIT;
  process.env.KB_HOME=f.home;
  process.env.NODE_OPTIONS='--import='+new URL('./offline.mjs',import.meta.url).href;
  process.env.KB_NETWORK_AUDIT=network;
  const stored = new Map(),events=[];
  let roots=[{id:'docs',path:f.docs}];
  const work={panels:{post:(event,value)=>events.push({event,value})},host:{has:()=>true,call:async method=>method==='project.roots'?roots:[]},storage:{set:async(k,v)=>stored.set(k,v)}};
  const selected={source:'work',agent:'pi',model:'test/demo'};
  let client = connect(work);
  t.after(()=>{
    client.close();
    for(const [key,value] of Object.entries({KB_HOME:previous,NODE_OPTIONS:opts,KB_NETWORK_AUDIT:audit})){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
    f.cleanup();
  });
  const call = (name,input={},view='page')=>client.request(name,input,{panel:{id:'knowledge',view},signal:new AbortController().signal});
  async function status(){
    for(let i=0;i<120;i++){
      const {value,error}=await call('kb.status');assert(!error,error);
      if(!value.active)return value;
      await delay(50);
    }
    assert.fail('同步未完成');
  }
  assert.deepEqual((await status()).preference,{source:'local'});
  assert.match((await call('kb.configure',{...selected,model:'\n'})).error,/有效/);
  assert.equal(stored.size,0);
  const update=await call('kb.configure',{...selected,unrelated:'不保存'});
  assert.deepEqual(update.value,selected);
  assert.deepEqual(stored.get('kb.model.v1'),selected);
  assert.deepEqual((await status()).preference,selected);
  assert(events.some(e=>e.event==='kb.configured'));
  client.close();
  client=connect(work,stored.get('kb.model.v1'));
  events.length=0;
  const loaded=await status();
  assert.equal(loaded.total,5);assert.deepEqual(loaded.preference,selected);
  assert(!events.some(e=>e.event==='kb.progress'&&['warm','embedding','prepare'].includes(e.value.phase)));
  assert((await call('kb.prepare',{...selected,query:'工单开工'},'panel')).value.candidates.length);
  assert.match((await call('kb.prepare',{...selected,model:'removed',query:'工单开工'})).error,/已切换/);
  const lexical = await call('kb.search',{query:'工单开工',keyword:true});assert.equal(lexical.value.engine,'lexical');
  work.storage.set=async()=>{throw Error('test only');};
  assert.match((await call('kb.configure',{source:'local'})).error,/保留原设置/);
  assert.deepEqual((await status()).preference,selected);
  roots=[];
  const blocked=await status();
  assert.equal(blocked.available,false);
  assert.equal(blocked.total,0,'removed Work directory must not expose its old index');
  assert(blocked.warnings.some(w=>w.includes('尚未加入 Work 项目')&&w.includes(f.docs)));
  assert.equal((await call('kb.list')).value.total,0);
  const rejected=(await call('kb.search',{query:'工单开工'})).error;
  assert.match(rejected,/尚未加入 Work 项目/);assert(rejected.includes(f.docs));
  assert.doesNotMatch(rejected,/检查文件权限/);
  roots=[{id:'docs',path:f.docs}];
  assert.equal((await status()).total,5);
  assert.equal(existsSync(network),false);
});
