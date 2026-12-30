import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';
import { prepare } from './bridge.mjs';
const button=(f,name)=>f.getByRole('button',{name,exact:true});
for(const engine of [webkit,chromium])test(engine.name()+' · 连续问答、复制、回看、停止和重新回答',{timeout:60000},async t=>{
  const app=await prepare();t.after(async()=>{assert(app.offline());await app.close();});
  const browser=await engine.launch();t.after(()=>browser.close());
  const model={source:'work',agent:'pi',model:'test/chat'};await app.worker.request('kb.configure',model);
  const calls=[];
  const view=await app.connect(browser,'page',1100,800,'light',{
    'model.list':()=>[model],
    'model.generate':params=>new Promise(resolve=>{
      const {question,candidates}=JSON.parse(params.prompt.split('\n').at(-1));
      const ref=candidates.find(c=>c.lines.some(s=>s.includes('工位可用'))).id;
      const text=Array.from({length:12},(_,i)=>(i+1)+'. 工位可用后，核对工单状态并执行开工。 ['+ref+']').join('\n');
      calls.push({question,text,done:()=>resolve({text})});
    }),
  });t.after(async()=>{for(const c of calls)c.done();await view.close();});
  const f=view.frame,input=f.locator('#kb-query'),rows=f.getByTestId('turn');
  async function send(question){
    const n=calls.length;await input.fill(question);await button(f,'提交问题').click();
    for(let i=0;i<150&&calls.length===n;i++)await wait(25);
    assert.equal(calls.length,n+1);return calls.at(-1);
  }
  const first=await send('工单开工');first.done();await button(f,'重新回答').waitFor();
  await button(f,'复制回答').click();await f.getByText('已复制',{exact:true}).waitFor();
  assert.equal(await rows.last().getByTestId('source-tag').count(),1);
  const second=await send('那开工前需要哪些条件？');assert.match(second.question,/工单开工$/);second.done();await button(f,'重新回答').waitFor();
  assert.equal(await rows.count(),2);assert.equal(await f.getByTestId('answer').count(),2);
  await view.page.setViewportSize({width:336,height:575});await view.theme('dark');
  const third=await send('工单开工');await input.fill('保留跟进问题');await button(f,'停止生成').click();
  await rows.last().getByText('已停止',{exact:true}).waitFor();third.done();await wait(100);
  await button(rows.last(),'重新回答').click();
  for(let i=0;i<150&&calls.length<4;i++)await wait(25);
  assert.equal(calls.length,4);assert.equal(await rows.count(),3);assert.equal(await input.inputValue(),'保留跟进问题');
  calls[3].done();await button(rows.last(),'重新回答').waitFor();
  const viewport=f.getByTestId('transcript');await viewport.evaluate(el=>{el.scrollTop=0;});await button(f,'回到最新消息').waitFor();
  await view.capture(engine.name()+'-chat-narrow');await button(f,'回到最新消息').click();
  assert(await viewport.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<3));
  assert(await viewport.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await button(f,'新对话').click();assert.equal(await rows.count(),0);assert.deepEqual(view.failures,[]);
});
