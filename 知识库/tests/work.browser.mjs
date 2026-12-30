import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium,webkit } from 'playwright';
import { prepare } from './bridge.mjs';
import { setTimeout as delay } from 'node:timers/promises';

let app;
before(async()=>{app=await prepare();});
after(async()=>{if(app){const noNetwork=app.offline();await app.close();assert(noNetwork,'detected an external network call');}});
const button=(f,name)=>f.getByRole('button',{name,exact:typeof name==='string'});
async function noOverflow(f){
  const overflow=await f.locator('main').evaluate(main=>[...main.querySelectorAll('header,article,[data-testid=turn], [data-slot=textarea]')].filter(el=>el.getBoundingClientRect().right>window.innerWidth+2 || el.getBoundingClientRect().left< -2).map(el=>el.tagName));
  assert.deepEqual(overflow,[]);
}
async function checkBrand(f,count){
  const icons=f.locator('[data-kb-icon]');
  assert.equal(await icons.count(),count);
  for(let i=0;i<count;i++){
    await icons.nth(i).evaluate(img=>img.decode());
    assert(await icons.nth(i).evaluate(img=>img.naturalWidth===32 && img.naturalHeight===32 && img.src.startsWith('data:image/svg+xml')));
  }
}
const checkNoCalls=(hostCalls)=>assert.equal(hostCalls.filter(m=>m.method==='work.openTask').length,0);
for(const engine of [webkit,chromium]){
  const name=engine.name();
  test(name+' · Work 页面 / 输入法 / 检索 / 引用 / 关联 / 仅选中证据带入任务', {timeout:75000},async()=>{
    const browser=await engine.launch();
    const view=await app.connect(browser,'page');const {frame:f,page,failures,post,hostCalls}=view;
    try {
      const edit=f.locator('#kb-query');await edit.waitFor();await checkBrand(f,2);await edit.fill('工单开工');
      await button(f,'提交问题').waitFor();
      await page.waitForFunction(()=>document.querySelector('iframe'));
      await edit.dispatchEvent('compositionstart');await edit.press('Enter');
      await edit.dispatchEvent('compositionend');await delay(130);
      assert.equal(await f.getByTestId('turn').count(),0,'IME did not suppress Enter');
      await edit.fill('保留这个草稿');
      await post({kind:'evt',event:'visibility.changed',payload:{visible:false}});
      await post({kind:'evt',event:'visibility.changed',payload:{visible:true}});
      assert.equal(await edit.inputValue(),'保留这个草稿');
      await edit.fill('工单开工');await button(f,'提交问题').click();
      await button(f,'重新回答').waitFor();await f.getByTestId('answer').waitFor();
      const rows=f.getByTestId('source-tag');assert(await rows.count()>=1);
      await noOverflow(f);
      assert.equal(await f.getByRole('checkbox').count(),0);
      const files=await rows.allInnerTexts();
      assert(files.every(name=>!name.includes('/')),JSON.stringify(files));
      assert.equal(files.filter(name=>name.includes('工单开工')).length,1);
      await view.capture(name+'-source-files');
      await f.getByTestId('source-tag').filter({hasText:'工单开工'}).click();
      await f.locator('[data-testid=original] [data-focus=true]').first().waitFor();
      assert(await f.locator('[data-testid=original] mark').count()>0);
      assert.equal(await f.locator('[data-testid=original] script').count(),0);
      await f.getByLabel('跳至原文行').fill('19');await button(f,'跳转').click();
      await f.locator('[data-focus=true]').getByText('19',{exact:true}).waitFor();
      await button(f,/业务关联/).click();await button(f.getByRole('region',{name:'原文预览',exact:true}),/作业调度/).click();
      await f.getByTestId('side-panel').getByText(/DMP\/调度\/调度.md/).waitFor();
      await page.keyboard.press('Escape');await f.getByTestId('original').waitFor({state:'hidden'});
      await button(f,'带入任务草稿').click();
      await f.getByText(/云端智能体/).waitFor();checkNoCalls(hostCalls);
      await post({kind:'panelMethods',methods:[]});
      await f.getByText(/权限已撤销/).waitFor();assert(await button(f,'打开可编辑草稿').isDisabled());checkNoCalls(hostCalls);
      await post({kind:'panelMethods',methods:['work.openTask']});await button(f,'打开可编辑草稿').click();
      await f.getByText(/云端智能体/).waitFor({state:'hidden'});
      const tasks=hostCalls.filter(m=>m.method==='work.openTask');assert.equal(tasks.length,1);
      const {command,destination,input}=tasks[0].params;
      assert.equal(command,'kb-evidence');assert.equal(destination,'workbench');assert.match(input,/CPS\/生产\/工作单.md/);assert.doesNotMatch(input,/DMP\/调度\/调度.md L|保留这个草稿|本地问答模型|\[2\]/);
      await button(f,'新对话').click();
      await button(f,'全文搜索').click();await edit.fill('/demo/orders/{id}/begin');await edit.press('Enter');
      await f.getByTestId('source-tag').filter({hasText:'工单开工'}).first().waitFor();
      await button(f,'新对话').click();
      await button(f,'浏览目录').click();const filter=f.getByLabel('查找文档');await filter.fill('工作单');
      await filter.evaluate(el=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
      assert(await filter.evaluate(el=>el===document.activeElement),'new chat stole focus from document search');
      await button(f,'工单开工').first().click();
      await f.getByTestId('original').waitFor();await page.keyboard.press('Escape');
      await button(f,'知识库管理').click();
      const table=f.getByRole('table',{name:'系统文档数量'});await table.waitFor();
      assert.deepEqual(await table.getByRole('columnheader').allTextContents(),['系统','当前主文档','全量扫描']);
      assert.deepEqual(await table.getByRole('row').last().getByRole('cell').allTextContents(),['3','2']);
      await button(f,'重建索引').click();await button(f,'取消').click();
      await button(f,'同步文档').click();await page.keyboard.press('Escape');
      assert.deepEqual(failures,[]);
    } catch(e){await view.capture(name+'-page-failure');console.log(failures.slice(0,4));throw e;}
    finally{await view.close();await browser.close();}
  });
  test(name+' · 侧栏 / 窄屏 / 暗色 / 移除历史稿 / 打开整页 / 撤销权限', {timeout:70000},async()=>{
    const browser=await engine.launch();const view=await app.connect(browser,'panel',336,780,'dark');
    const {frame:f,page,post,hostCalls,failures}=view;
    try {
      const edit=f.locator('#kb-query');await edit.waitFor();await checkBrand(f,1);
      await button(f,'全文搜索').click();await edit.fill('LegacyHistory');await button(f,'开始搜索').click();
      await f.getByText('当前资料中没有匹配的内容。').waitFor();
      await f.getByRole('combobox',{name:'资料范围'}).click();await f.getByRole('option',{name:'全量扫描'}).waitFor();
      assert.equal(await f.getByRole('option',{name:'历史版本'}).count(),0);
      await f.getByRole('option',{name:'全量扫描'}).click();
      await edit.fill('AutoStartLegacy');await edit.press('Enter');
      await f.getByTestId('source-tag').filter({hasText:'旧版扫描'}).first().waitFor();await noOverflow(f);
      await view.theme('light');await f.locator('html.light').waitFor({state:'attached'});
      await edit.fill('仍然保留');await post({kind:'panelMethods',methods:['work.openTask']});
      await button(f,'打开知识库整页').waitFor({state:'hidden'});assert.equal(await edit.inputValue(),'仍然保留');
      await post({kind:'panelMethods',methods:['work.openPage']});await button(f,'打开知识库整页').click();await delay(80);
      assert.equal(hostCalls.filter(m=>m.method==='work.openPage').length,1);checkNoCalls(hostCalls);
      await button(f,'浏览目录').click();await f.getByLabel('查找文档').last().waitFor();await page.keyboard.press('Escape');
      await page.setViewportSize({width:300,height:625});await noOverflow(f);
      assert.deepEqual(failures,[]);
    } catch(e){await view.capture(name+'-panel-failure');console.log(failures.slice(0,4));throw e;}
    finally{await view.close();await browser.close();}
  });
}
