import { chromium } from 'playwright';
import { fixture, methods } from './fixture.mjs';
import { sandbox } from './sandbox.mjs';
const browser = await chromium.launch();
try {
  for (const [name, width, height, theme] of [
    ['page', 1200, 823, 'light'],
    ['dark', 1140, 780, 'dark'],
    ['narrow', 360, 810, 'light'],
    ['short', 906, 678, 'light'],
    ['old', 1200, 800, 'light'],
  ]) {
    const f = fixture();
    if (name === 'old') f.available = new Set(methods.filter((v) => !v.startsWith('testing.')));
    const s = await sandbox(browser, f, { width, height, theme });
    if (name !== 'page' && name !== 'old') await s.frame.getByRole('button', { name: '填入示例' }).click();
    await s.frame.evaluate(() => document.fonts.ready);
    if (width >= 820) await s.frame.getByRole('region', { name: '步骤回放' }).getByRole('img').first().waitFor();
    await s.shot(name);
    console.log(
      name,
      s.errors,
      s.network,
      await s.frame.evaluate(() => [
        document.body.scrollWidth,
        ...[...document.querySelectorAll('.trial-pane')].map((v) => [v.clientHeight, v.scrollHeight]),
      ]),
    );
    if (name === 'narrow') {
      await s.frame.getByRole('tab', { name: '回放' }).click();
      await s.frame.getByRole('region', { name: '步骤回放' }).getByRole('img').first().waitFor();
      await s.shot('narrow-replay');
    }
    await s.close();
  }
} finally {
  await browser.close();
}
