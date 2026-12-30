import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sources, syncIndex, openDB, document, listDocs } from '../src/core/corpus.mjs';
import { safeFile, settings } from '../src/core/paths.mjs';
import { KnowledgeService } from '../src/core/service.mjs';
import { resolveLink } from '../src/core/markdown.mjs';
import { connect } from '../src/worker.mjs';

function fixture(t){
  const base=mkdtempSync(join(realpathSync(tmpdir()),'kb-directories-'));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const a=join(base,'a','notes'),b=join(base,'b','notes');
  for(const path of [a,b,join(a,'child')])mkdirSync(path,{recursive:true});
  writeFileSync(join(a,'same.md'),'# 排产规则\n\n准备工位后才能创建派工单。参见[后续](child/next.md)。');
  writeFileSync(join(a,'child/next.md'),'# 后续步骤\n\n派工单下达后应核对工序。');
  writeFileSync(join(b,'same.md'),'# 设备规则\n\n设备闲置后才能执行维护。');
  writeFileSync(join(a,'other.txt'),'忽略');
  symlinkSync(join(b,'same.md'),join(a,'linked.md'));
  return {base,a,b,rows:[{id:'a',name:'notes',path:a,available:true},{id:'nested',name:'child',path:join(a,'child'),available:true},{id:'b',name:'notes',path:b,available:true}]};
}

test('多个任意目录、同名目录及同名文件正确区分来源，重叠目录去重且原文链接不跨根',t=>{
  const {base,rows,a,b}=fixture(t);
  const config={root:rows,dir:join(base,'index'),embed:'embed-0.6b',depth:8,watch:false};
  const indexed=sources(rows);
  assert.equal(indexed.length,3);
  assert.equal(new Set(indexed.map(row=>row.path)).size,3);
  assert(indexed.every(row=>row.system==='其他'));
  syncIndex(config);
  const db=openDB(config.dir);t.after(()=>db.close());
  const docs=listDocs(db,{system:'其他',layer:'current'});
  assert.equal(docs.length,3);
  for(const doc of docs){assert(document(db,rows,{path:doc.path}).content.length);assert(safeFile(rows,doc.path).startsWith(a)||safeFile(rows,doc.path).startsWith(b));}
  const main=docs.find(row=>row.title==='排产规则'),next=docs.find(row=>row.title==='后续步骤');
  assert.equal(resolveLink(main.path,'child/next.md'),next.path);
  assert.equal(resolveLink(main.path,'../../../../escape.md'),undefined);
  assert.throws(()=>safeFile(rows,main.path.replace('same.md','../same.md')));
  assert.throws(()=>safeFile([rows[2]],main.path),/关联已移除/);
  assert.deepEqual(settings({documents:a}).root,a,'保留单路径维护配置');
  assert.equal(settings({documents:[a,b]}).root.length,2,'接受多个维护路径');
});

test('部分目录不可用时仍索引其余目录并说明具体路径',async t=>{
  const {base,rows,b}=fixture(t);
  rows[2].available=false;
  const service=new KnowledgeService({root:rows,dir:join(base,'partial'),embed:'embed-0.6b',depth:8,watch:false},()=>{},false);
  t.after(()=>service.close());
  service.sync();await service.settled();
  const status=service.snapshot();
  assert(status.available);assert.equal(status.total,2);
  assert.equal(status.warnings.filter(row=>row.includes(b)).length,1);
});

test('真实 Worker 文档读取独立于项目授权；冷启动 MCP 查询等待索引，移除目录后拒绝旧引用',async t=>{
  const {base,rows,a,b}=fixture(t),before=process.env.KB_HOME;
  process.env.KB_HOME=join(base,'profile');
  mkdirSync(process.env.KB_HOME);
  let directories=rows;
  const work={panels:{post(){}},host:{has:()=>true,call:async method=>{
    if(method==='directory.list')return directories;
    throw Error('未授予 Work 项目权限');
  }},storage:{set:async()=>{}}};
  const client=connect(work,{source:'work',agent:'pi',model:'text-only'});
  t.after(()=>{client.close();if(before===undefined)delete process.env.KB_HOME;else process.env.KB_HOME=before;});
  const call=(name,input={})=>client.request(name,input,{panel:{id:'knowledge-tools',view:'panel',instance:'mcp-test'},signal:new AbortController().signal});
  const result=await call('kb.mcpSearch',{query:'创建派工单'});
  assert(!result.error,result.error);assert(result.value.hits.length);
  const hit=result.value.hits[0];assert.equal(hit.title,'排产规则');
  assert((await call('kb.document',{path:hit.path,digest:hit.digest})).value);
  directories=[rows[2]];
  assert((await call('kb.document',{path:hit.path,digest:hit.digest})).error);
  const after=await call('kb.mcpSearch',{query:'设备维护'});
  assert(after.value.hits.every(row=>row.title!=='排产规则'));
  assert.equal((await call('kb.status')).value.total,1);
  assert.notEqual(a,b);
});


test('MCP 仅查文档，即使已关联源码也不读取源码或调用模型',async t=>{
  const {base,rows}=fixture(t);
  const service=new KnowledgeService({root:rows,dir:join(base,'mcp-docs'),embed:'embed-0.6b',depth:8,watch:false},()=>{},false);
  t.after(()=>service.close());
  service.projects={available:()=>true,search:()=>{throw Error('不应检索源码');},close(){}};
  service.chat.generate=()=>{throw Error('不应调用模型');};
  service.sync();await service.settled();
  const result=await service.request('kb.mcpSearch',{query:'创建派工单'});
  assert(result.hits.length);assert.equal(result.answer,undefined);assert(result.hits.every(row=>row.path.startsWith('文档/')));
  await assert.rejects(()=>service.request('kb.mcpSearch',{query:'创建派工单',layer:'code'}),/只查询文档/);
});
