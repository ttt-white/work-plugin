// Private pipe to TestKnowledgeWindowModel. Only the MyGo transport is replaced.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { preview } from 'vite';
import { chromium,webkit } from 'playwright';
const { desktop }=await import(join(process.env.WORK_SOURCE,'tests/browser/support/desktop.mjs'));
const input=createInterface({input:process.stdin,crlfDelay:Infinity});
const lines=input[Symbol.asyncIterator]();
const receive=async()=>JSON.parse((await lines.next()).value);
const fixture=await receive();
const server=await preview({configFile:false,logLevel:'silent',build:{outDir:'dist'},preview:{host:'127.0.0.1',port:0,open:false}});
const url=server.resolvedUrls.local[0];
let chain=Promise.resolve();
function init({release,html}){
  const other=window.mygo.callWith;
  window.catalogReads=0;
  const state={project:'/alpha',identity:'alpha',epoch:'1',installed:[{current:release,enabled:true,trusted:true,running:true,grants:[],settings:{}}],
    bundles:[],logs:[],catalogs:[],selected:{},checked:0,checking:false,autoCheck:false};
  window.mygo.callWith=(name,args,options)=>{
    const [a,,c,d,e]=args;
    switch(name){
      case 'AppService.Catalog':window.catalogReads++;return other(name,args,options);
      case 'PluginService.List':return Promise.resolve(structuredClone(state));
      case 'PluginService.Asset':return Promise.resolve(html);
      case 'PluginService.Methods':return window.knowledgeFixture({op:'methods',instance:d});
      case 'PluginService.FrameCall':return window.knowledgeFixture({op:'call',instance:c,method:d,raw:e});
      case 'PluginService.RetrieveKnowledge':return window.knowledgeFixture({op:'retrieve',token:a});
      case 'PluginService.Cancel':return window.knowledgeFixture({op:'cancel',token:a});
      default:return name.startsWith('PluginService.')?Promise.resolve(''):other(name,args,options);
    }
  };
}
async function run(engine){
  const browser=await engine.launch();
  const page=await browser.newPage({locale:'zh-CN',viewport:{width:1340,height:860}});
  page.setDefaultTimeout(10000);
  const errors=[],ops=[];
  const capture=async name=>{
    if(!process.env.KB_SCREENSHOTS)return;
    mkdirSync(process.env.KB_SCREENSHOTS,{recursive:true});
    await page.screenshot({path:join(process.env.KB_SCREENSHOTS,engine.name()+'-'+name+'.png'),animations:'disabled'});
  };
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(/^https?:/,route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  await page.exposeBinding('knowledgeFixture',({frame},p)=>{
    if(frame!==page.mainFrame())throw Error('only the workbench may review');
    ops.push(p.method||p.op);
    const result=chain.then(async()=>{
      process.stdout.write(JSON.stringify(p)+'\n');
      const reply=await receive();if(reply.error)throw Error(reply.error);return reply.result;
    });
    chain=result.catch(()=>{});return result;
  });
  const plugin=page.frameLocator('#plugin-page iframe');
  const button=name=>plugin.getByRole('button',{name,exact:typeof name==='string'});
  try {
    await page.addInitScript({content:'if(window===window.top){('+desktop.toString()+')('+JSON.stringify({theme:'light',agent:'codex',leftSidebarView:'workspaces'})+');('+init.toString()+')('+JSON.stringify(fixture)+')}'});
    await page.goto(url);
    await page.locator('[data-app-rail-item="panel:local.knowledge-base/knowledge"]').click();
    await plugin.getByText(/全库 5 份/).first().waitFor();
    if(engine===webkit){
      await button('配置检索模型').click();
      await plugin.getByRole('combobox',{name:'模型来源'}).click();
      await plugin.getByRole('option',{name:'Work 宿主模型'}).click();
      await plugin.getByRole('combobox',{name:'Work 模型'}).filter({hasText:'测试模型'}).waitFor();
      const reads=await page.evaluate(()=>window.catalogReads);
      await button('刷新模型列表').click();
      await page.waitForFunction(n=>window.catalogReads>n,reads);
      await button('应用设置').click();
      await button('已应用').waitFor();
      assert(await plugin.getByRole('heading',{name:'检索模型',exact:true}).evaluate(el=>el.getBoundingClientRect().top>=75));
      await capture('work-config');await page.keyboard.press('Escape');
    }
    await button('配置检索模型').filter({hasText:'test/synthetic'}).waitFor();
    await plugin.locator('#kb-query').fill('工单开工');await button('提交问题').click();
    const review=page.locator('[data-plugin-review="knowledge.retrieve"]');
    await review.waitFor();
    assert.match(await review.innerText(),/test\/synthetic/);
    assert.match(await review.innerText(),/工位可用才能开工/);
    assert.doesNotMatch(await review.innerText(),/\.md|LegacyHistory|AutoStartLegacy/);
    assert(!ops.includes('retrieve'));
    await capture('work-review');
    await review.getByRole('button',{name:'取消',exact:true}).click();
    await plugin.getByText(/已取消 Work 模型调用/).waitFor();
    assert(!ops.includes('retrieve'));
    await button('重试').click();
    await review.getByRole('button',{name:'确认检索'}).click();
    await button(/引用 1 工单开工/).waitFor();
    assert.equal(ops.filter(op=>op==='retrieve').length,1);
    assert.equal(ops.filter(op=>op==='cancel').length,1);
    await capture('work-result');
    await button(/引用 1 工单开工/).click();await plugin.getByTestId('original').waitFor();
    await page.keyboard.press('Escape');
    await button('智能检索').click();
    await plugin.locator('#kb-query').fill('工单开工');await button('开始检索').click();
    await review.waitFor();
    assert.doesNotMatch(await review.innerText(),/工单开工 工单开工/);
    await review.getByRole('button',{name:'确认检索'}).click();
    const last=plugin.getByTestId('turn').last();
    await last.getByText('Work 模型精排',{exact:true}).first().waitFor();
    assert.equal(await last.getByRole('button',{name:/引用 1/}).count(),0);
    assert.equal(ops.filter(op=>op==='retrieve').length,2);
    await capture('work-retrieval');
    assert.deepEqual(errors,[]);
    console.error(engine.name(),'Work 模型选择、原生审阅、拒绝、确认、受限进程、原文跳转与独立检索通过');
  }catch(e){
    await capture('work-integration-failure');
    console.error(errors,ops.slice(-12),(await page.locator('body').innerText()).slice(-350));
    throw e;
  }finally{await browser.close();}
}
try{for(const engine of [webkit,chromium])await run(engine);}
finally{await chain;await server.close();input.close();process.stdin.unref();}
