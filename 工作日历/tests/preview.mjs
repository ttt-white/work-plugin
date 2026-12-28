// Standalone end-to-end checks. Only temporary browser profiles and a separate Vite server are used.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { createServer } from 'vite';
import { prefix } from './preview/worklog.ts';

const root = resolve(import.meta.dirname, '..');
const cache = mkdtempSync(join(root, 'node_modules/preview-test-'));
const screenshots = process.env.WORK_CALENDAR_PREVIEW_SHOTS;
let server, url;
before(async () => {
  server = await createServer({
    configFile: join(root, 'tests/preview/vite.config.mjs'),
    cacheDir: cache,
    logLevel: 'error',
    server: { port: 0, strictPort: false, open: false },
  });
  await server.listen();
  url = 'http://127.0.0.1:' + server.httpServer.address().port;
});
after(async () => {
  await server?.close();
  rmSync(cache, { recursive: true, force: true });
});
async function shot(page, name) {
  if (!screenshots || page.context().browser().browserType().name() !== 'chromium') return;
  mkdirSync(screenshots, { recursive: true });
  await page.mouse.move(1, 1);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(screenshots, name + '.png'), animations: 'disabled' });
}
async function waitForValue(page, field, value) {
  await page.waitForFunction(([id, expected]) => document.getElementById(id)?.value === expected, [field, value]);
}
async function fits(page) {
  const overflows = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('#tools,#root,main,aside,#body,#calendar,#records .source')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.id || el.tagName),
  );
  assert.deepEqual(overflows, []);
  assert.ok((await page.locator('#tools').boundingBox()).height < 60, '工具栏应保持单行');
}

for (const type of [chromium, webkit]) {
  describe(type.name() + ' 浏览器独立预览', () => {
    let browser, context, page, issues;
    before(async () => {
      browser = await type.launch();
    });
    after(async () => {
      await browser?.close();
    });
    async function start(t, entry = '', initialize) {
      issues = [];
      context = await browser.newContext({ colorScheme: 'light', viewport: { width: 1366, height: 820 } });
      context.setDefaultTimeout(8000);
      await context.route('**/*', (route) => {
        const req = route.request();
        if (req.url().startsWith(url + '/') && req.method() === 'GET') return route.continue();
        issues.push(req.method() + ' ' + req.url());
        return route.abort();
      });
      context.on('page', (p) => {
        p.on('pageerror', (err) => issues.push(err.message));
        p.on('console', (msg) => {
          if (msg.type() === 'error' || msg.type() === 'warning') issues.push(msg.text());
        });
      });
      t.after(async () => {
        await context.close();
        assert.deepEqual(issues, []);
      });
      if (initialize) await context.addInitScript(initialize);
      page = await context.newPage();
      await page.goto(url + '/' + entry);
      if (!initialize) await page.locator('#notes').waitFor();
    }
    test('浏览器拒绝存储时说明恢复方式，不伪装成保存成功', async (t) => {
      await start(t, '', () => {
        Object.defineProperty(window, 'localStorage', {
          get() {
            throw new DOMException('denied', 'SecurityError');
          },
        });
      });
      await page.getByText(/浏览器阻止了本地存储/).waitFor();
      assert.equal(await page.locator('#notes').count(), 0);
      assert.equal(await page.evaluate(() => 'work' in window), false);
    });
    test('发现现有宿主接口时停止加载，绝不读取或调用宿主', async (t) => {
      await start(t, '', () => {
        window.readHost = false;
        Object.defineProperty(window, 'work', {
          get() {
            window.readHost = true;
            return { api: { major: 1 } };
          },
        });
      });
      await page.getByText(/请在独立的浏览器中打开/).waitFor();
      assert.equal(await page.evaluate(() => window.readHost), false);
      assert.equal(await page.locator('#notes').count(), 0);
    });
    test('直接启动，刷新、切日、面板速记和原位返回', async (t) => {
      await start(t);
      assert.equal(await page.locator('#records .source').count(), 3);
      assert.equal(await page.locator('[data-recent]').count(), 1);
      assert.equal(await page.evaluate(() => window.work.surface), 'page');
      await page.locator('#notes').fill('完成了月历布局调整，明天再复查窄屏。');
      await page.locator('#generate').click();
      await page.getByText('总结已保存', { exact: true }).waitFor();
      await page.reload();
      await waitForValue(page, 'notes', '完成了月历布局调整，明天再复查窄屏。');
      assert.match(await page.locator('#summary').inputValue(), /已完成/);
      await fits(page);
      await shot(page, '浏览器预览');
      await page.locator('#back').click();
      await waitForValue(page, 'notes', '');
      assert.equal(await page.locator('#generate').count(), 0);
      await page.locator('#notes').fill('上一月独立记录');
      await page.locator('#today').click();
      await waitForValue(page, 'notes', '完成了月历布局调整，明天再复查窄屏。');
      await page.locator('#notes').fill('准备切换');
      await page.getByRole('radio', { name: '面板' }).click();
      await page.locator('#today-panel').waitFor();
      assert.equal(await page.locator('#grid, #model, #page').count(), 0);
      assert.equal(await page.locator('#notes').inputValue(), '准备切换');
      await page.locator('#notes').fill('从今日面板快速补充一条进展。');
      await page.getByText('已自动保存', { exact: true }).waitFor();
      await page.setViewportSize({ width: 860, height: 700 });
      await shot(page, '浏览器面板');
      await page.getByRole('button', { name: '打开工作日历' }).click();
      await page.locator('#page').waitFor();
      await waitForValue(page, 'notes', '从今日面板快速补充一条进展。');
      await page.locator('#back').click();
      await waitForValue(page, 'notes', '上一月独立记录');
    });
    test('宽屏并排编辑，窄屏上下编辑，工作记录始终在两个编辑区下方', async (t) => {
      await start(t);
      const box = (selector) => page.locator(selector).boundingBox();
      const notes = await box('#notes');
      const summary = await box('#summary');
      assert.ok(notes.x + notes.width < summary.x && Math.abs(notes.y - summary.y) < 2);
      assert.ok((await box('#records-title')).y > summary.y + summary.height);
      assert.ok((await box('#records')).width > notes.width + summary.width);

      await page.setViewportSize({ width: 320, height: 750 });
      await page.locator('#summary').fill('保留我的总结');
      await page.locator('#generate').click();
      await page.locator('#proposal').waitFor();
      await fits(page);
      const date = await box('#date');
      const download = await box('#export');
      assert.ok(download.x > date.x + date.width && Math.abs(date.y - download.y) < 6);
      const stacked = await box('#notes');
      assert.ok((await box('#summary')).y > stacked.y + stacked.height);
      const preview = await box('#proposal');
      assert.ok((await box('#records-title')).y > preview.y + preview.height);
    });
    test('用方向键切换日期时，月历保留焦点，长列表内的选中日志完整可见', async (t) => {
      await start(t);
      await page.evaluate(async () => {
        const days = document.querySelectorAll('#grid [data-date]:not([data-other])');
        for (const day of Array.from(days).slice(0, 15)) {
          await window.work.host.call('worklog.edit', { date: day.dataset.date, revision: 0, notes: '本月日志测试' });
        }
      });
      await page.reload();
      await page.locator('[data-recent]').nth(14).waitFor();
      const days = page.locator('#grid [data-date]:not([data-other])');
      await days.nth(1).click();
      await days.nth(1).press('ArrowLeft');
      await page.locator('#grid [data-date$="-01"][aria-pressed=true]:focus').waitFor();
      const selected = page.locator('[data-recent$="-01"][aria-pressed=true]');
      assert.ok(
        await selected.evaluate((row) => {
          const list = row.parentElement.getBoundingClientRect();
          const item = row.getBoundingClientRect();
          return item.top >= list.top - 1 && item.bottom <= list.bottom + 1;
        }),
      );
    });
    test('三类来源、模拟模型、手改保护与真实 Markdown 下载', async (t) => {
      await start(t);
      for (const kind of ['workbench', 'orchestration', 'automation']) {
        await page.locator('[data-kind="' + kind + '"]').click();
        const dialog = page.getByRole('dialog');
        await dialog.getByText(/示例来源/).waitFor();
        assert.match(await dialog.innerText(), /需求[\s\S]*结果/);
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
      }
      const secret = '仅作为手写区测试标记';
      await page.locator('#notes').fill(secret);
      await page.locator('#summary').fill('手改总结');
      await page.locator('#model').click();
      await page.getByRole('option', { name: /分项/ }).click();
      await page.locator('#generate').click();
      const preview = await page.locator('#preview').innerText();
      assert.ok(!preview.includes(secret) && !preview.includes('手改总结'));
      assert.equal(await page.locator('#summary').inputValue(), '手改总结');
      const download = page.waitForEvent('download');
      await page.locator('#export').click();
      const file = await download;
      assert.match(file.suggestedFilename(), /^工作日志-\d{4}-\d{2}-\d{2}\.md$/);
      const contents = readFileSync(await file.path(), 'utf8');
      assert.ok(contents.includes(secret) && contents.includes('手改总结') && !contents.includes(preview));
      assert.match(contents, /## 工作记录[\s\S]*工作台[\s\S]*编排[\s\S]*自动化/);
      await page.reload();
      await page.locator('#proposal').waitFor();
      assert.match(await page.locator('#model').innerText(), /分项/);
      await page.locator('#dismiss').click();
      await page.locator('#proposal').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#summary').inputValue(), '手改总结');
      await page.locator('#generate').click();
      await page.locator('#accept').click();
      await waitForValue(page, 'summary', preview);
      assert.equal(await page.locator('#notes').inputValue(), secret);
      assert.equal(await page.locator('#protected').count(), 0);
    });
    test('浅深色、长文本与窄屏，取消和确认重置只影响预览日志', async (t) => {
      await start(t, '?surface=panel');
      assert.equal(await page.evaluate(() => window.work.surface), 'panel');
      await page.evaluate(() => localStorage.setItem('other-app:log', 'untouched'));
      await page.locator('#notes').fill('隔离'.repeat(400));
      await page.getByRole('radio', { name: '日历' }).click();
      await page.locator('#grid').waitFor();
      for (const width of [1180, 980, 740, 420, 360, 320]) {
        await page.setViewportSize({ width, height: 700 });
        await fits(page);
      }
      assert.equal(await page.locator('#grid [data-date]:visible').count(), 7);
      const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      await page.getByRole('button', { name: '切换到深色' }).click();
      await page.locator('html.dark').waitFor();
      assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), light);
      await page.locator('#examples').click();
      await page.getByText('当天暂无工作记录').waitFor();
      await page.reload();
      await page.getByText('当天暂无工作记录').waitFor();
      assert.equal((await page.locator('#notes').inputValue()).length, 800);
      await page.getByRole('button', { name: '重置预览数据' }).click();
      await page.getByRole('button', { name: '取消' }).click();
      assert.equal((await page.locator('#notes').inputValue()).length, 800);
      await page.getByRole('button', { name: '重置预览数据' }).click();
      await page.getByRole('button', { name: '清空预览日志' }).click();
      await page.locator('#records .source').first().waitFor();
      await waitForValue(page, 'notes', '');
      assert.equal(await page.evaluate(() => localStorage.getItem('other-app:log')), 'untouched');
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), true);
      assert.deepEqual(await page.evaluate((p) => Object.keys(localStorage).filter((k) => k.startsWith(p + 'day:')), prefix), []);
    });
    test('跨标签页同步和冲突处理，失败时阻止切换并保留输入', async (t) => {
      await start(t);
      const other = await context.newPage();
      await other.goto(url + '/?surface=panel');
      await other.locator('#notes').fill('来自另一标签页');
      await waitForValue(page, 'notes', '来自另一标签页');
      // One edit arrives after the local read but before its next write.
      await page.evaluate(async () => {
        const date = document.querySelector('#grid [aria-pressed=true]').dataset.date;
        const old = await window.work.host.call('worklog.day', { date });
        await window.work.host.call('worklog.edit', { date, revision: old.revision, summary: '外部修改' });
      });
      await page.locator('#notes').fill('冲突草稿');
      await page.locator('#conflict').waitFor();
      await page.getByRole('radio', { name: '面板' }).click();
      await page.getByText(/草稿尚未保存/).waitFor();
      assert.equal(await page.locator('#notes').inputValue(), '冲突草稿');
      await page.locator('#merge').click();
      await waitForValue(page, 'summary', '外部修改');
      await waitForValue(other, 'notes', '冲突草稿');
      await page.locator('#notes').fill('大'.repeat(16385));
      await page.getByText(/48 KiB/).waitFor();
      await page.getByRole('radio', { name: '面板' }).click();
      assert.equal((await page.locator('#notes').inputValue()).length, 16385);
      await page.locator('#notes').fill('已缩短');
      await page.getByRole('radio', { name: '面板' }).click();
      await page.locator('#today-panel').waitFor();
      await waitForValue(page, 'notes', '已缩短');
    });
  });
}
