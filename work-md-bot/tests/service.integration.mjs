import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activate } from '../src/worker.mjs';
test('MD fork shares previews, never migrates Work Bot, requires confirmation and drains', async t=>{
 const dir=await mkdtemp(join(tmpdir(),'md-integration-')),workspace=join(dir,'project');
 await cp(new URL('../templates/research',import.meta.url),workspace,{recursive:true});
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const development=join(dir,'development');await cp(new URL('../templates/implementation',import.meta.url),development,{recursive:true});
 const handlers=new Map();let drain,status,starts=0;
 const dispose=await activate({
  service:{protocol:1,onDrain(fn){drain=fn;},status(fn){status=fn;}},
  host:{has:()=>true,async call(method,params){
   if(method==='service.paths')return {dataDirectory:join(dir,'data')};
   if(method==='service.migrate')throw Error('fork must never claim legacy migration');
   if(method==='execution.catalog')return {projects:[workspace],models:[{agent:'codex',value:'test',label:'test'}]};
   if(method==='execution.scope')return {projectPath:params.workspacePath,workspacePath:params.workspacePath,branch:'main',identity:'fixture:'+params.workspacePath};
   if(method==='execution.prepare')return params;
   if(method==='execution.start'){starts++;return {id:'run_fixture',revision:1,status:'waiting',config:params.request,execution:params.source,tasks:[],workers:[]};}
   if(method==='execution.changes')return {rows:[],after:''};
   if(method==='execution.topicTasks')return {tasks:[],more:false};
   if(method==='plugins.queries')return [];
   if(method.startsWith('service.'))return true;
   throw Error('unexpected '+method);
  }},
  panels:{handle(name,fn){handlers.set(name,fn);},post(){}},events:{on(){}},log(message){t.diagnostic(message);},
 });t.after(dispose);
 const call=async(method,args=[],windowId=1)=>(await handlers.get('messages.call')({method,args},{panel:{id:'messages',windowId},signal:new AbortController().signal})).value;
 const binding={agent:'codex',model:'test',effort:''};
 const preview=await call('MDPreview',[{scope:{workspacePath:workspace},workflow:'research_report',taskType:'research',goal:'fixture report',bindings:{researcher:binding,reviewer:binding}}]);
 assert.equal(starts,0);assert.equal(preview.request.tasks[1].verification.manual,true);
 const dev=await call('MDPreview',[{scope:{workspacePath:development},workflow:'implement_feature',taskType:'implementation',goal:'bounded repair fixture',bindings:{developer:binding,tester:binding}}]);
 assert.equal(dev.nodes.length,6);assert.equal(dev.nodes.filter(n=>n.kind==='repair').length,1);
 const collector=dev.request.tasks.find(t=>t.when==='any_success');assert.deepEqual(collector.recoveryOf,[1,2,3]);assert.equal(collector.allowEdits,false);assert.equal(starts,0);
 assert.deepEqual((await call('MDReadRules',[{workspacePath:workspace}])).localBindings,{researcher:binding,reviewer:binding});
 assert.deepEqual((await call('MDReadRules',[{workspacePath:development}])).localBindings,{developer:binding,tester:binding});
 assert.deepEqual((await call('MDReadPreview',[preview.id],2)).snapshot,preview.snapshot);
 assert.equal(await call('MDConfirm',[preview.id,preview.snapshot.digest]),'run_fixture');
 assert.equal(await call('MDConfirm',[preview.id,preview.snapshot.digest],2),'run_fixture');assert.equal(starts,1);
 await assert.rejects(call('SubmitPlan',[]),/不提供/);await assert.rejects(call('Migrate',[]),/不支持/);
 await drain('disable');assert.equal((await status()).draining,true);
 await assert.rejects(call('MDPreview',[preview.input]),/停用/);
 assert.equal((await call('MDHistory')).length,2);assert.equal((await status()).active,0);
});
test('MD fork refuses a host without verification methods',async()=>{
 await assert.rejects(activate({service:{protocol:1},host:{has:()=>false}}),/1.14.0/);
});
