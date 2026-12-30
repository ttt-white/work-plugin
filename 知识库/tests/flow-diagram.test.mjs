import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {flowSteps,flowSVG,flowMarkdown} from '../src/core/flow-diagram.mjs';

test('流程图只取有出处的步骤，保留顺序与条件，转义图中标签',()=>{
  const result={answer:'1. 选择园区 [1]\n2. 启用 PLAN 后填写日期 [2]\n3. 没有引用的不纳入\n4. 保存并提交 [3]'};
  assert.deepEqual(flowSteps(result),['选择园区','启用 PLAN 后填写日期','保存并提交']);
  const svg=flowSVG(['包含 <script> & "引号"','下一步']);
  assert(!svg.includes('<script>'));assert(svg.includes('&lt;script&gt;'));assert(svg.includes('&amp;'));
  assert.deepEqual(flowSteps({answer:'说明 [1]\nA --> B'}),[]);
});
test('离线绘制真实 PNG，完整长路线仍符合宿主消息上限，可用预算不足时保留正文',async()=>{
  const answer=Array.from({length:32},(_,i)=>(i+1)+'. 先核对园区与登记人员，启用 PLAN 后必须填写日期，然后保存并提交。 [1]').join('\n');
  const md=await flowMarkdown({answer},20000-answer.length);
  assert(md.includes('业务流程图 · 32 步'));assert(md.length+answer.length<=20000);
  const data=Buffer.from(md.match(/base64,([^)]*)/)[1],'base64');
  assert.deepEqual([...data.subarray(0,8)],[137,80,78,71,13,10,26,10]);
  const width=data.readUInt32BE(16),height=data.readUInt32BE(20);assert(width>=320);assert(height>2000);
  const parts=[];for(let i=8;i<data.length;){const size=data.readUInt32BE(i);if(data.toString('ascii',i+4,i+8)==='IDAT')parts.push(data.subarray(i+8,i+8+size));i+=size+12;}
  const pixels=inflateSync(Buffer.concat(parts));assert.equal(pixels.length,(Math.ceil(width/8)+1)*height);assert(pixels.some(v=>v!==0&&v!==255));
  assert.equal(await flowMarkdown({answer},10),'');assert.equal(await flowMarkdown({answer:'只有一步 [1]'}),'');
});
test('安装清单的两个聊天入口均使用工作区 Chat 模板，图表资源随包交付',()=>{
 const manifest=JSON.parse(readFileSync(new URL('../src/work-plugin.json',import.meta.url)));
 assert.equal(manifest.contributes.panels.find(p=>p.id==='knowledge').entry,'chat.json');
 assert.equal(manifest.contributes.panels.find(p=>p.id==='knowledge').frame,'declarative');
 assert.equal(manifest.leftSidebar[0].entry,'chat.json');assert.equal(manifest.leftSidebar[0].frame,'declarative');
 const view=JSON.parse(readFileSync(new URL('../src/chat.json',import.meta.url)));assert.equal(view.extends,'work.workspace.chat@1');
 for(const asset of ['resvg.mjs','index_bg.wasm','knowledge-flow.ttf.br','FONT-LICENSE.txt','RESVG-LICENSE.txt'])assert(readFileSync(new URL('../src/vendor/'+asset,import.meta.url)).length>100);
});
