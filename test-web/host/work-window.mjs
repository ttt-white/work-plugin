import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { preview } from 'vite';
import { webkit, chromium } from 'playwright';
import { desktop } from './desktop.mjs';

// Only the trusted main frame can translate Work calls to the test process.
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity }),
  messages = lines[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await messages.next()).value);
const fixture = await receive();
const site = await preview({
  configFile: false,
  logLevel: 'silent',
  build: { outDir: 'dist' },
  preview: { host: '127.0.0.1', port: 0, open: false },
});
const browser = await (fixture.engine === 'chromium' ? chromium : webkit).launch();
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1530, height: 945 } });
page.setDefaultTimeout(12000);
const errors = [],
  calls = [];
let queue = Promise.resolve();
page.on('pageerror', (e) => errors.push(e.message));
const url = site.resolvedUrls.local[0];
await page.route(/^https?:/, (route) =>
  new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort(),
);
await page.exposeBinding('webTestHost', ({ frame }, data) => {
  if (frame !== page.mainFrame()) throw Error('trusted parent required');
  calls.push(data.method || data.op);
  const next = queue.then(async () => {
    process.stdout.write(JSON.stringify(data) + '\n');
    const reply = await receive();
    if (reply.error) throw Error(reply.error);
    return reply.result;
  });
  queue = next.catch(() => {});
  return next;
});
function setup({ release, html }) {
  const api = window.mygo.callWith;
  const grants = ['testing:web', 'chat:read'].map((capability) => ({ capability, project: '/alpha', identity: 'alpha' }));
  const data = {
    project: '/alpha',
    identity: 'alpha',
    epoch: '1',
    installed: [{ current: release, enabled: true, grants, settings: {} }],
    bundles: [],
    logs: [],
    catalogs: [],
    selected: {},
    checked: 0,
    checking: false,
    autoCheck: false,
  };
  window.mygo.callWith = async (name, args, options) => {
    if (name === 'PluginService.List') return structuredClone(data);
    if (name === 'PluginService.Asset') return html;
    if (name === 'PluginService.Methods') return window.webTestHost({ op: 'methods', instance: args[3] });
    if (name === 'PluginService.FrameCall')
      return window.webTestHost({ op: 'call', instance: args[2], method: args[3], raw: args[4] });
    if (name === 'PluginService.DetachFrame') return window.webTestHost({ op: 'detach', instance: args[0] });
    return name.startsWith('PluginService.') ? '' : api(name, args, options);
  };
}
const capture = (name) =>
  page.screenshot({ path: join(process.env.WEB_SHOTS, 'work-' + fixture.engine + '-' + name + '.png'), animations: 'disabled' });
const frame = page.frameLocator('#plugin-page iframe');
const button = (name) => frame.getByRole('button', { name, exact: true });
const review = page.locator('[data-plugin-review="web"]');
async function reviewRun(total) {
  if (await frame.locator('html').evaluate(() => window.work.host.reviewsTestRuns)) {
    await review.getByText(total + ' 项', { exact: false }).first().waitFor();
    assert.equal(await button('提交 Work 审阅').count(), 0);
  } else {
    await frame.getByText('共 ' + total + ' 次执行', { exact: true }).waitFor();
    await button('提交 Work 审阅').click();
  }
}
async function approve(title, yes, shot = 'review') {
  await review.getByText(title, { exact: true }).first().waitFor();
  if (title === '确认执行测试' && yes) await capture(shot);
  await review.getByRole('button', { name: yes ? /^确认/ : /^取消$/ }).click();
  await review.waitFor({ state: 'hidden' });
}
try {
  await page.addInitScript({
    content:
      'if(window===window.top){(' +
      desktop.toString() +
      ')(' +
      JSON.stringify({ theme: fixture.engine === 'webkit' ? 'dark' : 'light', agent: 'codex', leftSidebarView: 'workspaces' }) +
      ');(' +
      setup.toString() +
      ')(' +
      JSON.stringify(fixture) +
      ');}',
  });
  await page.goto(url);
  await page.locator('[data-app-rail-item="panel:local.test-web/web"]').click();
  await page.locator('[data-app-rail-item="panel:local.test-web/web"] svg[data-brand="test-web"]').waitFor();
  await frame
    .locator('header.brand img, .brand img')
    .first()
    .evaluate((img) => img.decode());
  await button('订单示例').click();
  await frame.getByLabel('目标网址', { exact: true }).fill(fixture.url);
  await button('保存用例').click();
  await approve('保存测试用例', true);
  await frame.getByText('已保存', { exact: true }).first().waitFor();
  await capture('editor');
  for (const allow of [false, true]) {
    await button('预览运行').click();
    await reviewRun(2);
    await approve('确认执行测试', allow);
    if (!allow) await frame.getByText(/已取消本次审阅|网页测试审阅已取消/).waitFor();
  }
  await frame.getByText('通过 2', { exact: true }).first().waitFor({ timeout: 40000 });
  await button('历史').click();
  await frame.locator('.history-grid').waitFor();
  await capture('result');
  assert.equal(calls.filter((m) => m === 'work.reviewWebTest').length, 3);
  const sample = JSON.parse(readFileSync(join(process.env.WEB_EXAMPLES, 'orders.json'), 'utf8'));
  sample.cases[0].url = fixture.url;
  await button('用例').click();
  await frame.getByRole('complementary', { name: '用例树' }).getByRole('button', { name: '导入', exact: true }).click();
  await frame
    .locator('input[aria-label="导入文件"]')
    .setInputFiles({ name: 'orders.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) });
  await button('检查用例集').click();
  await button('确认导入 1 个副本').click();
  await approve('导入独立副本', true);
  await button('运行套件 订单多端回归').click();
  await reviewRun(8);
  await approve('确认执行测试', true, 'matrix-review');
  await button('仅复测此行').waitFor({ timeout: 60000 });
  await button('历史').click();
  for (const text of ['通过 7', '失败 1'])
    await frame.locator('.history-rows').getByText(text, { exact: true }).first().waitFor();
  const screenshot = frame.getByRole('img', { name: '对照截图' });
  await button('对照').click();
  await screenshot.evaluate((img) => img.decode());
  assert.deepEqual(await screenshot.evaluate((img) => [img.naturalWidth, img.naturalHeight]), [390, 844]);
  await capture('failed');
  assert.equal(await page.evaluate(() => window.webTestHost({ op: 'fix' })), true);
  await button('仅复测此行').click();
  await reviewRun(1);
  await approve('确认执行测试', true, 'retry-review');
  await frame.getByText('通过 1', { exact: true }).first().waitFor({ timeout: 30000 });
  await button('历史').click();
  await button('原批次').waitFor();
  await button('对照').click();
  await screenshot.evaluate((img) => img.decode());
  await capture('retry');
  await button('原批次').click();
  await frame.locator('.history-rows').getByText('失败 1', { exact: true }).first().waitFor();
  assert.equal(calls.filter((m) => m === 'work.reviewWebTest').length, 6);
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(error.message, errors, calls.slice(-20));
  console.error(
    (
      await frame
        .locator('body')
        .innerText({ timeout: 1200 })
        .catch(() => '')
    ).slice(0, 1200),
  );
  await capture('error');
  throw error;
} finally {
  await browser.close();
  await site.close();
  lines.close();
  process.stdin.pause();
}
