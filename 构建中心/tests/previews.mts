import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { testDocument } from './entry.mts';
import { extraJobs, fixture, records } from './fixtures.mts';
const target = join(import.meta.dirname, '../src/assets');
await mkdir(target, { recursive: true });
const browser = await chromium.launch();
try {
  for (const view of ['overview', 'picker', 'panel', 'history']) {
    const narrow = view === 'panel' || view === 'picker';
    const page = await browser.newPage({
      viewport:
        view === 'picker' ? { width: 478, height: 800 } : { width: narrow ? 374 : 1120, height: narrow ? 850 : 800 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      reducedMotion: 'reduce',
    });
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => {
      throw e;
    });
    const { bridge, state } = fixture(records());
    state.jobs.push(...extraJobs);
    state.success = view !== 'history';
    await page.exposeFunction('bridge', bridge);
    await page.setContent(
      await testDocument({
        source: join(target, '..'),
        surface: narrow ? 'panel' : 'page',
        theme: view === 'panel' ? 'dark' : 'light',
      }),
    );
    await page.getByRole('checkbox', { name: '前端 Web' }).click();
    await page.getByRole('checkbox', { name: '后端 API' }).click();
    await page.getByRole('button', { name: '日志', exact: true }).waitFor();
    if (view === 'picker') {
      const picker = page.getByRole('button', { name: '切换流水线' });
      await picker.click();
      await page.getByRole('button', { name: /旧版 Web/ }).click();
      await page.getByRole('heading', { name: '旧版 Web' }).waitFor();
      await picker.click();
      await page.getByRole('button', { name: /CRM 2.0/ }).evaluate((row) => row.scrollIntoView({ block: 'start' }));
    } else if (view === 'history') {
      await page.getByRole('button', { name: '执行记录' }).click();
      await page.getByText(/error TS2339/).waitFor();
    }
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(target, view + '.png'), animations: 'disabled' });
    await page.close();
  }
} finally {
  await browser.close();
}
