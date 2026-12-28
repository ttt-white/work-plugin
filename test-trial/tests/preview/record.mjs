import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 412 }, locale: 'zh-CN' });
  const shot = async (name) =>
    page.screenshot({ path: fileURLToPath(new URL('../../ui/example/' + name + '.png', import.meta.url)), caret: 'hide' });
  await page.goto(new URL('todo.html', import.meta.url).href);
  await shot('open');
  await page.getByRole('textbox').fill('准备周报');
  await shot('type');
  await page.getByRole('textbox').press('Enter');
  await page.getByText('准备周报').waitFor();
  await shot('done');
} finally {
  await browser.close();
}
