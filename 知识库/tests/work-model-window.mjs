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
const server=await preview({configFile:false,logLevel:'silent',build:{outDir:process.env.KB_WORK_DIST||'dist'},preview:{host:'127.0.0.1',port:0,open:false}});
const url=server.resolvedUrls.local[0];
let next=0;
const pending=new Map();
const pump=(async()=>{
  for await(const line of lines){
    const msg=JSON.parse(line);
    const item=pending.get(msg.id);
    if(!item)throw Error("Unknown desktop call");
    if(msg.delta!==undefined){await item.delta(msg.delta);continue;}
    pending.delete(msg.id);
    if(msg.error)item.reject(Error(msg.error));else item.resolve(msg.result);
  }
})();
function rpc(p,delta){
  return new Promise((resolve,reject)=>{
    const id=++next;pending.set(id,{resolve,reject,delta});
    process.stdout.write(JSON.stringify({...p,id})+"\n");
  });
}
function init({release,html}){
  const other=window.mygo.callWith;
  window.catalogReads=0;
  const streams=new Map();
  window.testDelta=({token,text})=>streams.get(token)?.(text);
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
      case 'PluginService.GenerateModel':{
        streams.set(a,args[1].listener);
        const abort=()=>void window.knowledgeFixture({op:'stop',token:a});
        options.signal.addEventListener('abort',abort,{once:true});
        return window.knowledgeFixture({op:'generate',token:a}).finally(()=>{
          streams.delete(a);options.signal.removeEventListener('abort',abort);
        });
      }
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
    return rpc(p,text=>page.evaluate(payload=>window.testDelta(payload),{token:p.token,text}));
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
      await plugin.getByText(/已连接 Work 流式接口/).waitFor();
      await button('应用设置').click();
      await button('已应用').waitFor();
      assert(await plugin.getByRole('heading',{name:'检索模型',exact:true}).evaluate(el=>el.getBoundingClientRect().top>=75));
      await capture('work-config');await page.keyboard.press('Escape');
    }
    await button('配置检索模型').filter({hasText:'test/synthetic'}).waitFor();
    await plugin.locator('#kb-query').fill('工单开工');await button('提交问题').click();
    const review=page.locator('[data-plugin-review="model.generate"]');
    await review.waitFor();
    assert.match(await review.innerText(),/test\/synthetic/);
    assert.match(await review.innerText(),/工位可用才能开工/);
    assert.doesNotMatch(await review.innerText(),/\.md|LegacyHistory|AutoStartLegacy/);
    assert(!ops.includes('generate'));
    await capture('work-review');
    await review.getByRole('button',{name:'取消',exact:true}).click();
    await plugin.getByText(/已取消 Work 模型调用/).waitFor();
    assert(!ops.includes('generate'));
    await button('重试').click();
    await review.getByRole('button',{name:'确认调用'}).click();
    // The synthetic provider cannot emit any more text until this assertion
    // succeeds. Displaying a completed result with a timer would deadlock here.
    const first=plugin.getByTestId('answer');
    await first.getByText('工单',{exact:true}).waitFor();
    assert.equal(await first.innerText(),'工单');
    assert(await button('停止生成').isVisible());
    await capture('work-stream');
    await rpc({op:'continue'});
    await button(/引用 1 工单开工/).waitFor();
    assert.equal(ops.filter(op=>op==='generate').length,1);
    assert.equal(ops.filter(op=>op==='cancel').length,1);
    await capture('work-result');
    await button(/引用 1 工单开工/).click();await plugin.getByTestId('original').waitFor();
    await page.keyboard.press('Escape');
    await button('重新回答').click();
    await review.getByRole('button',{name:'确认调用'}).click();
    await first.getByText('工单',{exact:true}).waitFor();
    await button('停止生成').click();
    await plugin.getByText('已停止',{exact:true}).waitFor();
    for(let i=0;i<100&&!ops.includes('stop');i++)await page.waitForTimeout(15);
    assert(ops.includes('stop'),'no cancellation on the desktop transport');
    assert.equal(await first.innerText(),'工单');
    await button('重试').click();
    await review.getByRole('button',{name:'确认调用'}).click();
    await first.getByText('工单',{exact:true}).waitFor();
    await rpc({op:'continue'});
    await button(/引用 1 工单开工/).waitFor();
    await button('重新回答').waitFor();
    assert.equal(await plugin.getByTestId('turn').count(),1);
    await button('智能检索').click();
    await plugin.locator('#kb-query').fill('工单开工');await button('开始检索').click();
    await review.waitFor();
    assert.doesNotMatch(await review.innerText(),/工单开工 工单开工/);
    await review.getByRole('button',{name:'确认调用'}).click();
    const last=plugin.getByTestId('turn').last();
    await last.getByText('Work 模型精排',{exact:true}).first().waitFor();
    assert.equal(await last.getByRole('button',{name:/引用 1/}).count(),0);
    assert.equal(ops.filter(op=>op==='generate').length,4);
    await capture('work-retrieval');
    assert.deepEqual(errors,[]);
    console.error(engine.name(),'Work 模型选择、审阅、拒绝、首段可见后放行尾段、停止、原文跳转与独立检索通过');
  }catch(e){
    await capture('work-integration-failure');
    console.error(errors,ops.slice(-12),(await page.locator('body').innerText()).slice(-350));
    throw e;
  }finally{await browser.close();}
}
try{for(const engine of [webkit,chromium])await run(engine);}
finally{await server.close();input.close();process.stdin.unref();await pump;}
