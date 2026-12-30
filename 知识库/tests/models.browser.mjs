import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';
import { prepare } from './bridge.mjs';
const button=(f,name)=>f.getByRole('button',{name,exact:typeof name==='string'});
const select=(f,name)=>f.getByRole('combobox',{name,exact:true});
const choose=async(f,label,name)=>{await select(f,label).click();await f.getByRole('option',{name}).click();};
const methods=['work.openTask','knowledge.models','knowledge.retrieve'];
const model={agent:'pi',model:'test/synthetic',label:'验证模型',default:false};
for(const engine of [webkit,chromium])test(engine.name()+' · 右栏选模、共享、旧版检索、取消与权限变化',{timeout:60000},async t=>{
  const app=await prepare();t.after(async()=>{assert(app.offline());await app.close();});
  const browser=await engine.launch();t.after(()=>browser.close());
  let catalog='ready',outcome='success',release;
  const calls=[],refreshes=[];
  const handlers={
    'knowledge.models':({refresh})=>{
      refreshes.push(refresh);
      if(catalog==='empty')return [];if(catalog==='error')throw Error('private catalog error');
      const first={agent:'codex',model:'sample',label:'示例模型',default:true};
      return catalog==='removed'?[first]:[first,model,model];
    },
    'knowledge.retrieve':async params=>{
      calls.push(params);
      if(outcome==='denied')return {cancelled:true};if(outcome==='failed')throw Error('private model error');
      if(outcome==='slow')await new Promise(resolve=>{release=resolve;});
      const ref=params.candidates.find(c=>c.title.startsWith('DMP'))?.id;
      return {text:JSON.stringify({matches:ref?[{id:ref,line:1}]:[],terms:ref?[]:['开工']})};
    },
  };
  const main=await app.connect(browser,'page',1160,820,'light',handlers),side=await app.connect(browser,'panel',320,690,'dark',handlers);
  t.after(async()=>{release?.();await main.close();await side.close();});
  const f=main.frame,p=side.frame;
  await main.post({kind:'panelMethods',methods:[]});await side.post({kind:'panelMethods',methods:[]});
  await f.locator('#kb-query').fill('只在本机的草稿');await p.locator('#kb-query').fill('保留侧栏输入');
  await button(f,'配置检索模型').click();await choose(f,'模型来源','Work 宿主模型');await f.getByText(/当前 Work 未开放/).waitFor();assert(await button(f,'应用设置').isDisabled());
  catalog='empty';await main.post({kind:'panelMethods',methods});await side.post({kind:'panelMethods',methods});await f.getByText(/请先在 Work 配置/).waitFor();
  catalog='error';await button(f,'刷新模型列表').click();await f.getByText(/无法读取 Work 模型/).waitFor();
  catalog='ready';await button(f,'刷新模型列表').click();await select(f,'Work 模型').filter({hasText:'示例模型'}).waitFor();
  assert.deepEqual(refreshes,[false,true,true]);await choose(f,'Work 模型',/验证模型/);await button(f,'应用设置').click();await button(f,'已应用').waitFor();
  await button(p,'配置检索模型').filter({hasText:'test/synthetic'}).waitFor();assert.equal(await p.locator('#kb-query').inputValue(),'保留侧栏输入');assert.equal(calls.length,0);
  assert.deepEqual(app.storage.get('kb.model.v1'),{source:'work',agent:model.agent,model:model.model});
  assert.equal(await f.getByRole('dialog').count(),0);await viewCapture();await button(f,'关闭资料与设置').click();
  await f.locator('#kb-query').fill('工单开工');await button(f,'提交问题').click();await button(f,'重新回答').waitFor();assert.equal(calls.length,1);
  assert.doesNotMatch(JSON.stringify(calls[0]),/\.md|digest|只在本机|保留侧栏|LegacyHistory|Order.java#/);
  await f.getByTestId('source-tag').filter({hasText:'作业调度'}).click();await f.getByTestId('original').waitFor();assert.equal(await f.getByRole('dialog').count(),0);await button(f,'关闭原文预览').click();
  await button(p,'全文搜索').click();await p.locator('#kb-query').fill('工单开工');await button(p,'开始搜索').click();await p.getByTestId('source-tag').first().waitFor();assert.equal(calls.length,1);
  await button(p,'智能检索').click();await p.locator('#kb-query').fill('手工凭单');await button(p,'开始检索').click();await p.getByTestId('turn').last().getByTestId('source-tag').first().waitFor();assert.equal(calls.length,2);
  assert.equal(calls[1].question,'手工凭单');assert.deepEqual(calls[1].candidates,[]);
  await button(p,'配置检索模型').click();await select(p,'Work 模型').filter({hasText:'验证模型'}).waitFor();
  assert(await p.getByTestId('side-panel').evaluate(el=>el.scrollWidth<=el.clientWidth+1));catalog='removed';await button(p,'刷新模型列表').click();await p.getByText('原模型已不可用，请重新选择。').waitFor();assert(await button(p,'应用设置').isDisabled());await button(p,'关闭资料与设置').click();
  outcome='denied';await f.locator('#kb-query').fill('新问题 工单开工');await button(f,'提交问题').click();await button(f,'重新回答').waitFor();assert.equal(calls.length,3);
  outcome='failed';await button(f,'重新回答').click();await button(f,'重新回答').waitFor();assert.equal(calls.length,4);assert.doesNotMatch(await f.getByTestId('turn').last().innerText(),/private|模型调用|检索过程/);
  outcome='slow';await button(f,'重新回答').click();for(let i=0;i<150&&!release;i++)await wait(25);assert(release);await button(f,'停止生成').click();release();await f.getByText('已停止',{exact:true}).waitFor();
  await main.post({kind:'panelMethods',methods:[]});await button(f,'重新回答').click();await button(f,'重新回答').waitFor();assert.equal(calls.length,5);
  await button(p,'配置检索模型').click();await choose(p,'模型来源','本地模型');await button(p,'应用设置').click();await button(p,'已应用').waitFor();await button(f,'配置检索模型').filter({hasText:'本地模型'}).waitFor();assert.deepEqual(app.storage.get('kb.model.v1'),{source:'local'});
  assert.deepEqual([...main.failures,...side.failures],[]);
  async function viewCapture(){await main.capture(engine.name()+'-work-settings');}
});
