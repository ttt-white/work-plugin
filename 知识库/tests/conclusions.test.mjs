import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { fixture } from './fixtures.mjs';
import { citedConclusion, narrativeLines } from '../src/core/conclusions.mjs';
import { workPrompt } from '../src/core/chat-output.mjs';
const profile=fixture(),previousHome=process.env.KB_HOME;
process.env.KB_HOME=profile.home;
const {syncIndex}=await import('../src/core/corpus.mjs');
const {KnowledgeService}=await import('../src/core/service.mjs');
after(()=>{profile.cleanup();if(previousHome===undefined)delete process.env.KB_HOME;else process.env.KB_HOME=previousHome;});
function setup(t,local=false){
  const f=fixture();syncIndex(f.config);
  const service=new KnowledgeService(f.config,()=>{},local);
  t.after(async()=>{await service.close();f.cleanup();});
  return {...f,service};
}
test('结论模式允许综合表述，引用越界、反问、思考过程和图表代码不进入回答',()=>{
  const candidates=[{lines:['工位可用才能开工']}];
  assert.equal(citedConclusion('先确保工位可用，再开工。 [1]',candidates),'先确保工位可用，再开工。 [1]');
  assert.equal(citedConclusion('<think>私密过程</think>\n结论。 [99]\n需要补充什么？\nA --> B [1]\n<script>bad</script> [1]',candidates),'');
  assert.equal(citedConclusion('先确保工位',candidates,{partial:true}),'');
  assert.deepEqual(narrativeLines('准备工位\n~~~mermaid\nflowchart TD\na --> b\n~~~\n确认开工'),['准备工位','确认开工']);
  assert.match(workPrompt('工单流程',candidates,false,true,true),/第一段先给明确结论/);
});
test('能力问题直接回答，即使没有文档、模型和 Work 项目',async t=>{
  const {service}=setup(t);
  service.config.root=[];
  const result=await service.request('kb.prepare',{query:'你能干什么',synthesis:true});
  assert(result.builtin);assert.match(result.result.answer,/直接回答业务规则/);
  assert.equal(result.candidates.length,0);assert.doesNotMatch(result.result.answer,/补充|请核对|请查看/);
});
test('明确指定 FMS 时仅从 FMS 整理结论，并继续验证快照和原文',async t=>{
  const {service,write,config,docs}=setup(t);
  write('FMS/plugin/工单.md','# 工单\n\n## 使用流程\n1. 打开柔性线工单。\n2. 选择工艺路线并保存。\n3. 下发工单。');
  syncIndex(config);
  const input={query:'如何从 0 创建一个完整的 fms 工单',synthesis:true};
  const p=await service.request('kb.prepare',input);
  assert(p.candidates.length);assert(p.result.hits.every(h=>h.system==='FMS'));
  assert(!JSON.stringify(p.candidates).includes('-->'));
  const text='先选择柔性线和工艺，再保存并下发工单。 [1]';
  const result=await service.request('kb.resolve',{...input,reply:{snapshot:p.snapshot,text}});
  assert.equal(result.answer,text);assert.equal(result.procedure,undefined);
  assert(result.hits.every(h=>h.system==='FMS'));
  const hit=result.hits[0];writeFileSync(join(docs,hit.path),'# 修改了原文');
  await assert.rejects(service.request('kb.resolve',{...input,reply:{snapshot:p.snapshot,text}}),/变化|移除/);
});
test('本地无模型时直接返回可用结论，不输出模型安装过程或让用户反问',async t=>{
  const {service}=setup(t,true);
  const result=await service.request('kb.ask',{query:'工单开工',system:'CPS',synthesis:true});
  assert.match(result.answer,/工位/);assert.doesNotMatch(result.answer,/模型|运行环境|请先查看|补充/);
});
