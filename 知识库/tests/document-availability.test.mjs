import assert from 'node:assert/strict';
import test from 'node:test';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KnowledgeService } from '../src/core/service.mjs';
import { fixture } from './fixtures.mjs';

function context(t, overrides = {}) {
  const f = fixture();
  const service = new KnowledgeService({ ...f.config, ...overrides }, () => {}, false);
  t.after(async () => { await service.close(); f.cleanup(); });
  return { ...f, service };
}

test('没有关联目录时给出插件内添加提示，不要求注册项目',async t=>{
  const {service}=context(t,{root:[]});
  service.start();
  assert.equal(service.available,false);
  assert.match(service.documentProblem,/尚未关联文档目录/);
  assert.doesNotMatch(service.documentProblem,/加入 Work 项目/);
  service.sync();await service.settled();
  assert.equal(service.snapshot().warnings.length,1,'同步失败原因不重复显示');
});

test('目录不存在、路径为文件与空目录提供准确状态', async t => {
  const { service, docs } = context(t);
  assert.equal(service.available, true);
  rmSync(docs, { recursive: true });
  assert.match(service.snapshot().warnings[0], /文档目录不存在/);
  await assert.rejects(service.request('kb.search', { query: '工单' }), /文档目录不存在/);
  writeFileSync(docs, 'not a directory');
  assert.match(service.documentProblem, /文档路径不是目录/);
  rmSync(docs); mkdirSync(docs);
  assert.equal(service.documentProblem,'');
  mkdirSync(join(docs, 'CPS'));
  assert.equal(service.available, true);
  assert.deepEqual(service.snapshot().warnings, []);
});

test('实际文件系统拒绝访问时才提示检查系统权限', t => {
  if (process.getuid?.() === 0) return t.skip('root can read chmod-protected directories');
  const { service, docs } = context(t);
  chmodSync(docs, 0);
  try { assert.match(service.documentProblem, /无法读取文档目录.*检查系统文件权限/); }
  finally { chmodSync(docs, 0o700); }
});
