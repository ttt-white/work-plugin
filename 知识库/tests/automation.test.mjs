import assert from 'node:assert/strict';
import test from 'node:test';
import {realpathSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {activate} from '../src/worker.mjs';

test('知识库定时动作仅统计指定范围，拒绝过期目录授权',async t=>{
 const root=mkdtempSync(join(realpathSync(tmpdir()),'work-kb-check-'));
 const before=process.env.KB_HOME;
 process.env.KB_HOME=join(root,'profile');
 t.after(()=>{if(before===undefined)delete process.env.KB_HOME;else process.env.KB_HOME=before;rmSync(root,{recursive:true,force:true});});
 mkdirSync(process.env.KB_HOME);
 const docs=join(root,'docs');
 const configure=documents=>writeFileSync(join(process.env.KB_HOME,'config.json'),JSON.stringify({documents}));
 configure(docs);
 for(const relative of ['CPS','CPS/全量扫描','DMP']){
   mkdirSync(join(docs,relative),{recursive:true});
   writeFileSync(join(docs,relative,'private.md'),'private text');
 }
 let invoke, directories=[{id:'docs',path:docs,available:true}];
 await activate({host:{has:()=>true,call:async()=>directories},automations:{handle(id,fn){assert.equal(id,'inventory');invoke=input=>fn(input,{signal:new AbortController().signal})}}});
 const preview=input=>invoke({kind:'preview',input});
 const run=plan=>invoke({kind:'run',runId:'test',plan});
 for(const [input,count] of [[{},2],[{系统:'CPS'},1],[{包含全量扫描:true},3],[{系统:'FMS'},0]]){
  const {plan}=await preview(input);
  const result=await run(plan);
  assert.equal(result.ok,count>0);
  assert.ok(result.message.includes(count+' 篇'));
  assert.doesNotMatch(JSON.stringify({plan,result}),/private|work-kb-check/);
 }
 assert.ok((await preview({系统:'unknown'})).error);
 const {plan}=await preview({});
 directories=[];
 assert.ok((await run(plan)).error);
});
