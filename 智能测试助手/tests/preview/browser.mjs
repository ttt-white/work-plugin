import { once } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, webkit } from 'playwright';
import { previewServer } from './server.mjs';
for (const engine of [chromium, webkit]) {
  test(engine.name() + ' · 断网直接打开单文件演示，可回放、编辑和查看完整导出，刷新即清空', async (t) => {
    const browser = await engine.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(6500);
    const errors = [],
      requests = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (/^https?:/i.test(request.url())) requests.push(request.url());
    });
    await page.goto(new URL('../../.artifacts/preview.html', import.meta.url).href);
    await page.getByText(/使用模拟数据/).waitFor();
    const plugin = page.frameLocator('iframe');
    const click = (name) => plugin.getByRole('button', { name, exact: true }).click();
    await plugin.getByRole('region', { name: '步骤回放' }).getByRole('img').first().waitFor();
    await click('下一步');
    await plugin.getByText('2 / 4').waitFor();
    await click('填入示例');
    await click('核对试跑');
    await click('确认试跑');
    await plugin.getByText('AI 试跑通过，V1 待复跑', { exact: true }).waitFor();
    await plugin.getByRole('tab', { name: /脚本草稿/ }).click();
    await plugin.locator('#caseName').fill('离线示例');
    await click('导出');
    await plugin.getByText('离线示例.spec.ts').waitFor();
    assert.match(await plugin.locator('#exportContent').inputValue(), /await page\.goto.*127\.0\.0\.1/);
    await page.reload();
    assert.equal(await plugin.locator('#prompt').inputValue(), '');
    await click('运行历史');
    await plugin.getByText('还没有运行记录').waitFor();
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  });
  test(engine.name() + ' · 本地待办与独立演示均仅使用本机数据', async (t) => {
    const server = previewServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const browser = await engine.launch();
    t.after(async () => {
      await browser.close();
      server.close();
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    const issues = [];
    page.on('pageerror', (e) => issues.push(e.message));
    const urls = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      urls.push(url);
      return url.startsWith(origin + '/') ? route.continue() : route.abort();
    });
    await page.goto(origin + '/');
    await page.getByRole('textbox').fill('准备周报');
    await page.getByRole('textbox').press('Enter');
    await page.getByRole('listitem').filter({ hasText: '准备周报' }).waitFor();
    await page.goto(origin + '/plugin');
    await page.getByText(/使用模拟数据/).waitFor();
    const plugin = page.frameLocator('iframe');
    const click = (name) => plugin.getByRole('button', { name, exact: true }).click();
    await click('填入示例');
    await click('核对试跑');
    await click('确认试跑');
    await plugin.getByText('AI 试跑通过，V1 待复跑', { exact: true }).waitFor();
    await page.goto(origin + '/plugin?dark&previewOnly');
    await plugin.getByRole('button', { name: '预览试跑' }).waitFor();
    assert.equal(await plugin.locator('#prompt').inputValue(), '');
    assert.deepEqual(issues, []);
    assert.deepEqual(
      urls.filter((url) => !url.endsWith('/favicon.ico')),
      [origin + '/', origin + '/plugin', origin + '/plugin?dark&previewOnly'],
    );
  });
}
