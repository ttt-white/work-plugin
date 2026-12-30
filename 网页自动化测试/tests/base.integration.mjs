import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { target, verify } from '../runner/package.mjs';
import { prepare, makeScope, until } from './service.mjs';
import { orders } from '../examples/orders.mjs';

test('仅基础包 · 空 PATH、无 Node、纯 HTTP、独立会话与重启查重', { timeout: 45000 }, async (t) => {
  const bundle = resolve(import.meta.dirname, '../.artifacts/base', target);
  const { active } = JSON.parse(readFileSync(join(bundle, 'current.json'), 'utf8'));
  const path = join(bundle, active);
  assert.equal(verify(path, active).web, false);
  assert.ok(!existsSync(join(path, 'runner/tools')));
  const env = await prepare(t, path);
  const site = await orders();
  t.after(() => site.close());
  const first = await env.start({ PATH: '' });
  const api = (op, data = {}, approved = false) => first.call('testing.' + op, data, { Kind: 'api', Approved: approved });
  const assets = await api('assets.list');
  const value = {
    name: '订单查询',
    url: site.base + '/api/orders?order=01',
    projectID: 'default',
    mode: 'api',
    api: { method: 'GET', params: [], assertions: [], auth: 'none' },
  };
  const input = { case: value, revision: assets.revision };
  assert.ok((await api('assets.save', input)).approval);
  const row = await api('assets.save', input, true);
  const preview = await api('runs.preview', { request: { caseIDs: [row.id], browser: 'api', workers: 1 } });
  const requestId = makeScope();
  const start = { previewId: preview.previewId, requestId };
  assert.ok((await api('runs.start', start)).approval);
  assert.equal(site.log.length, 0);
  const id = await api('runs.start', start, true);
  const run = await until(
    () => api('runs.get', id),
    (v) => !['running', 'pending', 'queued', 'stopping'].includes(v.status),
  );
  assert.deepEqual(run.counts, { passed: 1 });
  assert.equal(site.log.length, 1);
  assert.deepEqual(await api('runs.start', start, true), id);
  await assert.rejects(first.call('testing.runs.get', id));
  await first.close();
  const second = await env.start({ PATH: '' });
  const saved = await second.call('testing.runs.get', { requestId }, { Kind: 'api' });
  assert.equal(saved.runId, id.runId);
  assert.equal(saved.status, 'passed');
  assert.equal(site.log.length, 1);
});
