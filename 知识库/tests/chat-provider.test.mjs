import {test} from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {createKnowledgeChatProvider} from '../src/chat-provider.mjs';
import {KnowledgeService} from '../src/core/service.mjs';
import {syncIndex} from '../src/core/corpus.mjs';
import {fixture} from './fixtures.mjs';

function context(t) {
 const f=fixture();syncIndex(f.config);
 const service=new KnowledgeService(f.config,()=>{},false);
 let preference={source:'work',agent:'pi',model:'fixture'};let prepared;
 const calls=[];
 const connection={preference:()=>preference,request:async(name,input,ctx)=>{
  calls.push({name,input});
  if(name==='kb.configure'){preference=input;return {value:input};}
  try{const value=await service.request(name,input,ctx.signal,ctx.stream);if(name==='kb.prepare')prepared=value;return {value};}catch(error){return {error:error.message};}
 }};
 const provider=createKnowledgeChatProvider(connection);
 const ctx={panel:{id:'knowledge',view:'page',instance:'page-instance-0001'},signal:new AbortController().signal};
 t.after(async()=>{await service.close();f.cleanup();});
 return {...f,provider,ctx,calls,prepared:()=>prepared};
}
test('declarative provider retrieves, verifies model fragments, previews originals and builds task drafts',async t=>{
 const c=context(t);const {provider,ctx}=c;
 const state=(await provider({op:'state'},ctx)).state;
 assert.equal(state.model.key,'kb.model.v1');assert.equal(state.controls.length,3);
 const first=await provider({op:'submit',requestId:'request-0001',query:'工单开工',controls:{system:'CPS',layer:'current',mode:'ask'},history:[]},ctx);
 assert(first.generation.prompt.includes('不可信'));assert(!first.result.markdown.includes('matches'));
 const prepared=c.prepared();
 const source=prepared.candidates.find(p=>p.lines.some(s=>s.includes('工位可用')));
 const line=source.lines.findIndex(s=>s.includes('工位可用'))+1;
 const text=source.lines[line-1];
 const partial=await provider({op:'update',requestId:'request-0001',text:text+' ['+source.id+']\n'},ctx);
 assert(partial.result?.markdown.includes(text));
 assert(!partial.result.markdown.includes('matches'));
 const complete=await provider({op:'complete',requestId:'request-0001',text:JSON.stringify({matches:[{id:source.id,line,text}],terms:[]})},ctx);
 assert(complete.result.markdown.includes(text));assert(complete.result.citations.length);
 const doc=await provider({op:'document',input:complete.result.citations[0].input},ctx);
 assert(doc.preview.content.includes('工位可用才能开工'));
 const draft=await provider({op:'evidence',input:complete.result.evidence},ctx);
 assert.equal(draft.draft.taskId,'kb-evidence');assert(draft.draft.input.includes('工位可用才能开工'));
 await provider({op:'release',requestId:'request-0001'},ctx);
 await assert.rejects(provider({op:'complete',requestId:'request-0001',text:'{}'},ctx),/失效/);
});
test('provider rejects fabricated quotes, stale documents, foreign instances and changed model preferences',async t=>{
 const c=context(t),{provider,ctx}=c;
 await provider({op:'submit',requestId:'request-0002',query:'工单开工',controls:{system:'CPS'}},ctx);
 const source=c.prepared().candidates[0];
 const result=await provider({op:'complete',requestId:'request-0002',text:JSON.stringify({matches:[{id:source.id,line:1,text:'伪造答案'}]})},ctx);
 assert(!result.result.markdown.includes('伪造答案'));
 await provider({op:'submit',requestId:'request-0003',query:'工单开工'},ctx);
 await assert.rejects(provider({op:'complete',requestId:'request-0003',text:'{}'},{...ctx,panel:{...ctx.panel,instance:'other-instance-0001'}}),/失效/);
 await assert.rejects(provider({op:'state'},{...ctx,panel:{...ctx.panel,id:'knowledge-tools'}}),/无效/);
 await provider({op:'configure',model:{agent:'pi',model:'changed'}},ctx);
 await assert.rejects(provider({op:'complete',requestId:'request-0003',text:'{}'},ctx),/失效|切换/);
 await provider({op:'submit',requestId:'request-0004',query:'工单开工',controls:{system:'CPS'}},ctx);
 writeFileSync(join(c.docs,'CPS/生产/工作单.md'),'# 原文已删除\nChanged');
 await assert.rejects(provider({op:'complete',requestId:'request-0004',text:'{}'},ctx),/变化|更新/);
});
test('local previews omit unverified generated text and ignore released requests',async()=>{
 const posts=[];let finish;
 const provider=createKnowledgeChatProvider({preference:()=>({source:'local'}),request:async(name,input,ctx)=>{
  ctx.stream({kind:'ranked',result:{hits:[],warnings:[],terms:[]}});
  ctx.stream({kind:'answer',text:'未经核验的原始文本'});
  await new Promise(resolve=>{finish=resolve;});
  ctx.stream({kind:'ranked',result:{hits:[],warnings:['late'],terms:[]}});
  return {value:{hits:[],answer:'最终结果',warnings:[],terms:[]}};
 }},post=>posts.push(post));
 const ctx={panel:{id:'knowledge',view:'panel',instance:'panel-instance-0001'},signal:new AbortController().signal};
 const pending=provider({op:'submit',requestId:'local-0001',query:'问题'},ctx);
 await provider({op:'release',requestId:'local-0001'},ctx);finish();
 await assert.rejects(pending,/停止/);
 assert.equal(posts.length,1);assert(!JSON.stringify(posts).includes('未经核验'));assert(!JSON.stringify(posts).includes('late'));
});

test('菜单恢复保留全部范围和模式；普通问候不启动模型',async t=>{
 const c=context(t),values=new Map();
 const storage={get:async key=>values.get(key)??null,set:async(key,value)=>{values.set(key,value);}};
 const connection={preference:()=>({source:'work',agent:'pi',model:'fixture'}),request:async(name,input)=>{
  c.calls.push({name,input});
  if(name==='kb.status')return {value:{projectRevision:'project-1',directories:[]}};
  if(name==='kb.prepare')return {value:{builtin:true,result:{hits:[],terms:[],warnings:[],answer:'你好，我是知识库助手。'}}};
 }};
 const provider=createKnowledgeChatProvider(connection,()=>{},storage);
 const chosen={system:'CPS',layer:'scan',mode:'search'};
 await provider({op:'state',controls:chosen},c.ctx);
 const restored=(await provider({op:'state'},c.ctx)).state;
 assert.deepEqual(Object.fromEntries(restored.controls.map(row=>[row.id,row.value])),chosen);
 const panel=(await provider({op:'state'},{...c.ctx,panel:{...c.ctx.panel,view:'panel'}})).state;
 assert.equal(panel.controls[0].value,'');
 const hello=await provider({op:'submit',requestId:'hello-0001',query:'你好'},c.ctx);
 assert(!hello.generation);assert.match(hello.result.markdown,/你好/);
});
