import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync,statSync,symlinkSync,unlinkSync,writeFileSync,existsSync,mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { spawn,spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { fixture } from './fixtures.mjs';
import { canon,identifiers,parseDocument,profilesFor,refsIn,resolveLink,tokens } from '../src/core/markdown.mjs';
import { openDB,counts,document,listDocs,readMeta,relations,sources,syncIndex } from '../src/core/corpus.mjs';
import { safeFile,hash,settings } from '../src/core/paths.mjs';
import { analyze,Retriever } from '../src/core/search.mjs';
import { LocalChat,answerProof,citedLines,groundedLines,evidence,searchQuestion,taskEvidence } from '../src/core/answers.mjs';
import { materialize } from '../src/core/qmd.mjs';
import { build,runIndex } from '../src/core/index-job.mjs';
import { connect } from '../src/worker.mjs';

function data(t){const f=fixture();t.after(()=>f.cleanup());return f;}
function prepare(t){const f=data(t);syncIndex(f.config);const db=openDB(f.dir);t.after(()=>db.close());return {...f,db,retriever:new Retriever(db,f.config)};}
const file='CPS/生产/工作单.md';

test('Markdown 层级、CRLF、表头、代码围栏及行区间',()=>{
  const src=['\uFEFF# 主题','## 权限','### 业务正文','必须满足：','','| A | B |','|----|----|','| 条件 | 结果 |','','```mermaid','flowchart TD','  A[步骤甲]-->B[步骤乙]','```','## 结束','```js','# 代码里的标题','```'].join('\r\n');
  const {title,chunks}=parseDocument(file,src);
  assert.equal(title,'主题');assert.equal(chunks.length,3);
  assert.equal(chunks[0].heading,'主题 › 权限 › 业务正文');assert.equal(chunks[0].start,4);assert.equal(chunks[0].end,8);assert.match(chunks[0].body,/A B.*条件.*结果/);
  assert.equal(chunks[1].kind,'diagram');assert.deepEqual([chunks[1].start,chunks[1].end],[10,13]);
  assert.equal(chunks[2].heading,'主题 › 结束');assert.equal(chunks[2].kind,'code');
  const profiles=profilesFor({path:file,system:'CPS',layer:'current',module:'生产',title},chunks);
  assert(profiles[0].text.startsWith('# CPS 生产 主题'));assert.equal(profiles[0].collection,'cps-current');
});
test('表格分片重复表头，长表和空文档可以解析',()=>{
  assert.equal(parseDocument(file,'').chunks.length,0);
  const input='# 记录\n|列头|值|\n|---|---|\n'+Array.from({length:18},(_,i)=>'|'+i+'|'+('文本'.repeat(30))+'|').join('\n');
  const {chunks}=parseDocument(file,input);assert(chunks.length>=3);assert(chunks.every(c=>c.body.startsWith('列头 值')));assert.equal(chunks.at(-1).end,21);
});
test('中文双字词、标识符路径、字段、方法名、大小写与全角归一',()=>{
  assert.deepEqual(tokens('工作单'),['工作','作单']);assert.equal(canon('  ＧＥＴ  '),'get');
  for(const id of ['/demo/work/{id}/start','workservice.save','savework','ops_work_assign'])assert(identifiers('查询：/demo/work/{id}/start，WorkService.SaveWork，ops_work_assign WorkService.Save').includes(id));
  assert.equal(analyze({query:'GET /demo/work/{id}/start'}).literal,'/demo/work/{id}/start');
  assert(analyze({query:'CPS 调度和 DMP 回执'}).cross);assert.equal(analyze({query:'PLC 回读是什么'}).ids.length,0);
});
test('仅解析受支持的本机文档引用，不跟随越界路径或网络链接',()=>{
  assert.equal(resolveLink(file,'../../DMP/调度/调度.md#章节'),'DMP/调度/调度.md');
  for(const name of ['../../../Other/doc.md','https://example.net/a.html','bad%$.md','../../../CPS/.hide/file.md'])assert.equal(resolveLink(file,name),undefined);
  const r=refsIn('[见此](../说明.md) [源码](src/Test.java#L33) [无效](javascript:alert(1))',file);assert.deepEqual(r.links,['CPS/说明.md']);assert(r.sources.includes('src/Test.java#L33'));
});
test('拒绝隐藏文件、绝对路径、符号链接和跨目录预览',t=>{
  const f=data(t);symlinkSync(join(f.docs,file),join(f.docs,'CPS','别名.md'));
  symlinkSync(join(f.docs,'DMP'),join(f.docs,'CPS','子目录'));
  assert.equal(sources(f.docs).length,5);
  for(const rel of ['/etc/passwd','CPS/../DMP/调度/调度.md','CPS/别名.md','CPS/子目录/调度/调度.md','CPS/.hidden/秘密.md','CPS/a.txt','CPS//file.md'])assert.throws(()=>safeFile(f.docs,rel));
});
test('按系统隔离正文与扫描，历史稿不入库且原文保留',t=>{
  const {db,docs}=prepare(t);const state=counts(db);assert.equal(state.total,5);assert(!state.groups.some(g=>g.layer==='history'));
  assert(existsSync(join(docs,'CPS/cps/存档.md')));assert.throws(()=>document(db,docs,{path:'CPS/cps/存档.md'}),/移除/);
  assert.equal(listDocs(db,{layer:'primary'}).length,3);assert.equal(listDocs(db,{layer:'current'}).length,4);
  assert.equal(listDocs(db,{layer:'scan'}).length,2);assert.equal(listDocs(db,{system:'CPS'}).length,1);
  assert.throws(()=>listDocs(db,{layer:'history'}),/范围无效/);assert.equal(listDocs(db,{filter:'工作单'})[0].path,file);
});
test('中断回滚、增量新增更新、文档删除及关联清理不改变原文',t=>{
  const {db,config,docs,write}=prepare(t);
  const src=join(docs,file),before=statSync(src).mtimeMs,generation=readMeta(db,'generation');
  const noChange=syncIndex(config);assert.equal(noChange.changed,0);assert.equal(statSync(src).mtimeMs,before);
  write(file,'# 已修改\n\nChangedRule \n');write('CPS/new.md','# 新文档\n新增');
  assert.throws(()=>syncIndex(config,{checkpoint:rel=>{if(rel===file)throw Error('forced stop');}}),/forced stop/);
  assert.equal(counts(db).total,5);assert.equal(readMeta(db,'generation'),generation);
  assert.throws(()=>document(db,docs,{path:file}),/变化/);
  const changed=syncIndex(config);assert.equal(changed.changed,2);assert.notEqual(changed.generation,generation);
  assert.equal(db.prepare('SELECT count(*) n FROM words WHERE words MATCH ?').get('changedrule').n,1);
  unlinkSync(src);assert.throws(()=>document(db,docs,{path:file}),/移除/);
  assert.equal(syncIndex(config).removed,1);
  for(const q of ['SELECT count(*) n FROM chunks WHERE path=?','SELECT count(*) n FROM shared WHERE dst=?','SELECT count(*) n FROM profiles WHERE path=?'])assert.equal(db.prepare(q).get(file).n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM words WHERE words MATCH ?').get('changedrule').n,0);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
test('工作进程互斥，过期进程锁可恢复，首次索引可取消',async t=>{
  const {dir,config}=data(t);mkdirSync(dir,{recursive:true});
  const lock=join(dir,'index.lock');writeFileSync(lock,String(process.pid));
  await assert.rejects(build(config,{semantic:false}),/其他窗口/);assert(existsSync(lock));
  writeFileSync(lock,'99999999');assert.equal((await build(config,{semantic:false})).total,5);assert(!existsSync(lock));
  const ctrl=new AbortController();const promise=runIndex(config,{signal:ctrl.signal,semantic:false});ctrl.abort();await assert.rejects(promise);
  assert.equal((await runIndex(config,{semantic:false})).changed,0);
});
test('原文引用可复现并带有跨系统关联，草稿只使用重新验证后的选中内容',async t=>{
  const {db,retriever,docs,write}=prepare(t);
  const results=await retriever.run({query:'ops_work_assignment'});assert.equal(results.exact,true);assert.equal(results.hits.length,1);
  const hit=results.hits[0],refs=[{id:hit.id,digest:hit.digest,raw:'ignored',path:'ignored'}];
  const viewed=document(db,docs,{path:hit.path,line:hit.start,until:hit.end,digest:hit.digest});assert.equal(viewed.focus,12);
  assert(viewed.content[viewed.focus-viewed.first].includes('ops_work_assignment'));assert(hit.sources.some(s=>s.endsWith('Order.java#L21')));
  assert(relations(db,viewed).some(d=>d.system==='DMP'));
  const {input}=taskEvidence(db,docs,refs);assert.match(input,/L12–12/);assert(!input.includes('ignored'));assert(!input.includes('设备已完成'));
  assert.throws(()=>taskEvidence(db,docs,[]));assert.throws(()=>taskEvidence(db,docs,[...refs,...refs]));
  write(file,'# 已变化');assert.throws(()=>evidence(db,docs,refs),/已变化/);
});
test('拒绝已移除范围，关键词首批先于模型结果，查询撤销与缺失模型回退',async t=>{
  const {db,config,retriever}=prepare(t);
  assert.equal((await retriever.run({query:'LegacyHistory'})).hits.length,0);
  await assert.rejects(retriever.run({query:'LegacyHistory',layer:'history'}),/范围无效/);
  assert.equal((await retriever.run({query:'AutoStartLegacy'})).hits.length,0);
  const events=[];const ctrl=new AbortController();
  const fake={vector:async()=>{events.push('started');await delay(15);events.push('completed');throw Error('模拟向量不可用');},lexical:async()=>[]};
  const live=new Retriever(db,config,fake);
  const r=await live.run({query:'工单开工'},{first:h=>{assert(h.length);events.push('first');}});
  assert.deepEqual(events,['started','first','completed']);assert(r.warnings.length);assert(r.hits.length);
  const q=live.run({query:'工单开工'},{signal:ctrl.signal});ctrl.abort();await assert.rejects(q);
});
test('回答按有效来源引用过滤，未标注断言、隐藏内容和越界引用均不展示',()=>{
  assert.equal(citedLines('第一条【1】\n第二条[1, 2]\n错误[99]\n未引用\n<think>隐藏[1]</think>',2),'第一条[1]\n第二条[1][2]');
  assert.equal(citedLines('只有结论没有来源',5),'');
  assert.match(searchQuestion('那下一步呢？',['上个条件']),/上个条件/);
  assert.equal(searchQuestion('新问题：另一件事',['上个条件']),'新问题：另一件事');
});
test('真实进程缺失运行时仍可问答降级、手动重建、验证越权入口、关闭',async t=>{
  const f=data(t);
  const child=spawn(process.execPath,['--input-type=module','--eval',`
    import assert from 'node:assert/strict';import { KnowledgeService } from './src/core/service.mjs';
    const service=new KnowledgeService();service.start();await service.settled();
    try {
      const snapshot=service.snapshot();assert.equal(snapshot.total,5);assert(!snapshot.ready);assert(!snapshot.runtime);
      const answer=await service.request('kb.ask',{query:'工单开工'});assert(answer.hits.length);assert.match(answer.answer,/尚未就绪/);
      const unknown=await service.request('kb.ask',{query:'notPresentNoSignal'});assert.match(unknown.answer,/不足/);
      await assert.rejects(service.request('kb.document',{path:'../../escape.md'}));
      await assert.rejects(service.request('kb.search',{query:'任意',layer:'arbitrary'}));
      await assert.rejects(service.request('kb.search',{query:'a'.repeat(601)}));
      await assert.rejects(service.request('kb.list',{system:'other'}));
      await assert.rejects(service.request('kb.evidence',{refs:[]}));
      assert(service.sync({rebuild:true}).started);assert(!service.sync().started);await service.settled();assert.equal(service.snapshot().logs.length,2);
    }finally{await service.close();}
  `],{env:{...process.env,KB_HOME:f.home},stdio:['ignore','ignore','pipe']});
  let log='';child.stderr.on('data',d=>{log+=d;});const [code]=await once(child,'exit');assert.equal(code,0,log);
  const client=connect({panels:{post:()=>{}}});const signal=new AbortController().signal;
  assert((await client.request('kb.status',{}, {panel:{id:'wrong'},signal})).error);client.close();
  assert((await client.request('kb.status',{}, {panel:{id:'knowledge'},signal})).error);
});
test('安装工具的纯文本路径不联网、可重复执行且不把语料打包',t=>{
  const f=data(t);const env={...process.env,KB_HOME:f.home,KB_NETWORK_AUDIT:join(f.root,'audit')};
  for(const n of [0,1]){
    const result=spawnSync(process.execPath,['--import',new URL('./offline.mjs',import.meta.url).href,'tools/setup.mjs','--text-only','--offline','--no-watch','--documents='+f.docs],{env,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);if(n)assert.match(result.stdout,/本次变更 0/);
  }
  assert(!existsSync(env.KB_NETWORK_AUDIT));assert.equal(JSON.parse(readFileSync(join(f.home,'config.json'),'utf8')).watch,false);
  assert.equal(hash(readFileSync(join(f.docs,file))),hash(readFileSync(safeFile(f.docs,file))));
});
test('CPS 旧稿退出索引，现行同目录文件、版本清单与原件保持不变',async t=>{
  const f=data(t);
  const manifest='CPS/cps/.manifest.json';
  const retired='CPS/cps/存档.md';
  const keep='CPS/cps/仍在维护.md';
  const original=readFileSync(join(f.docs,retired));
  f.write(keep,'# 仍在维护\n\nCurrentOnlyTask');
  f.write('CPS/.cps-knowledge-sync.json',JSON.stringify({hashes:{'cps/仍在维护.md':'active'}}));
  f.write(manifest,JSON.stringify({documents:{'仍在维护.md':{}}}));
  syncIndex(f.config);
  const db=openDB(f.dir);t.after(()=>db.close());
  const old=await new Retriever(db,f.config).run({query:'LegacyHistory'});
  assert.equal(old.hits[0].path,retired);
  materialize(db,f.dir);
  const profile=db.prepare('SELECT id,collection FROM profiles WHERE path=?').get(retired);
  const cache=join(f.dir,'profiles',profile.collection,profile.id+'.md');assert(existsSync(cache));
  const before=readMeta(db,'generation');
  db.exec("UPDATE docs SET layer='history' WHERE path='CPS/cps/存档.md'; INSERT INTO meta VALUES('vector:embed-4b','old')");
  assert.throws(()=>document(db,f.docs,{path:retired}),/移除/);
  assert.throws(()=>taskEvidence(db,f.docs,old.hits),/失效/);
  assert.deepEqual(relations(db,{layer:'history',path:retired}),[]);
  f.write(manifest,JSON.stringify({documents:{'存档.md':{},'仍在维护.md':{}}}));
  const migrated=await build(f.config,{semantic:false});
  assert.equal(migrated.removed,1);assert.notEqual(before,migrated.generation);
  assert.equal(readMeta(db,'vector:embed-4b'),undefined);
  assert(!existsSync(cache));assert.deepEqual(original,readFileSync(join(f.docs,retired)));
  assert.equal(db.prepare('SELECT count(*) n FROM words WHERE words MATCH ?').get('legacyhistory').n,0);
  assert.equal(db.prepare('SELECT count(*) n FROM identifiers WHERE term=?').get('legacyhistory').n,0);
  assert.equal((await new Retriever(db,f.config).run({query:'CurrentOnlyTask'})).hits[0].path,keep);
  assert.equal(syncIndex(f.config,{rebuild:true}).total,6);
  assert.equal(syncIndex(f.config).changed,0);
  assert.notEqual(settings({documents:f.docs}).dir.split('/').at(-1),hash(f.docs).slice(0,16));
});

test('问答保留来源编号，隔离同系统不同模块的同名业务，不展示无效引用',()=>{
  const part={system:'CPS',title:'订单',heading:'订单 › 数据与规则',module:'production',kind:'table',layer:'current',path:'CPS/production/订单.md',tag:'business',raw:'| 操作 | 条件 |\n|---|---|\n| 开工 | 工位就绪后可开工 |'};
  const results=answerProof([part,{...part,module:'warehouse',raw:'| 入库 | 状态为 3 |'}, {...part,raw:'开工前需要设备反馈就绪'}],'订单开工需要什么条件？');
  assert.deepEqual(results.map(r=>r.编号),[1,3]);assert(!JSON.stringify(results).includes('入库'));
  assert.equal(citedLines('工位就绪后可开工[1]。状态为3[2]。设备就绪[3]。证据不足[1]',new Set([1,3])),'工位就绪后可开工[1]。\n设备就绪[3]。');
  assert.equal(citedLines('错误[8]无关推断',8),'');
});
test('逐句核对引用，拒绝模型更换业务对象、添加条件或引用无关段落',()=>{
  const proof=[{编号:2,片段:'| 工位 | 工序可开工，示例条件 | 未分配工位时待核实 |'},{编号:3,片段:'这是另一项事实。'}];
  assert.equal(groundedLines('工序可开工，示例条件[2]。未分配工位时待核实 [2]',proof),'工序可开工，示例条件。 [2]\n未分配工位时待核实 [2]');
  for(const invalid of ['工单可开工，示例条件[2]','工序可开工，状态为 8[2]','工序可开工，示例条件[3]','证据不足[3]','工位可开工[9]'])assert.equal(groundedLines(invalid,proof),'');
});

test('本地回答在完整引用到达时推送已核对的句子，丢弃无依据的片段',async()=>{
  const chat=new LocalChat(),received=[];
  const first='工位可用才能开工 [1]',second='还需核对设备状态 [2]';
  chat.warm=async()=>{};
  chat.sequence={clearHistory:async()=>{}};
  chat.model={tokenize:()=>[]};
  chat.api={QwenChatWrapper:class {},LlamaChatSession:class {
    async prompt(_, {onTextChunk:push}){
      push('这是虚构的说法 [1]\n');push('工位可用才能开工 [');
      assert.deepEqual(received,[]);
      push('1]');assert.deepEqual(received,[first]);
      push('\n还需核对设备状态 [2]');
      assert.deepEqual(received,[first,first+'\n'+second]);
      return first+'\n'+second;
    }
    dispose(){}
  }};
  const proof=[{编号:1,片段:'工位可用才能开工'},{编号:2,片段:'还需核对设备状态'}];
  const answer=await chat.generate({query:'开工要求',rows:[{}],proof,onText:text=>received.push(text)});
  assert.equal(received.length,2);assert.equal(received.at(-1),answer);
});
