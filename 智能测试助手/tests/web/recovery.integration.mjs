import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createClient, prepare, until, makeScope } from './service.mjs';
import { orders } from '../../examples/orders.mjs';
import { blank, orderExample, token } from '../../ui/web/model.ts';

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

test('截图策略与录屏三种策略独立生效，录屏通过有界 PNG 分页读取', { timeout: 300000 }, async (t) => {
  const env = await prepare(t), site = await orders();
  site.fix();
  t.after(() => site.close());
  const { call } = await env.start();
  const { client, save, run } = createClient(call);
  const a = await client.open();
  const pass = await save('save', { case: {
    ...blank(), url: site.url, name: '通过节点',
    script: "await expect(page.getByLabel('订单号')).toBeVisible()\nawait page.waitForTimeout(180)",
  } });
  const fail = await save('save', { case: {
    ...blank(), url: site.url, name: '错误节点',
    script: "await expect(page.getByLabel('订单号')).toBeVisible()\nthrow Error('预期失败节点')",
  } });
  for (const screenshotPolicy of ['all', 'failure']) {
    for (const video of ['off', 'all', 'failed']) {
      await t.test(screenshotPolicy + ' × ' + video, async () => {
        await save('settings', { settings: { video, screenshotPolicy, monthlyTokens: 0, workers: a.limit } });
        const batch = await run({ caseIDs: [pass.id, fail.id], workers: 2, browser: 'headless' });
        assert.deepEqual(batch.counts, { passed: 1, failed: 1 });
        for (const row of batch.rows) {
          const ref = { runId: batch.runId, rowId: row.rowId };
          const failed = row.status === 'failed';
          const evidence = await client.call('replay.list', ref);
          assert.ok(evidence.items.length, '应保留执行步骤');
          assert.equal(evidence.screenshot, screenshotPolicy === 'all' || failed);
          if (evidence.screenshot) {
            assert.match(await client.call('replay.image', { ...ref, kind: 'screenshot' }), /^data:image\/png;base64,/);
          } else {
            await assert.rejects(client.call('replay.image', { ...ref, kind: 'screenshot' }));
            assert.ok(evidence.items.every((item) => !item.image), '通过节点不可残留图片引用');
          }
          const recorded = video === 'all' || video === 'failed' && failed;
          assert.equal(row.hasVideo, recorded, '截图策略不可改变录屏策略');
          if (!recorded) {
            await assert.rejects(call('testing.video.read', { ...ref, requestId: makeScope() }));
            continue;
          }
          assert.ok(evidence.videoStarted > 0);
          let part = await call('testing.video.read', { ...ref, offsetMs: 0, requestId: makeScope() });
          const playbackToken = part.token;
          try {
            assert.ok(part.total > 0);
            await assert.rejects(call('testing.video.read', { ...ref, token: playbackToken, requestId: makeScope() }, { Scope: makeScope() }));
            await assert.rejects(call('testing.video.read', { ...ref, token: playbackToken, requestId: makeScope() }, { Frame: makeScope() }));
            const chunks = [];
            let complete = false;
            for (let page = 0; page < 45 && !complete; page++) {
              for (const image of part.parts) {
                chunks.push(Buffer.from(image.data, 'base64'));
                if (image.complete) { complete = true; break; }
              }
              if (part.done || complete) break;
              part = await call('testing.video.read', { ...ref, token: playbackToken, requestId: makeScope() });
            }
            assert.ok(complete, '应能解码真实录屏的完整一帧');
            assert.deepEqual(Buffer.concat(chunks).subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
          } finally {
            await call('testing.video.close', { token: playbackToken });
          }
        }
      });
    }
  }
  await t.test('视觉比较失败仍保留截图', async () => {
    await save('settings', { settings: { video: 'off', screenshotPolicy: 'failure', monthlyTokens: 0, workers: a.limit } });
    const suite = await save('suite', { suite: {
      id: '', name: '截图策略下的视觉比较', workers: 1, browser: 'headless', profiles: [], caseIDs: [pass.id], environmentID: '',
      checks: { visual: { tolerance: 0, pixels: 0, percent: 0, masks: [] } },
    } });
    const first = await run({ suiteID: suite.id });
    const row = first.rows[0];
    assert.equal(row.visual?.state, 'pending');
    await client.call('visual.approve', { runId: first.runId, rowId: row.rowId, key: row.visual.currentHash });
    await save('save', { case: { ...pass, script: pass.script + "\nawait page.locator('h1').evaluate(el => el.textContent = '变化后的标题')" } });
    const changed = await run({ suiteID: suite.id });
    assert.equal(changed.rows[0].status, 'failed');
    const ref = { runId: changed.runId, rowId: changed.rows[0].rowId };
    assert.ok((await client.call('replay.list', ref)).screenshot);
    assert.match(await client.call('replay.image', { ...ref, kind: 'screenshot' }), /^data:image\/png;base64,/);
  });
});
