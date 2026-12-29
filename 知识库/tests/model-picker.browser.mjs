import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { prepare } from './bridge.mjs';

for (const engine of [webkit, chromium]) test(engine.name() + ' · 共用 Work 选择器保存并调用所选推理强度', async (t) => {
  const app = await prepare();
  t.after(() => app.close());
  const browser = await engine.launch();
  t.after(() => browser.close());
  const model = { agent: 'pi', model: 'test/picker', label: '共用模型', default: true };
  const pick = [], calls = [];
  const view = await app.connect(browser, 'panel', 330, 780, 'dark', {
    'model.list': () => [model],
    'model.pick': (params) => { pick.push(params); return {agent:model.agent,model:model.model,effort:'xhigh'}; },
    'model.begin': (params) => { calls.push(params); return {selection:'test-selection'}; },
    'model.generate': (params) => { calls.push(params); return {text:'{"matches":[],"terms":[]}'}; },
  });
  const f = view.frame;
  const button = (name) => f.getByRole('button', {name, exact:true});
  await button('配置检索模型').waitFor();
  await view.post({kind:'panelMethods',methods:['model.list','model.pick','model.begin','model.generate']});
  await button('配置检索模型').click();
  await f.getByRole('combobox', {name:'模型来源',exact:true}).click();
  await f.getByRole('option', {name:'Work 宿主模型'}).click();
  assert.deepEqual(await button('Work 模型').evaluate((element) => ({ height: element.getBoundingClientRect().height, font: getComputedStyle(element).fontSize })), {height:32,font:'13px'});
  await button('Work 模型').click();
  await button('应用设置').click();
  await button('已应用').waitFor();
  assert.deepEqual(app.storage.get('kb.model.v1'), {source:'work',agent:model.agent,model:model.model,effort:'xhigh'});
  assert.equal(pick.length, 1);
  assert(pick[0].anchor.width > 0 && pick[0].anchor.x >= 0);
  assert.equal(calls.length, 0, '选模不应调用模型');
  await view.page.keyboard.press('Escape');
  await f.locator('#kb-query').fill('工单开工');
  await button('提交问题').click();
  await button('重新回答').waitFor();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].effort, 'xhigh');
  assert.equal(calls[1].effort, 'xhigh');
  assert.deepEqual(view.failures, []);
});
