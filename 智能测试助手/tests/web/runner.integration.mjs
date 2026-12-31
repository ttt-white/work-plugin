import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createClient, prepare, makeScope, until } from './service.mjs';
import { orders } from '../../examples/orders.mjs';
import { matrixPreset, orderExample, blank, token } from '../../ui/web/model.ts';
import { normalizeDraft, retryRequest, canonicalData } from '../../ui/web/planning.ts';

const checks = join(import.meta.dirname, '../../.artifacts/checks');
mkdirSync(checks, { recursive: true });
const short = (r) => ({ status: r.status, error: r.error, counts: r.counts, firstFailed: r.firstFailed });
test('私有管道 · 订单查询回归、审批、复测和隔离', { timeout: 300000 }, async (t) => {
  const env = await prepare(t),
    site = await orders();
  t.after(() => site.close());
  const service = await env.start(),
    { call } = service;
  assert.equal(service.hello.limit, 2);
  const { client, reviews, save, run, completed } = createClient(call);
  const a = await client.open();
  assert.deepEqual(a.cases, []);
  const runtime = await client.call('runtime.status', {});
  t.diagnostic(JSON.stringify(runtime));
  assert.ok(runtime.tools);
  assert.ok(runtime.browsers['chromium-headless-shell']);
  const c = normalizeDraft({ ...orderExample(a.projects[0]?.id), url: site.url, data: 'order\n01\n02' }, a);
  const order = await save('save', { case: c });
  assert.ok(order.id);
  assert.equal(reviews.length, 1);
  await assert.rejects(client.write('assets.save', { case: c }, a.revision), /更改|版本/);
  assert.deepEqual((await call('testing.assets.list', {}, { Scope: makeScope() })).cases ?? [], []);
  const suite = await save('suite', {
    suite: {
      id: '',
      name: '订单多端回归',
      workers: 2,
      browser: 'headless',
      profiles: matrixPreset(),
      caseIDs: [order.id],
      environmentID: '',
      checks: { evidence: true },
    },
  });
  const savedRevision = (await client.open()).revision;
  const pv = await client.preview({ suiteID: suite.id });
  assert.equal(pv.total, 8);
  assert.equal(pv.plan.cases.length, 8);
  assert.ok(pv.plan.cases.every((x) => x.mode === 'script' && !x.usesAI));
  const rid = token(),
    req = { previewId: pv.previewId, requestId: rid };
  await assert.rejects(call('testing.runs.start', req, { Frame: makeScope() }), /失效/);
  const approval = await call('testing.runs.start', req);
  assert.match(approval.approval.detail, /page\.getByLabel/);
  assert.equal((await client.call('reports.list', { cursor: 0, size: 40 })).total, 0);
  const id = await client.start(pv.previewId, rid);
  assert.equal(await client.start(pv.previewId, rid), id);
  assert.equal((await client.call('runs.get', { requestId: rid })).runId, id);
  const batch = await completed(id);
  t.diagnostic(JSON.stringify(short(batch)));
  if (batch.counts.passed !== 7)
    t.diagnostic(JSON.stringify(await client.call('replay.list', { runId: id, rowId: batch.rows[0].rowId })).slice(0, 1300));
  assert.deepEqual(batch.counts, { passed: 7, failed: 1 });
  assert.equal(batch.total, 8);
  assert.equal(batch.tokens, 0);
  assert.equal(new Set(batch.rows.map((r) => r.rowId)).size, 8);
  const failed = batch.rows[batch.firstFailed];
  assert.deepEqual(failed.profile, matrixPreset()[3]);
  assert.equal(failed.baseId, order.id);
  assert.equal(site.log.length, 8);
  assert.equal(new Set(site.log.map((row) => JSON.stringify(row))).size, 8);
  for (const row of batch.rows) {
    const ref = { runId: id, rowId: row.rowId };
    const replay = await client.call('replay.list', ref);
    assert.ok(replay.items.length);
    assert.ok(replay.items.every((s) => s.source === 'playwright'));
    assert.ok(replay.screenshot);
    const png = await client.call('replay.image', { ...ref, kind: 'screenshot' });
    assert.match(png, /^data:image\/png;base64,/);
    if (row.status === 'failed') {
      assert.match(replay.error, /02/);
      writeFileSync(join(checks, 'order-02-failed.png'), Buffer.from(png.split(',')[1], 'base64'));
    }
  }
  await assert.rejects(client.call('replay.list', { runId: id, rowId: 'missing' }), /执行行/);
  assert.equal((await client.open()).revision, savedRevision, '新增运行历史不应占用资产版本');
  await client.write('assets.suite', { suite: { ...suite, profiles: [matrixPreset()[0]] } }, savedRevision);
  await assert.rejects(client.write('assets.suite', { suite }, savedRevision), /版本|更改/);
  site.fix();
  const retry = retryRequest(id, failed);
  const checked = await client.preview(retry);
  assert.equal(checked.total, 1);
  assert.deepEqual(checked.plan.cases[0].profile, failed.profile);
  const child = await completed(await client.start(checked.previewId));
  assert.deepEqual(child.counts, { passed: 1 });
  assert.equal(child.parentId, id);
  assert.equal(child.rows[0].rowId, failed.rowId);
  assert.equal(site.log.length, 9);
  assert.deepEqual(site.log.at(-1), { order: '02', theme: 'dark', width: '390', height: '844' });
  assert.equal((await client.call('runs.get', { runId: id })).counts.failed, 1);
  const fixed = await client.call('replay.image', { runId: child.runId, rowId: failed.rowId, kind: 'screenshot' });
  writeFileSync(join(checks, 'order-02-fixed.png'), Buffer.from(fixed.split(',')[1], 'base64'));
  const quality = await client.call('reports.quality', { quality: { days: 30, kind: 'web', offset: 0 } });
  assert.equal(quality.summary.firstFailed, 1);
  assert.equal(quality.summary.recovered, 1);
  const diag = await client.call('reports.diagnose', { runId: id });
  assert.ok(diag.some((item) => item.caseId === failed.rowId));
  t.diagnostic('8 行独立证据 · 7 通过 1 失败，修改套件后按原手机深色订单 02 复测通过');
});
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import { selectedBundle } from '../../ui/web/transfer.ts';


test('独立运行程序 · 录制器和浏览器能力', { timeout: 360000 }, async (t) => {
  const env = await prepare(t),
    site = await orders();
  site.fix();
  t.after(() => site.close());
  const { call } = await env.start();
  const { client, save, reviews, run, completed } = createClient(call);
  const a = await client.open();
  const simple = {
    ...blank(a.projects[0]?.id),
    url: site.url,
    script: "await expect(page.getByLabel('订单号')).toBeVisible()",
    name: '本地表单',
  };
  const form = await save('save', { case: simple });
  const launch = (c, workers = 1) => ({ caseIDs: [c.id], browser: 'headless', workers });
  const suiteFor = (c, patch) =>
    save('suite', {
      suite: {
        id: '',
        name: c.name + ' 套件',
        workers: 1,
        browser: 'headless',
        profiles: [],
        caseIDs: [c.id],
        environmentID: '',
        ...patch,
      },
    });
  const evidence = async (r) => client.call('replay.list', { runId: r.runId, rowId: r.rows[0].rowId });
  await t.test('真实录制器生成空值草稿，补充测试数据和断言后以 Firefox、WebKit 执行', async (t) => {
    const { recordActions } = await import(pathToFileURL(resolve(import.meta.dirname, '../../runner/assets/e2e/manual-recorder.mjs')).href);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    const recorded = await recordActions(page, site.base);
    await page.goto(site.url);
    await page.getByLabel('订单号').fill('order-private-value');
    await page.getByRole('button', { name: '查询' }).click();
    await page.getByText('订单 order-private-value 已完成').waitFor();
    await page.getByRole('status').click({ modifiers: ['Alt', 'Shift'] });
    const draft = await until(
      () => recorded(),
      (body) => body.includes('toHaveText'),
      2500,
    );
    assert.doesNotMatch(draft, /order-private-value/);
    assert.match(draft, /fill\(''\)/);
    assert.match(draft, /click\(\)/);
    const script = draft.replace("fill('')", "fill('01')").replace("toHaveText('')", "toHaveText('订单 01 已完成')");
    const row = await save('save', { case: { ...simple, name: '录制订单', script } });
    const s = await suiteFor(row, {
      workers: 2,
      profiles: ['firefox', 'webkit'].map((engine) => ({ ...matrixPreset()[0], engine })),
    });
    const result = await run({ suiteID: s.id });
    if (result.status !== 'passed') t.diagnostic(JSON.stringify([short(result), await evidence(result)]).slice(0, 1200));
    assert.deepEqual(result.counts, { passed: 2 });
    assert.deepEqual(
      result.rows.map((r) => r.profile.engine),
      ['firefox', 'webkit'],
    );
    assert.equal(result.tokens, 0);
  });
  await t.test('YAML 本地操作可运行，AI 缺少模型时不启动', async (t) => {
    const data = {
      ...simple,
      script: '',
      mode: 'yaml',
      name: 'YAML 本地校验',
      yaml: `tasks:
  - name: 本地验证
    flow:
      - javascript: |
          if (document.title !== '本地订单查询') throw Error('页面不匹配')
      - recordToReport: 已完成`,
    };
    const yaml = await save('save', { case: data });
    const result = await run(launch(yaml));
    if (result.status !== 'passed') t.diagnostic(JSON.stringify([short(result), await evidence(result)]).slice(0, 1300));
    assert.deepEqual(result.counts, { passed: 1 });
    assert.equal(result.tokens, 0);
    const detail = await evidence(result);
    assert.ok(detail.items.length);
    assert.equal(detail.screenshot, true);
    const ai = await save('save', {
      case: { ...simple, name: '操作订单', mode: 'ai', script: '', steps: '检查订单号输入框', expected: '输入框可见' },
    });
    const p = await client.preview(launch(ai));
    assert.ok(p.plan.modelIssue);
    assert.ok(p.plan.cases[0].usesAI);
    await assert.rejects(client.start(p.previewId), /模型/);
  });
  await t.test('引用审核、环境替换及导入副本', async () => {
    const ds = await save('dataset', { dataset: { name: '两笔订单', data: canonicalData('order\n01\n02') } });
    const shared = await save('shared', { shared: { kind: 'script', name: '页面检查', body: simple.script } });
    const env = await save('environment', {
      environment: { name: '订单站点', mappings: [{ from: 'https://test.invalid', to: site.base }] },
    });
    const copy = await save('save', {
      case: {
        ...simple,
        name: '带引用的操作',
        url: 'https://test.invalid/orders?q=1#item',
        datasetID: ds.id,
        data: ds.data,
        script: '// {{step:' + shared.id + '}}',
      },
    });
    const suite = await suiteFor(copy, { environmentID: env.id });
    const d = await save('dataset', { dataset: { ...ds, data: canonicalData('order\n03') } });
    assert.ok(reviews.at(-1).detail.includes(copy.name));
    await save('shared', { shared: { ...shared, body: simple.script + '\n// reviewed' } });
    assert.match(reviews.at(-1).detail, /1 个套件/);
    const state = await client.open();
    const latest = state.cases.find((c) => c.id === copy.id);
    assert.equal(latest.data, d.data);
    const plan = await client.preview({ suiteID: suite.id });
    assert.equal(plan.total, 1);
    assert.equal(plan.plan.cases[0].url, site.base + '/orders?q=1#item');
    const source = selectedBundle(state, [latest]);
    await save('import', { ids: [latest.id], text: JSON.stringify(source) });
    const next = await client.open();
    const other = next.cases.find((c) => !state.cases.some((v) => v.id === c.id));
    assert.ok(other);
    assert.notEqual(other.datasetID, latest.datasetID);
    assert.notEqual(other.script, latest.script);
    assert.ok(next.suites.find((x) => x.caseIDs.includes(other.id)));
    await assert.rejects(client.start(plan.previewId), /失效/);
  });
  await t.test('视觉基线审核、变化和失效遮罩', async (t) => {
    const settings = { visual: { tolerance: 0, pixels: 0, percent: 0, masks: ['input'] } };
    const v = await suiteFor(form, { checks: settings, profiles: [matrixPreset()[0]] });
    const request = { suiteID: v.id };
    const first = await run(request);
    const r = first.rows[0];
    assert.equal(r.visual?.state, 'pending');
    const ref = { runId: first.runId, rowId: r.rowId };
    await assert.rejects(client.call('visual.approve', { ...ref, key: 'old' }));
    await client.call('visual.approve', { ...ref, key: r.visual.currentHash });
    const old = await client.call('runs.get', { runId: first.runId });
    assert.equal(old.rows[0].visual.state, 'pending');
    const same = await run(request);
    assert.equal(same.rows[0].visual?.state, 'passed');
    await save('save', {
      case: { ...form, script: simple.script + "\nawait page.locator('h1').evaluate(el=>el.textContent='订单详情')" },
    });
    const diff = await run(request);
    assert.equal(diff.rows[0].visual?.state, 'changed');
    assert.equal(diff.status, 'failed');
    for (const kind of ['base', 'diff'])
      assert.match(await client.call('visual.image', { runId: diff.runId, rowId: r.rowId, kind }), /^data:image\/png;base64,/);
    await save('suite', { suite: { ...v, checks: { visual: { ...settings.visual, masks: ['#missing-mask'] } } } });
    const masked = await run(request);
    assert.equal(masked.status, 'failed');
    assert.equal((await evidence(masked)).screenshot, false);
  });
  await t.test('模拟规则拦截至本地，真请求数保持不变', async () => {
    const c = await save('save', {
      case: { ...orderExample(), url: site.url, name: '模拟订单', data: canonicalData('order\n07') },
    });
    const s = await suiteFor(c, {
      checks: {
        evidence: true,
        mocks: [{ method: 'GET', path: '/api/orders', status: 200, body: JSON.stringify({ status: '已完成' }), delay: 0 }],
      },
    });
    const before = site.log.length;
    const r = await run({ suiteID: s.id });
    assert.equal(r.status, 'passed');
    assert.equal(site.log.length, before);
    const detail = await evidence(r);
    assert.equal(detail.evidence.mockHits, 1);
    assert.ok(!detail.capture?.count);
  });
  await t.test('共享名额已满时停止本批排队，其他项目和任务正常收尾', async () => {
    const Scope = makeScope(),
      Kind = 'desktop',
      id1 = token(),
      id2 = token();
    const lease = (method, id) => call('internal.' + method, { id }, { Kind, Scope });
    assert.ok(await lease('acquire', id1));
    assert.ok(await lease('acquire', id2));
    assert.equal(await lease('acquire', token()), false);
    try {
      const id = await client.start((await client.preview(launch(form))).previewId);
      const other = createClient(call, { Scope: makeScope() });
      await other.client.open();
      const item = await other.save('save', { case: { ...simple, projectID: '' } });
      const second = await other.client.start((await other.client.preview(launch(item))).previewId);
      assert.equal((await client.call('reports.list', { cursor: 0, size: 40 })).used, 2);
      await client.call('runs.stop', { runId: id });
      const stopped = await completed(id);
      assert.equal(stopped.status, 'canceled');
      assert.equal(stopped.counts.canceled, 1);
      await lease('release', id1);
      const finished = await other.completed(second);
      assert.equal(finished.status, 'passed');
    } finally {
      await lease('release', id1);
      await lease('release', id2);
    }
    assert.equal((await client.call('reports.list', { cursor: 0, size: 40 })).used, 0);
  });
});
