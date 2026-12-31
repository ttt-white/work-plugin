import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createClient, prepare, until } from './service.mjs';
import { fixture } from './fixture.mjs';
import { orders } from '../../examples/orders.mjs';
import { readBundle } from '../../ui/web/transfer.ts';

// Only the fixture handles reviews, and it can run only the bundled local example.
// The iframe receives real sidecar responses and has no network permissions.
test('安装包 iframe → 真实私有管道 → Chromium 八行订单、单行复测与历史', { timeout: 180000 }, async (t) => {
  const env = await prepare(t);
  const site = await orders();
  t.after(() => site.close());
  const service = await env.start();
  const { client, send, reviews } = createClient(service.call);
  const data = readBundle(readFileSync(new URL('../../examples/orders.json', import.meta.url), 'utf8'));
  data.cases[0].url = site.url;
  const methods = Object.fromEntries(
    [
      'assets.list',
      'assets.import',
      'runs.preview',
      'runs.start',
      'runs.get',
      'reports.list',
      'reports.quality',
      'reports.diagnose',
      'replay.list',
      'replay.image',
    ].map((op) => ['testing.' + op, (p) => send('testing.' + op, p)]),
  );
  const browser = await chromium.launch();
  const v = await fixture(browser, { methods, width: 1440, height: 960 });
  try {
    const { f, click, button, check, shot, calls } = v;
    await f.getByRole('heading', { name: '用例库', exact: true }).waitFor();
    await f.getByRole('complementary', { name: '用例树' }).getByRole('button', { name: '导入', exact: true }).click();
    await f
      .locator('input[aria-label="导入文件"]')
      .setInputFiles({ name: 'orders.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
    await click('检查用例集');
    await click('确认导入 1 个副本');
    await button('运行套件 订单多端回归').waitFor();
    await f.getByRole('button', { name: '订单查询', exact: true }).click();
    await check();
    await shot('live-editor');
    await click('运行套件 订单多端回归');
    await f.getByText('共 8 次执行').waitFor();
    assert.equal(await f.getByRole('dialog').getByRole('listitem').count(), 8);
    await check();
    await shot('live-preview');
    await click('确认执行');
    await button('仅复测此行').waitFor({ timeout: 75000 });
    const history = () => client.call('reports.list', { cursor: 0, size: 20 });
    const first = (await history()).items[0];
    assert.deepEqual(first.counts, { passed: 7, failed: 1 });
    await click('历史');
    await click('对照');
    const img = f.getByRole('img', { name: '对照截图' });
    await img.waitFor();
    await img.evaluate((el) => el.decode());
    assert.equal(await img.evaluate((el) => el.naturalWidth), 390);
    await check();
    await shot('live-failed');
    const evidence = calls.findLast(({ method }) => method === 'testing.replay.image').payload;
    assert.equal(evidence.runId, first.runId);
    assert.equal(evidence.kind, 'screenshot');
    assert.equal(site.log.length, 8);
    site.fix();
    await click('仅复测此行');
    await f.getByText('共 1 次执行').waitFor();
    await check();
    assert.deepEqual(calls.findLast((x) => x.method === 'testing.runs.preview').payload.request, {
      retryID: first.runId,
      caseIDs: [evidence.rowId],
    });
    await click('确认执行');
    const recovered = await until(history, (h) => h.total === 2 && h.items[0].status === 'passed', 50000);
    assert.equal(recovered.items[0].parentId, first.runId);
    assert.equal(recovered.items[0].total, 1);
    assert.equal(recovered.items[1].counts.failed, 1);
    assert.equal(site.log.length, 9);
    assert.deepEqual(site.log.at(-1), { order: '02', width: '390', height: '844', theme: 'dark' });
    await f.getByText('通过 1', { exact: true }).first().waitFor({ timeout: 16000 });
    await click('历史');
    await click('对照');
    await img.waitFor();
    await img.evaluate((el) => el.decode());
    await check();
    await shot('live-retry');
    await click('质量');
    await f.getByText('首次失败', { exact: true }).waitFor();
    await check();
    await shot('live-quality');
    assert.equal(calls.filter((c) => c.method === 'testing.runs.start').length, 2);
    assert.equal(reviews.length, 3);
    t.diagnostic('导入副本、确认 8 行、真实失败截图、原行复测、保留两批记录、质量统计通过');
  } catch (e) {
    t.diagnostic((await v.f.locator('body').innerText()).slice(0, 1300));
    await v.shot('live-issue');
    throw e;
  } finally {
    try {
      await v.close();
    } finally {
      await browser.close();
    }
  }
});
