import test from 'node:test';
import { connect } from '../src/worker.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, linkSync, symlinkSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { KnowledgeService } from '../src/core/service.mjs';
import { syncIndex } from '../src/core/corpus.mjs';
import { fixture } from './fixtures.mjs';

function setup(t) {
  const f = fixture();
  syncIndex(f.config);
  const service = new KnowledgeService(f.config, () => {}, false);
  t.after(async () => {
    await service.close();
    f.cleanup();
  });
  const roots = ['First', 'Second', 'Third'].map((id) => ({ id, path: join(f.root, id), name: 'CPS-Demo' }));
  const put = (root, file, text) => {
    const path = join(root.path, file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
    return path;
  };
  for (const r of roots)
    put(r, 'controller/Order.ts', 'export function StartDemoOrder(){ /* 工单开工 ' + r.id + ' */ }\n');
  return { ...f, roots, put, service, run: (name, input, signal) => service.request('kb.' + name, input, signal) };
}

test('多选同名项目，文档与源码混合召回，旧版与无关联保持只搜文档', async (t) => {
  const { roots, service, run } = setup(t);
  const input = { query: '工单开工' };
  const old = await run('search', { ...input, projects: roots });
  assert(old.hits.length && old.hits.every((h) => h.id > 0));
  service.setProjects([roots[0], roots[1], roots[0]]);
  const status = await run('status', {});
  assert.equal(status.projects.length, 2);
  assert.notEqual(status.projects[0].name, status.projects[1].name);
  const data = await run('prepare', input);
  assert.equal(data.result.hits.filter((h) => h.layer === 'code').length, 2);
  assert(data.result.hits.some((h) => h.id > 0));
  assert.match(JSON.stringify(data.candidates), /StartDemoOrder/);
  assert(!JSON.stringify(data).includes(roots[0].path));
  assert.doesNotMatch(JSON.stringify(data), /Third/);
  const only = { query: 'StartDemoOrder', layer: 'code', system: 'CPS' };
  const prep = await run('prepare', only);
  assert.equal(prep.candidates.length, 2);
  const r = await run('resolve', {
    ...only,
    reply: { snapshot: prep.snapshot, text: JSON.stringify({ matches: [{ id: 2, line: 1 }] }) },
  });
  assert.match(r.answer, /StartDemoOrder/);
  const [a, b] = r.hits;
  assert(a.id < 0 && b.id < 0 && a.id !== b.id);
  assert.match((await run('document', a)).content[0], /StartDemoOrder/);
  const draft = await run('evidence', { refs: [a, b] });
  assert.match(draft.input, /First/);
  assert.match(draft.input, /Second/);
  for (const layer of ['primary', 'scan']) assert.equal((await run('search', { ...only, layer })).hits.length, 0);
  assert.equal((await run('search', { ...only, layer: 'current', system: 'FMS' })).hits.length, 0);
  await assert.rejects(run('document', { ...a, path: a.path.replace('Order', 'Other') }), /变化/);
  service.setProjects([roots[2]]);
  await assert.rejects(run('document', a), /变化/);
  await assert.rejects(run('evidence', { refs: [b] }), /变化/);
  await assert.rejects(run('resolve', { ...only, reply: { snapshot: prep.snapshot, text: '{}' } }), /变化/);
  service.setProjects([]);
  await assert.rejects(run('search', only), /没有关联/);
});

test('Git 忽略规则、敏感行、文件边界及过期引用，项目可在无文档时独立检索', async (t) => {
  const { docs, roots, service, put, run } = setup(t),
    [r] = roots;
  const git = (...args) => execFileSync('git', args, { cwd: r.path, stdio: 'pipe' });
  git('init', '-q');
  put(r, '.gitignore', 'skipped/\n');
  const raw = 'export class DemoAction {\n const password = "HiddenValue";\n check() { return true; }\n}';
  const source = put(r, 'Action.ts', raw);
  git('add', 'Action.ts');
  for (const file of [
    'skipped/A.ts',
    'dist/A.ts',
    'node_modules/A.ts',
    '.test/A.ts',
    'secrets.ts',
    'appsettings.json',
    'packed.min.js',
  ])
    put(r, file, raw);
  const outside = put(roots[1], 'External.ts', raw);
  linkSync(outside, join(r.path, 'Hard.ts'));
  symlinkSync(outside, join(r.path, 'Soft.ts'));
  put(r, 'Huge.ts', raw + 'x'.repeat(1048577));
  put(r, 'Embedded.ts', '-----BEGIN PRIVATE KEY-----\nDemoAction\n-----END PRIVATE KEY-----');
  put(r, 'Binary.ts', raw + '\0data');
  rmSync(docs, { recursive: true, force: true });
  service.setProjects(roots.slice(0, 1));
  const input = { query: 'DemoAction' };
  const data = await run('prepare', input);
  assert.equal(data.result.hits.length, 1);
  const hit = data.result.hits[0];
  assert.equal(hit.title, 'Action.ts');
  assert.doesNotMatch(JSON.stringify(data), /HiddenValue/);
  assert.equal((await run('search', { query: 'StartDemoOrder' })).hits.length, 1);
  const preview = await run('document', hit);
  assert.match(preview.content[1], /隐藏/);
  assert.doesNotMatch((await run('evidence', { refs: [hit] })).input, /HiddenValue/);
  writeFileSync(source, raw + '\n// updated');
  await assert.rejects(run('resolve', { ...input, reply: { snapshot: data.snapshot, text: '{}' } }), /变化/);
  await assert.rejects(run('document', hit), /变化/);
  const next = (await run('search', input)).hits[0];
  assert.notEqual(next.id, hit.id);
  renameSync(r.path, r.path + '-old');
  put(r, 'Action.ts', raw + '\n// updated');
  await assert.rejects(run('evidence', { refs: [next] }), /变化/);
});

test('停止检索和更换项目均会中断正在读取的源码', async (t) => {
  const { service, run, put, roots } = setup(t);
  for (let i = 0; i < 180; i++) put(roots[0], i + '.js', 'function workQueue(){}');
  service.setProjects(roots.slice(0, 1));
  const ctrl = new AbortController();
  const task = run('search', { query: 'workQueue' }, ctrl.signal);
  setImmediate(() => ctrl.abort());
  await assert.rejects(task, /abort/i);
  const stale = run('search', { query: 'workQueue' });
  service.setProjects([]);
  await assert.rejects(stale, /变化/);
});

test('查询项目权限期间即可取消，另一个入口不能取消此请求', async () => {
  const lookup = Promise.withResolvers();
  const worker = connect({ host: { has: () => true, call: () => lookup.promise } });
  const request = (name, view) =>
    worker.request(
      name,
      { requestId: 'cancel-now' },
      {
        panel: { id: 'knowledge', view },
        signal: new AbortController().signal,
      },
    );
  try {
    const task = request('kb.ask', 'page');
    assert.equal((await request('kb.cancel', 'panel')).value.cancelled, false);
    assert.equal((await request('kb.cancel', 'page')).value.cancelled, true);
    assert.equal((await task).error, '已停止');
  } finally {
    lookup.resolve([]);
    worker.close();
  }
});
