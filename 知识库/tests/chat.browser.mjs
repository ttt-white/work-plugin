import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';
import { prepare } from './bridge.mjs';

const get = (frame,name) => frame.getByRole('button',{name,exact:typeof name==='string'});
for(const engine of [webkit, chromium]) {
  test(engine.name()+' · 连续对话、逐段引用、回看、停止与重新回答', {timeout:60000},async t=>{
    const app=await prepare();
    t.after(async()=>{const offline=app.offline();await app.close();assert(offline);});
    const browser=await engine.launch();t.after(()=>browser.close());
    const model={agent:'pi',model:'test/stream',source:'work'};
    const response=await app.worker.request('kb.configure',model,'page');
    assert.deepEqual(response.value,model);
    const calls=[];
    const view=await app.connect(browser,'page',1100,800,'light',{
      'knowledge.retrieve':params=>new Promise(resolve=>{
        const cps=params.candidates.find(c=>c.lines.some(line=>line.includes('工位可用才能开工')));
        const dmp=params.candidates.find(c=>c.lines.some(line=>line.includes('调度队列接收工单')));
        const selected=params.question.startsWith('那') && cps
          ? [{id:cps.id,line:1}]
          : [cps,dmp].filter(Boolean).map((p,i)=>({id:p.id,line:i?1:2}));
        calls.push({params,selected,done:()=>resolve({text:JSON.stringify({matches:selected})})});
      }),
    });
    t.after(async()=>{for(const op of calls)op.done();await view.close();});
    const {frame:f,page,post}=view;
    const rows=f.getByTestId('turn'),last=rows.last(),input=f.locator('#kb-query');
    const answer=last.getByTestId('answer');
    const send=async question=>{
      const n=calls.length;
      await input.fill(question);await get(f,'提交问题').click();
      for(let i=0;i<150&&n===calls.length;i++)await wait(30);
      assert.equal(calls.length,n+1);return calls.at(-1);
    };
    try {
      await f.getByText(/全库 5 份/).first().waitFor();
      await post({kind:'panelMethods',methods:['knowledge.models','knowledge.retrieve']});
      await f.getByText(/提交后由 Work 确认/).first().waitFor();
      // The same suite runs against older Work installations without events.
      const first=await send('工单开工');
      assert.equal(first.selected.length,2);
      const progress=(op,matches)=>post({kind:'evt',event:'knowledge.progress',payload:{id:op.params.stream,matches}});
      if(first.params.stream){
        await progress(first,[{id:100,line:1}]);await wait(90);
        assert.equal(await answer.count(),0);
        await progress(first,first.selected.slice(0,1));
        await get(last,/引用 1 工单开工/).waitFor();
        assert.equal(await get(last,/引用 2/).count(),0);
        assert.equal(await last.getAttribute('data-phase'),'answer');
        assert(await get(f,'停止生成').isVisible());
        await progress(first,first.selected);
        await get(last,/引用 2 作业调度/).waitFor();
        assert.equal(await last.getAttribute('data-phase'),'answer');
      }
      first.done();await get(f,'重新回答').waitFor();
      assert.equal(await last.getByTestId('evidence').count(),0);
      const sources=get(last,/条原文/);await sources.click();
      await last.getByTestId('evidence').first().waitFor();
      await sources.click();
      await get(last,'复制回答').click();await last.getByText('已复制',{exact:true}).waitFor();
      const second=await send('那开工前要检查什么？');
      assert.match(second.params.question,/工单开工$/);
      second.done();await get(f,'重新回答').waitFor();
      assert.equal(await rows.count(),2);
      assert.equal(await f.locator('[data-author=user]').count(),2);
      assert.equal(await f.getByTestId('answer').count(),2);
      await f.getByText('已复制',{exact:true}).waitFor({state:'hidden'});
      await view.capture(engine.name()+'-chat');
      await page.setViewportSize({width:336,height:575});await view.theme('dark');
      const third=await send('工单开工');
      if(third.params.stream)await progress(third,third.selected.slice(0,1));
      else third.done();
      await answer.waitFor();
      if(third.params.stream)await get(last,/引用 1 工单开工/).waitFor();
      await input.fill('保留跟进问题');await get(f,'停止生成').click();
      await last.getByText('已停止',{exact:true}).waitFor();
      const frozen=await answer.textContent();
      if(third.params.stream)await progress(third,third.selected);
      third.done();await wait(180);
      assert.equal(await answer.textContent(),frozen);
      await get(f,'重试').click();
      for(let i=0;i<100&&calls.length<4;i++)await wait(40);
      assert.equal(calls.length,4);assert.equal(await rows.count(),3);
      assert.equal(await input.inputValue(),'保留跟进问题');
      const viewport=f.getByTestId('transcript');
      await viewport.evaluate(el=>{el.scrollTop=0;});await get(f,'回到最新消息').waitFor();
      calls[3].done();await get(f,'重新回答').waitFor();
      assert.equal(await viewport.evaluate(el=>el.scrollTop),0);
      await get(f,'回到最新消息').click();
      assert(await viewport.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<3));
      assert(await viewport.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await view.capture(engine.name()+'-chat-narrow');
      await get(f,'新对话').click();assert.equal(await rows.count(),0);
      assert.deepEqual(view.failures,[]);
    }catch(err){await view.capture(engine.name()+'-chat-failure');throw err;}
  });
}
