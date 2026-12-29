import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { prepare } from './bridge.mjs';

const button = (frame, name) => frame.getByRole('button', {name, exact: typeof name==='string'});
const select = (frame, name) => frame.getByRole('combobox', {name, exact:true});
const choose = async (frame, label, name) => {
  await select(frame, label).click();
  await frame.getByRole('option', {name}).click();
};
const methods = ['work.openTask','knowledge.models','knowledge.retrieve'];
const enable = v => v.post({kind:'panelMethods',methods});
const ready = frame => button(frame,'配置检索模型').filter({hasText:'Work'}).waitFor();
const model = {agent:'pi',model:'test/synthetic',label:'验证模型',default:false};

async function checkModes(view) {
  for(const width of [300,336,320]) {
    await view.page.setViewportSize({width,height:690});
    const modes=view.frame.getByLabel('检索方式').getByRole('button');
    await modes.first().waitFor();
    const rects=await modes.evaluateAll(buttons=>buttons.map(b=>b.getBoundingClientRect().toJSON()));
    assert.equal(rects.length,3);
    assert(rects.every(r=>r.left>=0 && r.right<=width && r.top===rects[0].top),width+'px 检索方式换行或溢出');
  }
}

for (const engine of [webkit,chromium]) {
  test(engine.name()+' · Work 选模、共享、重排、取消、权限变化与全文检索隔离',{timeout:80000},async t=>{
    const app=await prepare();
    t.after(async()=>{const offline=app.offline();await app.close();assert(offline);});
    const browser=await engine.launch();t.after(()=>browser.close());
    let outcome='success', catalog='ready', release;
    const invocations=[],refreshes=[];
    const handlers={
      'knowledge.models':({refresh})=>{
        refreshes.push(refresh);
        if(catalog==='empty')return [];
        if(catalog==='error')throw Error('接口错误');
        const first={agent:'codex',model:'sample',label:'示例模型',default:true};
        return catalog==='removed'?[first]:[first,model,model];
      },
      'knowledge.retrieve':async params=>{
        const {stream,...request}=params;
        invocations.push(request);
        if(outcome==='denied')return {cancelled:true};
        if(outcome==='failed')throw Error('private error');
        if(outcome==='slow')await new Promise(resolve=>{release=resolve;});
        const id=params.candidates.find(p=>p.title.startsWith('DMP'))?.id;
        return {text:JSON.stringify({matches:id?[{id,line:1}]:[],terms:id?[]:['开工']})};
      },
    };
    const main=await app.connect(browser,'page',1160,820,'light',handlers);
    const side=await app.connect(browser,'panel',320,690,'dark',handlers);
    const page=main.frame, panel=side.frame;
    try {
      await checkModes(side);
      await button(panel,'智能检索').click();
      await panel.locator('#kb-query').fill('工单开工');await button(panel,'开始检索').click();
      await panel.getByTestId('evidence').first().waitFor();
      assert.equal(await panel.getByText(/本地问答模型|原文不足/).count(),0);
      assert.equal(side.hostCalls.filter(c=>c.params?.name==='kb.search').at(-1).params.input.keyword,false);
      await button(panel,'新对话').click();
      await page.locator('#kb-query').fill('只在本机提交的草稿');
      await button(page,'提交问题').click();
      await page.getByTestId('turn').first().getByText(/不足|尚未就绪/).waitFor();
      await panel.locator('#kb-query').fill('保留侧栏输入');
      await button(page,'配置检索模型').click();
      await choose(page,'模型来源','Work 宿主模型');
      await page.getByText(/当前 Work 未开放/).waitFor();
      assert(await button(page,'应用设置').isDisabled());
      catalog='empty'; await enable(main);await enable(side);
      await page.getByText(/请先在 Work 配置/).waitFor();
      catalog='error';await button(page,'刷新模型列表').click();
      await page.getByText(/无法读取 Work 模型/).waitFor();
      catalog='ready';await button(page,'刷新模型列表').click();
      await select(page,'Work 模型').filter({hasText:'示例模型'}).waitFor();
      assert.deepEqual(refreshes,[false,true,true]);
      await choose(page,'Work 模型',/验证模型/);
      await main.capture(engine.name()+'-work-settings');
      await button(page,'应用设置').click();
      await button(page,'已应用').waitFor();await ready(panel);
      assert(await page.getByRole('heading',{name:'检索模型',exact:true}).evaluate(e=>e.getBoundingClientRect().top>=70),'保存后看不到模型来源');
      assert.equal(await panel.locator('#kb-query').inputValue(),'保留侧栏输入');
      assert.deepEqual(app.storage.get('kb.model.v1'),{source:'work',agent:model.agent,model:model.model});
      assert.equal(invocations.length,0);
      await main.page.keyboard.press('Escape');
      await page.locator('#kb-query').fill('工单开工');await button(page,'提交问题').click();
      await button(page,/引用 1 作业调度/).waitFor();
      assert.equal(invocations.length,1);
      const request=invocations[0];
      assert.deepEqual(Object.keys(request).sort(),['agent','candidates','model','question']);
      assert.equal(request.question,'工单开工');assert.equal(request.model,model.model);
      assert.doesNotMatch(JSON.stringify(request),/\.md|digest|保留侧栏输入|本机提交|LegacyHistory|Order.java#/);
      await main.capture(engine.name()+'-work-answer');
      await button(page,/引用 1 作业调度/).click();await page.getByTestId('original').waitFor();
      await main.page.keyboard.press('Escape');
      await button(panel,'全文搜索').click();await panel.locator('#kb-query').fill('工单开工');await button(panel,'开始搜索').click();
      await panel.getByTestId('evidence').first().waitFor();assert.equal(invocations.length,1);
      await button(panel,'智能检索').click();
      await panel.locator('#kb-query').fill('手工凭单');await button(panel,'开始检索').click();
      await panel.getByText(/已用 Work 建议/).waitFor();
      await panel.getByTestId('turn').last().getByTestId('source-files').getByText('工作单.md').first().waitFor();
      assert.deepEqual(invocations[1],{agent:'pi',model:model.model,question:'手工凭单',candidates:[]});
      assert.equal(await panel.getByText(/可直接引用的答案|原文不足|依据为源码/).count(),0);
      await checkModes(side);
      await side.capture(engine.name()+'-work-search');
      await button(panel,'配置检索模型').click();
      await select(panel,'Work 模型').filter({hasText:'验证模型'}).waitFor();
      await side.capture(engine.name()+'-work-panel');
      const overflow=await panel.getByRole('dialog').evaluate(d=>d.scrollWidth-d.clientWidth);
      assert(overflow<=2,'窄屏设置横向溢出');
      catalog='removed';await button(panel,'刷新模型列表').click();
      await panel.getByText('原模型已不可用，请重新选择。').waitFor();
      assert(await button(panel,'应用设置').isDisabled());
      catalog='ready';await side.page.keyboard.press('Escape');
      outcome='denied';await page.locator('#kb-query').fill('新问题 工单开工');await button(page,'提交问题').click();
      await page.getByText(/已取消 Work 模型调用/).waitFor();
      assert.equal(invocations.length,3);
      outcome='failed';await button(page,'重试').click();await page.getByText(/Work 模型调用失败/).waitFor();
      assert.equal(await page.getByText(/private error/).count(),0);
      outcome='slow'; await button(page,'重试').click();
      await page.getByText('Work 正在筛选原文').waitFor();
      await button(page,'停止生成').click();await page.getByText('已停止').waitFor();
      release(); await main.post({kind:'panelMethods',methods:[]});
      await button(page,'重试').click();await page.getByText(/当前 Work 未开放/).waitFor();
      assert.equal(invocations.length,5);
      await button(panel,'配置检索模型').click();await choose(panel,'模型来源','本地模型');
      await button(panel,'应用设置').click();await button(panel,'已应用').waitFor();
      await button(page,'配置检索模型').filter({hasText:'本地模型'}).waitFor();
      assert.deepEqual(app.storage.get('kb.model.v1'),{source:'local'});
      assert.deepEqual([...main.failures,...side.failures],[]);
    }catch(err){
      await main.capture(engine.name()+'-model-failure');await side.capture(engine.name()+'-model-panel-failure');
      console.error(main.failures,side.failures,invocations.length);throw err;
    }finally{release?.();await main.close();await side.close();}
  });
}
