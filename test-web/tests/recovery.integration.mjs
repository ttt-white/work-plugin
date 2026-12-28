import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createClient, prepare, until, makeScope } from './service.mjs';
import { orders } from '../examples/orders.mjs';
import { blank, orderExample, token } from '../ui/model.ts';

// Use the native HTTP worker for a deterministic mid-request crash. There are no
// child browsers to orphan, and all service state is inside a disposable root.
test('进程意外中断后保留已完成行、原请求和网页证据，无自动重发', { timeout: 120000 }, async (t) => {
  const env = await prepare(t);
  const site = await orders();
  site.fix();
  t.after(() => site.close());
  const first = await env.start();
  const web = createClient(first.call);
  await web.client.open();
  const saved = await web.save('save', { case: { ...orderExample(), url: site.url, data: '[{"order":"01"}]' } });
  const original = await web.run({ caseIDs: [saved.id], workers: 1, browser: 'headless' });
  assert.deepEqual(original.counts, { passed: 1 });
  const log = [];
  const server = createServer((req, res) => {
    log.push(req.url);
    if (req.url === '/one') res.end('ok');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const frame = { Kind: 'api', Frame: token() };
  const api = createClient(first.call, frame);
  const a = await api.client.open();
  assert.equal(a.cases.length, 0);
  const caseIDs = [];
  for (const name of ['one', 'two', 'three']) {
    const row = await api.save('save', {
      case: {
        name,
        url: 'http://127.0.0.1:' + server.address().port + '/' + name,
        mode: 'api',
        api: { method: 'GET', auth: 'none', params: [], assertions: [], timeoutMs: 30000 },
      },
    });
    caseIDs.push(row.id);
  }
  const pv = await api.send('testing.runs.preview', { request: { caseIDs, browser: 'api', workers: 1 } });
  const requestId = token(),
    id = await api.client.start(pv.previewId, requestId);
  await until(
    () => api.client.call('runs.get', { runId: id }),
    (r) => log.length === 2 && r.counts.passed === 1 && r.counts.running === 1,
  );
  await first.close(true);
  const second = await env.start();
  const again = createClient(second.call, frame);
  await again.client.open();
  const recovered = await again.client.call('runs.get', { requestId });
  assert.equal(recovered.runId, id);
  assert.equal(recovered.status, 'interrupted');
  assert.deepEqual(
    recovered.rows.map((r) => r.status),
    ['passed', 'interrupted', 'interrupted'],
  );
  assert.deepEqual(log, ['/one', '/two']);
  assert.equal(await again.client.start(pv.previewId, requestId), id);
  assert.deepEqual(log, ['/one', '/two']);
  const restored = createClient(second.call);
  const assets = await restored.client.open();
  assert.equal(assets.cases[0].id, saved.id);
  const history = await restored.client.call('reports.list', { cursor: 0, size: 10 });
  assert.equal(history.total, 1);
  assert.equal(history.used, 0);
  const image = await restored.client.call('replay.image', {
    runId: original.runId,
    rowId: original.rows[0].rowId,
    kind: 'screenshot',
  });
  assert.match(image, /^data:image\/png;base64,/);
  assert.equal(site.log.length, 1);
  t.diagnostic('工作进程重启后，网页截图可读，HTTP 三行分别为通过、中断、中断，原请求未重复执行');
});

test('真实录屏按行提供受限附件及字节范围，未录屏时保留其他证据', { timeout: 120000 }, async (t) => {
  const env = await prepare(t);
  const site = await orders();
  site.fix();
  t.after(() => site.close());
  const { call } = await env.start();
  const { client, save, run } = createClient(call);
  const a = await client.open();
  const item = await save('save', {
    case: {
      ...blank(),
      url: site.url,
      name: '录屏检查',
      script: "await expect(page.getByLabel('订单号')).toBeVisible()\nawait page.waitForTimeout(480)",
    },
  });
  const launch = { caseIDs: [item.id], workers: 1, browser: 'headless' };
  await save('settings', { settings: { video: 'all', monthlyTokens: 0, workers: a.limit } });
  const recorded = await run(launch);
  const row = recorded.rows[0];
  assert.equal(recorded.status, 'passed');
  assert.ok(row.hasVideo);
  const ref = { runId: recorded.runId, rowId: row.rowId };
  const evidence = await client.call('replay.list', ref);
  assert.ok(evidence.videoStarted > 0);
  assert.ok(evidence.screenshot);
  const media = await client.call('replay.openVideo', { ...ref, seq: 1, offsetMs: 0 });
  assert.equal(new URL(media).hostname, '127.0.0.1');
  const res = await fetch(media, { headers: { range: 'bytes=0-31' } });
  assert.equal(res.status, 206);
  assert.match(res.headers.get('content-type'), /^video\/(webm|mp4)/);
  assert.equal((await res.arrayBuffer()).byteLength, 32);
  assert.match(res.headers.get('cache-control'), /no-store/);
  await assert.rejects(call('testing.replay.openVideo', ref, { Scope: makeScope() }));
  await save('settings', { settings: { video: 'failed', monthlyTokens: 0, workers: a.limit } });
  const clean = await run(launch);
  assert.equal(clean.rows[0].hasVideo, false);
  const cleanRef = { ...ref, runId: clean.runId };
  assert.ok((await client.call('replay.list', cleanRef)).screenshot);
  await assert.rejects(client.call('replay.openVideo', cleanRef));
  t.diagnostic(res.headers.get('content-type') + ' · 支持本机分段播放，失败保留策略不保存通过行录像');
});
