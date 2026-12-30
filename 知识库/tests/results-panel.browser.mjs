import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium,webkit } from 'playwright';
import { prepare } from './bridge.mjs';
for(const engine of [chromium,webkit])test(engine.name()+' 结论、来源标签和统一右侧面板',{timeout:60000},async t=>{
  const app=await prepare();t.after(()=>app.close());
  const browser=await engine.launch();t.after(()=>browser.close());
  const model={source:'work',agent:'pi',model:'test/conclusion'};
  await app.worker.request('kb.configure',model);
  const invocations=[];
  const view=await app.connect(browser,'page',1200,850,'light',{
    'model.list':()=>[model],
    'model.generate':p=>{invocations.push(p);const {candidates}=JSON.parse(p.prompt.split('\n').at(-1));const ref=candidates.find(c=>c.lines.some(l=>l.includes('工位可用'))).id;return {text:'结论：先确认工位可用，再执行工单开工。 ['+ref+']\n1. 核对指派工位。 ['+ref+']\n2. 确认工单状态后开工。 ['+ref+']'};},
  });t.after(()=>view.close());
  const f=view.frame,b=name=>f.getByRole('button',{name,exact:true});
  await view.post({kind:'panelMethods',methods:['model.list','model.generate','work.openTask']});
  await f.locator('#kb-query').fill('工单开工');await b('提交问题').click();
  await b('重新回答').waitFor();
  const answer=f.getByTestId('answer');assert.match(await answer.innerText(),/^结论：先确认工位可用/);
  assert.doesNotMatch(await answer.innerText(),/\[\d+\]|matches|请核对|模型|已核对/);
  assert.equal(await f.getByRole('checkbox').count(),0);
  const tags=f.getByTestId('source-tag');assert.equal(await tags.count(),1);
  await f.locator('#kb-query').fill('保留的后续问题');
  await tags.first().click();await f.getByTestId('original').waitFor();
  assert.equal(await f.getByRole('dialog').count(),0);
  assert.equal(await f.locator('[data-slot=sheet-overlay],[data-slot=dialog-overlay]').count(),0);
  const dock=await f.getByTestId('side-panel').boundingBox();const chat=await f.getByTestId('transcript').boundingBox();
  assert(dock.x>=chat.x+chat.width-2);
  assert.equal(await f.locator('#kb-query').inputValue(),'保留的后续问题');
  await view.capture(engine.name()+'-answer-preview');
  await b('知识库管理').click();await f.getByRole('region',{name:'资料与设置',exact:true}).waitFor();
  await b('重建索引').click();await b('开始重建').waitFor();assert.equal(await f.getByRole('dialog').count(),0);await b('取消').click();
  await b('关闭资料与设置').click();await b('带入任务草稿').click();await f.getByRole('region',{name:'任务草稿',exact:true}).waitFor();
  assert.equal(await f.getByRole('dialog').count(),0);await b('关闭任务草稿').click();
  await b('浏览目录').click();await f.getByRole('region',{name:'资料目录',exact:true}).waitFor();
  await b('关闭资料目录').click();
  await view.page.setViewportSize({width:336,height:740});await view.theme('dark');
  await tags.first().click();await f.getByTestId('original').waitFor();
  assert(await f.getByTestId('side-panel').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await view.capture(engine.name()+'-preview-narrow');
  await b('关闭原文预览').click();assert.equal(await f.locator('#kb-query').inputValue(),'保留的后续问题');
  await f.locator('#kb-query').fill('你能干什么');await b('提交问题').click();
  await f.getByTestId('answer').last().filter({hasText:'直接回答业务规则'}).waitFor();assert.equal(invocations.length,1);
  assert.deepEqual(view.failures,[]);
});
