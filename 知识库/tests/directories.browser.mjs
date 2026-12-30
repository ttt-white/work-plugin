import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium,webkit } from 'playwright';
import { prepare } from './bridge.mjs';
for(const [name,engine] of [['Chromium',chromium],['WebKit',webkit]]) {
 test(name+' 多目录管理：独立添加、移除与窄屏布局', {timeout:60000}, async()=>{
  let rows;
  const app=await prepare({setup(f){
    const other=join(f.root,'another-long-directory-name-for-markdown-documents');mkdirSync(other);
    writeFileSync(join(other,'other.md'),'# 设备维护\n\n设备闲置后才能执行维护。');
    rows=[{id:'docs-a',name:'docs',path:f.docs,available:true},{id:'docs-b',name:'another-long-directory-name-for-markdown-documents',path:other,available:true}];
  }});
  app.setDirectories([]);
  const browser=await engine.launch();
  const view=await app.connect(browser,'panel',336,850,'dark',{'directory.select':()=>{app.setDirectories(rows);return {changed:true};}});
  try {
    const f=view.frame;
    await f.getByRole('button',{name:'知识库管理',exact:true}).click();
    await f.getByRole('button',{name:'添加目录',exact:true}).click();
    await f.getByText('已关联 2 个文档目录',{exact:true}).waitFor();
    await f.getByText(rows[1].path,{exact:true}).waitFor();
    const overflow=await f.locator('[data-slot=sheet-content]').evaluate(el=>el.scrollWidth>el.clientWidth+1);
    assert.equal(overflow,false);
    await f.getByRole('button',{name:'移除目录 '+rows[0].path,exact:true}).click();
    await f.getByText('已关联 1 个文档目录',{exact:true}).waitFor();
    await view.theme('light');
    assert.deepEqual(view.failures,[]);
    await view.capture(name+'-document-directories');
  } finally {await view.close();await browser.close();await app.close();}
 });
}
