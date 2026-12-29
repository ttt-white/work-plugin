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
  window.modelReviews=0;
  new MutationObserver(records=>{
    const selector='[data-plugin-review="model.generate"]';
    for(const {addedNodes} of records)for(const el of addedNodes){
      if(el.matches?.(selector)||el.querySelector?.(selector))window.modelReviews++;
    }
  }).observe(document,{childList:true,subtree:true});
  const streams=new Map();
  window.testDelta=({token,text})=>streams.get(token)?.(text);
  const state={project:'/alpha',identity:'alpha',epoch:'1',installed:[{current:release,enabled:true,trusted:true,running:true,grants:[],settings:{}}],
    bundles:[],logs:[],catalogs:[],selected:{},checked:0,checking:false,autoCheck:false};
  window.mygo.callWith=(name,args,options)=>{
    const [a,,c,d,e]=args;
    switch(name){
      case 'AppService.Catalog':window.catalogReads++;return Promise.resolve({models:[{agent:'pi',value:'test/synthetic',label:'测试模型',default:true,efforts:[]}],unavailable:[]});
      case 'PluginService.List':return Promise.resolve(structuredClone(state));
      case 'PluginService.Asset':return Promise.resolve(html);
      case 'PluginService.DetachFrame':return Promise.resolve();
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
  const errors=[],ops=[],prompts=[],requestIds=[];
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
    if(p.method==='model.generate')prompts.push(JSON.parse(p.raw).prompt);
    if(p.method==='chat.provider'){
      const input=JSON.parse(p.raw).input;
      if(input?.op==='submit')requestIds.push(input.requestId);
    }
    return rpc(p,text=>page.evaluate(payload=>window.testDelta(payload),{token:p.token,text}));
  });
  const chat=page.locator('[data-plugin-renderer="declarative-chat"]');
  const query=chat.locator('[data-native-chat-prompt-editor]');
  const button=name=>chat.getByRole('button',{name,exact:typeof name==='string'});
  const latest=()=>chat.locator('[data-native-chat-message-author="agent"]').last();
  let currentRequest='';
  const final=()=>chat.locator('[data-native-chat-message-id="'+currentRequest+'"]').waitFor();
  const first=()=>latest().getByText('工单',{exact:true}).waitFor();
  const started=async action=>{
    const count=requestIds.length,deadline=Date.now()+10000;
    await action();
    while(requestIds.length===count&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(requestIds.length,count+1,'每次操作应提交一个独立请求');
    currentRequest=requestIds.at(-1);
    await chat.locator('[data-native-chat-message-id="'+currentRequest+':user"]').waitFor();
  };
  const send=async text=>started(async()=>{await query.fill(text);await query.press('Enter');});
  const retry=()=>started(()=>button('重新回答').last().click());
  try {
    await page.addInitScript({content:'if(window===window.top){('+desktop.toString()+')('+JSON.stringify({theme:'light',agent:'codex',leftSidebarView:'workspaces'})+');('+init.toString()+')('+JSON.stringify(fixture)+')}'});
    await page.goto(url);
    await page.locator('[data-app-rail-item="panel:local.knowledge-base/knowledge"]').click();
    await query.waitFor();
    if(engine===webkit){
      await button('本地模型').click();
      const picker=page.locator('[data-agent-launch-picker]');
      await picker.getByText('测试模型 · test',{exact:true}).click();
      await page.keyboard.press('Escape');
    }
    await button('pi / test/synthetic').waitFor();
    await send('工单开工');
    await first();
    assert(await button('停止生成').isVisible());
    assert(!/matches|thinking_delta/.test(await latest().innerText()));
    await capture('shared-chat-stream');
    await rpc({op:'continue'});await final();
    assert.match(prompts[0],/工位可用才能开工/);
    assert.doesNotMatch(prompts[0],/\.md|LegacyHistory|AutoStartLegacy/);
    await latest().getByRole('button',{name:/工作单/}).first().click();
    await page.getByRole('dialog').getByText(/工位可用才能开工/).waitFor();
    await page.keyboard.press('Escape');
    await query.fill('保留输入草稿');
    await retry();await first();
    await button('停止生成').click();
    await page.waitForFunction(()=>!document.querySelector('[data-plugin-renderer="declarative-chat"] [data-native-chat-working="true"]'));
    assert.equal(await query.innerText(),'保留输入草稿');
    for(let n=0;n<100&&!ops.includes('stop');n++)await page.waitForTimeout(15);
    assert(ops.includes('stop'));
    assert((await latest().innerText()).includes('工单'));
    await retry();await first();await rpc({op:'continue'});await final();
    assert.equal(await chat.locator('[data-native-chat-message-author="user"]').count(),1);
    await send('那开工前要检查什么？');await first();
    assert.match(JSON.parse(prompts.at(-1).split('\n').at(-1)).question,/工单开工$/);
    await rpc({op:'continue'});await final();
    await chat.getByRole('combobox',{name:'提问方式',exact:true}).click();
    await page.getByRole('option',{name:'智能检索',exact:true}).click();
    await send('工单开工');await final();
    assert.equal(ops.filter(op=>op==='generate').length,5);
    assert.equal(JSON.parse(prompts.at(-1).split('\n').at(-1)).question,'工单开工');
    await chat.getByRole('combobox',{name:'提问方式',exact:true}).click();
    await page.getByRole('option',{name:'智能问答',exact:true}).click();
    await send('请梳理入场申请的完整操作步骤和流程');
    await latest().getByRole('region',{name:'流程指南'}).getByText(/通行管理/).first().waitFor();
    assert(await button('停止生成').isVisible());
    await rpc({op:'continue'});await final();
    const checklist=latest().getByRole('region',{name:'流程清单'});
    await checklist.getByRole('button',{name:'团体',exact:true}).click();
    await checklist.getByRole('switch').click();
    await checklist.getByRole('checkbox').first().click();
    assert.equal(await checklist.getByRole('progressbar').getAttribute('aria-valuetext'),'已核对 1 / 3');
    assert.equal(await latest().locator('ol li').count(),5);
    assert.equal(ops.filter(op=>op==='generate').length,6);
    assert.equal(ops.filter(op=>op==='model.begin').length,6);
    assert.equal(await page.evaluate(()=>window.modelReviews),0);
    await capture('shared-chat-procedure');
    assert.deepEqual(errors,[]);
    console.error(engine.name(),'原生共用对话区、真实 Worker/Go 模型进程、首段核验、停止、重试、追问、原文和流程清单通过');
  }catch(e){
    await capture('work-integration-failure');
    console.error(errors,ops.slice(-12),(await page.locator('body').innerText()).slice(-350));
    throw e;
  }finally{await browser.close();}
}
try{for(const engine of [webkit,chromium])await run(engine);}
finally{await server.close();input.close();process.stdin.unref();await pump;}
