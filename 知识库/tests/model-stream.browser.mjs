import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';
import { prepare } from './bridge.mjs';
const button=(f,name)=>f.getByRole('button',{name,exact:true});
for(const engine of [webkit,chromium])test(engine.name()+' · 结论流式、双入口隔离、停止和过期增量',{timeout:60000},async t=>{
  const app=await prepare();t.after(async()=>{assert(app.offline());await app.close();});
  const browser=await engine.launch();t.after(()=>browser.close());
  const model={source:'work',agent:'pi',model:'test/stream'};
  await app.worker.request('kb.configure',model);
  const calls=[];
  async function open(surface){
    const view=await app.connect(browser,surface,surface==='page'?1100:336,800,'light',{
      'model.list':()=>[model],
      'model.generate':params=>new Promise(done=>calls.push({params,done})),
    });
    t.after(async()=>{for(const call of calls)call.done({cancelled:true});await view.close();});
    await button(view.frame,'配置检索模型').filter({hasText:'test/stream'}).waitFor();
    return view;
  }
  const main=await open('page'),side=await open('panel');
  async function send(view,question){
    const n=calls.length;
    await view.frame.locator('#kb-query').fill(question);await button(view.frame,'提交问题').click();
    for(let i=0;i<150&&calls.length===n;i++)await wait(25);
    assert.equal(calls.length,n+1);
    const op=calls.at(-1),id=view.hostCalls.filter(c=>c.method==='model.generate').at(-1).id;
    assert.doesNotMatch(op.params.prompt,/\.md|digest|LegacyHistory|Order.java#/);
    const {candidates}=JSON.parse(op.params.prompt.split('\n').at(-1));
    const ref=candidates.find(c=>c.lines.some(s=>s.includes('工位可用'))).id;
    const text='先确认工位可用，再执行工单开工。 ['+ref+']\n1. 核对指派工位和工单状态。 ['+ref+']';
    const row=view.frame.getByTestId('turn').last();
    return {id,text,row,answer:row.getByTestId('answer'),emit:(text,seq=id)=>view.post({kind:'delta',id:seq,text}),done:()=>op.done({text})};
  }
  const input=main.frame.locator('#kb-query');await input.fill('工单');
  await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true})));
  assert.equal(await main.frame.getByTestId('turn').count(),0);
  const live=await send(main,'工单开工'),other=await send(side,'工单开工');
  await live.emit('旧请求内容',live.id+99);await live.emit('先确认工位');await wait(100);
  assert.equal(await live.answer.count(),0);
  await live.emit(live.text.slice('先确认工位'.length).split('\n')[0]+'\n');
  await live.answer.filter({hasText:'先确认工位可用'}).waitFor();
  assert.equal(await other.answer.count(),0);
  assert.doesNotMatch(await live.answer.innerText(),/\[\d+\]|旧请求|matches/);
  await live.emit(live.text.split('\n')[1]);
  await live.answer.filter({hasText:'核对指派工位'}).waitFor();
  assert.equal(await live.row.getByTestId('source-tag').count(),1);
  await main.capture(engine.name()+'-live-conclusion');
  live.done();await button(main.frame,'重新回答').waitFor();
  assert(main.hostCalls.filter(c=>c.params?.name==='kb.resolve').length>=2);
  await other.emit(other.text.split('\n')[0]+'\n');await other.answer.waitFor();
  await button(side.frame,'停止生成').click();
  await other.row.getByText('已停止',{exact:true}).waitFor();const frozen=await other.answer.innerText();
  await other.emit(other.text.split('\n')[1]);other.done();await wait(120);
  assert.equal(await other.answer.innerText(),frozen);
  const later=await send(main,'新问题 工单开工');await live.emit('过期内容');await later.emit('无效引用不会展示。 [999]\n');await wait(100);
  assert.equal(await later.answer.count(),0);later.done();await button(main.frame,'重新回答').waitFor();
  assert.doesNotMatch(await later.answer.innerText(),/过期内容|无效引用/);
  assert.deepEqual([...main.failures,...side.failures],[]);
});
