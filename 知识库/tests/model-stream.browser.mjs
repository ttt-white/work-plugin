import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';
import { frameScript, prepare } from './bridge.mjs';

const get = (frame,name) => frame.getByRole('button',{name, exact:typeof name==='string'});
for (const engine of [webkit,chromium]) {
  test(engine.name()+' · 通用模型通道逐字到达，双入口隔离、取消和过期响应', {
    timeout:60000, skip:!frameScript().includes('model.generate') && '旧版宿主仅提供一次性响应',
  },async t=>{
    const app=await prepare();
    t.after(async()=>{const offline=app.offline();await app.close();assert(offline);});
    const browser=await engine.launch();t.after(()=>browser.close());
    const model={agent:'pi',model:'test/stream',source:'work'};
    assert.deepEqual((await app.worker.request('kb.configure',model,'page')).value,model);
    const calls=[];
    async function open(surface) {
      const view=await app.connect(browser,surface,surface==='page'?1060:340,780,surface==='page'?'light':'dark',{
        'model.list':()=>[model],
        'model.generate':params=>new Promise(done=>calls.push({params,done})),
        'knowledge.retrieve':()=>{throw Error('unexpected legacy request');},
      });
      t.after(async()=>{for(const op of calls)op.done({cancelled:true});await view.close();});
      await view.frame.getByText(/全库 5 份|5 份文档/).first().waitFor();
      await view.post({kind:'panelMethods',methods:['model.list','model.generate','knowledge.models','knowledge.retrieve']});
      await get(view.frame,'配置检索模型').filter({hasText:'test/stream'}).waitFor();
      return view;
    }
    const main=await open('page'), side=await open('panel');
    const f=main.frame;
    const send=async (view,question)=>{
      const n=calls.length;
      await view.frame.locator('#kb-query').fill(question);
      await get(view.frame,'提交问题').click();
      for(let i=0;i<150&&calls.length===n;i++)await wait(25);
      assert.equal(calls.length,n+1);
      const op=calls.at(-1);
      const id=view.hostCalls.filter(c=>c.method==='model.generate').at(-1).id;
      assert(id>0);
      assert.deepEqual(Object.keys(op.params).sort(),['agent','model','prompt']);
      assert.doesNotMatch(op.params.prompt,/\.md|digest|LegacyHistory|Order.java#/);
      const {candidates}=JSON.parse(op.params.prompt.split('\n').at(-1));
      const c=candidates.find(x=>x.lines.some(s=>s.includes('工位可用才能开工')));
      const match={id:c.id,line:2,text:c.lines[1]};
      const text=JSON.stringify({matches:[match],terms:[]});
      const row=view.frame.getByTestId('turn').last();
      const emit=(text,seq=id)=>view.post({kind:'delta',id:seq,text});
      return {id,emit,row,answer:row.getByTestId('answer'),text,done:()=>op.done({text})};
    };
    try {
      // Choosing a Chinese IME candidate must not submit a partial question.
      const input=f.locator('#kb-query');
      await input.fill('工单');
      await input.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true})));
      assert.equal(await input.inputValue(),'工单');
      assert.equal(await f.getByTestId('turn').count(),0);
      const live=await send(main,'工单开工');
      const other=await send(side,'工单开工');
      const prefix=live.text.split('工单开工')[0];
      await live.emit('不应出现',live.id+99);
      await live.emit(prefix+'工单');
      await live.answer.getByText('工单',{exact:true}).waitFor();
      await wait(120);
      assert.equal(await live.answer.innerText(),'工单');
      assert.equal(await other.answer.count(),0);
      assert.equal(await get(live.row,/引用/).count(),0);
      await live.emit('开工 · 工位可用');
      await live.answer.filter({hasText:'工位可用'}).waitFor();
      assert.doesNotMatch(await live.answer.innerText(),/才能开工/);
      assert.equal(await live.row.getAttribute('data-phase'),'answer');
      assert(await get(f,'停止生成').isVisible());
      await main.capture(engine.name()+'-live-prefix');
      await live.emit(live.text.split('工位可用')[1]);
      await get(live.row,/引用 1 工单开工/).waitFor();
      assert.equal(main.hostCalls.filter(c=>c.params?.name==='kb.resolve').length,1,'one check per source');
      live.done();await get(f,'重新回答').waitFor();
      assert.equal(main.hostCalls.filter(c=>c.params?.name==='kb.resolve').length,2,'final recheck');
      await other.emit(prefix+'工单');await other.answer.waitFor();
      await get(side.frame,'停止生成').click();
      await other.row.getByText('已停止',{exact:true}).waitFor();
      await other.emit(other.text.slice(prefix.length+2));other.done();await wait(150);
      assert.equal(await other.answer.innerText(),'工单');
      await get(other.row,/条原文/).click();
      await other.row.getByTestId('evidence').first().waitFor();
      assert(await get(other.row,'重试').isVisible());
      const later=await send(main,'新问题 工单开工');
      await live.emit('来自旧请求的无效数据');
      await later.emit(prefix+'虚构的现场操作 [1]');await wait(130);
      assert.equal(await later.answer.count(),0);
      later.done();await get(later.row,'重新回答').waitFor();
      assert.doesNotMatch(await later.row.innerText(),/虚构|无效数据/);
      assert.deepEqual([...main.failures,...side.failures],[]);
    }catch(err){await main.capture(engine.name()+'-stream-error');await side.capture(engine.name()+'-side-error');throw err;}
  });
}
