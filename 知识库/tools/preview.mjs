import { webkit } from 'playwright';
import { prepare } from '../tests/bridge.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { home } from '../src/core/paths.mjs';
if(!process.env.KB_SCREENSHOTS)throw Error('请设置本机预览输出目录 KB_SCREENSHOTS，例如 '+join(home,'dev','preview'));
const harness=await prepare({real:true});
const browser=await webkit.launch();
try {
  for(const view of ['page','panel']){
    const panel=view==='panel';
    const {frame:f,capture,failures,close,theme}=await harness.connect(browser,view,panel?344:1260,panel?760:838);
    try {
      const box=f.locator('#kb-query');await box.waitFor();
      for(let i=0;i<150;i++){
        const r=await harness.worker.request('kb.status');if(!r.value?.active)break;await delay(300);
      }
      await delay(500);await capture(view+'-initial');
      if(panel)await theme('dark');
      await box.fill(process.env.KB_SMOKE_QUERY||'计划派工以后，工单为什么还不能开工？');
      await box.press('Enter');
      await f.getByTestId('evidence').first().waitFor({timeout:20000});
      await f.getByRole('button',{name:'提交问题'}).waitFor({timeout:115000});
      await delay(200);await capture(view+'-search');
      await f.getByRole('button',{name:/打开原文 1 第/}).click();
      await f.getByTestId('original').waitFor();await delay(450);await capture(view+'-reader');
      await f.getByRole('button',{name:'关闭',exact:true}).click();await delay(350);
      await f.getByRole('button',{name:'知识库管理'}).click();await delay(400);await capture(view+'-status');
      console.log(view,'errors',failures.slice(0,3));
    } catch(e){await capture(view+'-error');console.error(failures.slice(0,6));throw e;} finally{await close();}
  }
  if(!harness.offline())throw Error('检测到网络访问');
} finally {await harness.close();await browser.close();}
