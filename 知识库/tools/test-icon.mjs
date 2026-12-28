// Bundle the real host icon registry without building, installing, or changing Work.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join,resolve } from 'node:path';
import { build } from 'vite';
import { chromium,webkit } from 'playwright';

const host=process.env.WORK_SOURCE||join(homedir(),'Desktop/应用/chat');
const dir=resolve(import.meta.dirname,'../dist/knowledge-base');
const {contributes,leftSidebar}=JSON.parse(readFileSync(join(dir,'work-plugin.json'),'utf8'));
const panel=contributes.panels.find(p=>p.id===leftSidebar[0].panel);
assert.equal(panel.icon,'knowledge-base');
assert.deepEqual(readFileSync(join(dir,panel.icon+'.svg')),readFileSync(join(host,'src/chat/icons',panel.icon+'.svg')));
const entry=join(host,'src/chat/plugins/knowledge-icon-check.ts');
const result=await build({root:host,configFile:false,envDir:false,publicDir:false,logLevel:'error',define:{'process.env.NODE_ENV':JSON.stringify('production')},
  plugins:[{name:'test-entry',resolveId(id){if(id===entry)return id;},load(id){if(id===entry)return `
    import { createElement as h } from 'react';
    import { createRoot } from 'react-dom/client';
    import { resolvePanelIcon, PanelIcon } from './icons';
    const name=${JSON.stringify(panel.icon)};
    const Icon=resolvePanelIcon(name);
    createRoot(document.getElementById('main')).render(['light','dark'].map(t=>h('section',{key:t,className:t},
      h('div',{},h(PanelIcon,{name}),h('strong',{},'知识库')),
      ...[14,16,20,24,32,56,96].map(size=>h(Icon,{key:size,size})))));
    `;}}],build:{write:false,lib:{entry,name:'WorkIconTest',formats:['iife']}}});
const code=(Array.isArray(result)?result[0]:result).output.find(item=>item.type==='chunk').code;
const output=process.env.KB_SCREENSHOTS;
if(output)mkdirSync(output,{recursive:true});
for(const engine of [webkit,chromium]){
  const browser=await engine.launch();
  try{
    const page=await browser.newPage({viewport:{width:592,height:256},deviceScaleFactor:2,offline:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(4500);
    await page.setContent(`<!DOCTYPE html><meta charset=utf-8><style>
      body{margin:0;font:14px system-ui}section,div{display:flex;align-items:center}section{box-sizing:border-box;justify-content:space-between;padding:0 24px;height:128px}
      .light{color:#212939;background:#fff}.dark{color:#f2f4f7;background:#18191d}div{gap:8px;border-radius:8px;padding:8px 14px;background:rgba(120,130,160,.12)}
      </style><main id="main"></main>`);
    await page.addScriptTag({content:code});
    const marks=page.locator('svg[data-brand="knowledge-base"] image');await marks.first().waitFor({state:'attached'}).catch(e=>{throw errors.length?Error(errors.join(' ')):e;});
    assert.equal(await marks.count(),16);assert.deepEqual(errors,[]);
    await marks.first().evaluate(async node=>{const img=new Image();img.src=node.href.baseVal;await img.decode();if(!img.src.startsWith('data:image/svg+xml'))throw Error('缺少内嵌图标');});
    if(output)await page.screenshot({path:join(output,'icon-'+engine.name()+'.png')});
    console.log(engine.name(),'Work 菜单、侧栏及深浅主题图标渲染通过');
  }finally{await browser.close();}
}
