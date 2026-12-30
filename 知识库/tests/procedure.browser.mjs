import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';
import { prepare } from './bridge.mjs';
import { guideFile, guideText, question } from './procedure-fixture.mjs';
const button=(f,name)=>f.getByRole('button',{name,exact:true});
for(const engine of [webkit,chromium])test(engine.name()+' · 流程直接给步骤、去除核对清单、来源去重和右栏预览',{timeout:60000},async t=>{
  const app=await prepare({setup:f=>f.write(guideFile,guideText)});t.after(()=>app.close());
  const browser=await engine.launch();t.after(()=>browser.close());
  const model={source:'work',agent:'pi',model:'test/guide'};await app.worker.request('kb.configure',model);
  let call;
  const view=await app.connect(browser,'page',1200,850,'light',{
    'model.list':()=>[model],'model.generate':params=>new Promise(resolve=>{call={params,resolve};}),
  });t.after(async()=>{call?.resolve({cancelled:true});await view.close();});
  const f=view.frame;await f.locator('#kb-query').fill(question);await button(f,'提交问题').click();
  for(let i=0;i<150&&!call;i++)await wait(25);assert(call);
  assert.match(call.params.prompt,/第一段先给明确结论/);assert.doesNotMatch(call.params.prompt,/JSON Lines/);
  const {candidates}=JSON.parse(call.params.prompt.split('\n').at(-1));
  const item=part=>candidates.find(c=>c.lines.some(s=>s.includes(part))).id;
  const head='先准备园区和人员，再填写、保存并提交入场申请。 ['+item('通行管理')+']\n';
  const steps=['选择园区','申请人必须已登记','保存信息','点击提交','通行记录'].map((part,i)=>(i+1)+'. '+part+'。 ['+item(part)+']').join('\n');
  const id=view.hostCalls.find(c=>c.method==='model.generate').id;
  await view.post({kind:'delta',id,text:head});const answer=f.getByTestId('answer');await answer.filter({hasText:'先准备园区和人员'}).waitFor();
  await view.post({kind:'delta',id,text:steps});await answer.filter({hasText:'通行记录'}).waitFor();
  call.resolve({text:head+steps});await button(f,'重新回答').waitFor();
  assert.equal(await f.getByRole('checkbox').count(),0);assert.equal(await f.getByRole('progressbar').count(),0);
  assert.equal(await f.getByTestId('source-tag').count(),1);assert.doesNotMatch(await answer.innerText(),/\[\d+\]|核对进度|请补充/);
  await button(f,'复制回答').click();await f.getByText('已复制',{exact:true}).waitFor();
  await f.getByTestId('source-tag').click();await f.getByTestId('original').filter({hasText:'入场申请操作指南'}).waitFor();assert.equal(await f.getByRole('dialog').count(),0);
  await view.page.keyboard.press('Escape');await f.getByTestId('side-panel').waitFor({state:'hidden'});
  await view.page.setViewportSize({width:336,height:710});await view.theme('dark');await view.capture(engine.name()+'-guide-dark');
  assert(await f.getByTestId('transcript').evaluate(el=>el.scrollWidth<=el.clientWidth+1));assert.deepEqual(view.failures,[]);
});
