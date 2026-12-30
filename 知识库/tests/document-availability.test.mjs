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

test('范围不足时，状态、提问和同步都指出未加入 Work 及具体目录', async t => {
  const { service, docs } = context(t, { documentsAllowed: false });
  service.start();
  assert.equal(service.snapshot().available, false);
  assert(service.snapshot().warnings[0].includes(docs));
  assert.match(service.snapshot().warnings[0], /尚未加入 Work 项目/);
  await assert.rejects(service.request('kb.search', { query: '工单开工' }), /尚未加入 Work 项目/);
  service.sync(); await service.settled();
  assert.match(service.snapshot().logs[0].error, /尚未加入 Work 项目/);
});

test('目录不存在、路径为文件与目录结构不匹配提供不同的恢复提示', async t => {
  const { service, docs } = context(t);
  assert.equal(service.available, true);
  rmSync(docs, { recursive: true });
  assert.match(service.snapshot().warnings[0], /文档目录不存在/);
  await assert.rejects(service.request('kb.search', { query: '工单' }), /文档目录不存在/);
  writeFileSync(docs, 'not a directory');
  assert.match(service.documentProblem, /文档路径不是目录/);
  rmSync(docs); mkdirSync(docs);
  assert.match(service.documentProblem, /需直接包含 CPS、DMP 或 FMS 子目录/);
  mkdirSync(join(docs, 'CPS'));
  assert.equal(service.available, true);
  assert.deepEqual(service.snapshot().warnings, []);
});

test('范围检查发现路径不存在时，保留实际原因而非误报 Work 授权不足', t => {
  const { service } = context(t, { documentsAllowed: false, documentsError: 'ENOENT' });
  assert.match(service.documentProblem, /文档目录不存在/);
  assert.doesNotMatch(service.documentProblem, /未加入 Work/);
});

test('实际文件系统拒绝访问时才提示检查系统权限', t => {
  if (process.getuid?.() === 0) return t.skip('root can read chmod-protected directories');
  const { service, docs } = context(t);
  chmodSync(docs, 0);
  try { assert.match(service.documentProblem, /无法读取文档目录.*检查系统文件权限/); }
  finally { chmodSync(docs, 0o700); }
});
