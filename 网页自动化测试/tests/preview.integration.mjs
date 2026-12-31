import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';

test('Vite 开发预览 · 无宿主时的整页、深色编辑与窄侧栏', { timeout: 60000 }, async (t) => {
  const server = await createServer({
    configFile: join(import.meta.dirname, 'preview/vite.config.mjs'),
    server: { port: 0, strictPort: false },
    logLevel: 'error',
  });
  await server.listen();
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const url = server.resolvedUrls.local[0];
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort(),
  );
  for (const [params, width] of [
    ['?dark=0', 1330],
    ['?dark=1', 360],
    ['?panel&dark=1', 350],
  ]) {
    await page.setViewportSize({ width, height: 815 });
    await page.goto(url + params);
    await page
      .getByRole('heading', { name: params.includes('panel') ? '网页测试' : '用例库', exact: true, includeHidden: true })
      .first()
      .waitFor({ state: 'attached' });
    if (params.includes('panel')) await page.getByText('暂未连接测试服务', { exact: true }).waitFor();
    else {
      await page.getByRole('button', { name: '订单示例', exact: true }).click();
      assert.equal(await page.getByLabel('用例名称', { exact: true }).inputValue(), '订单查询');
      await page.getByRole('button', { name: '保存用例' }).click();
      await page.getByText('已保存', { exact: true }).first().waitFor();
    }
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), params.includes('dark=1'));
    assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  }
});
