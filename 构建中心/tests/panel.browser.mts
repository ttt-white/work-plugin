import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
import { testDocument } from './entry.mts';
for (const engine of [chromium, webkit])
  for (const narrow of [false, true]) {
    test(engine.name() + (narrow ? ' · 侧栏示例、筛选与手改保护' : ' · 导入错误恢复和无敏感字段审阅'), async (t) => {
      const browser = await engine.launch();
      const errors: string[] = [];
      t.after(async () => {
        await browser.close();
        assert.deepEqual(errors, []);
      });
      const page = await browser.newPage({ viewport: { width: narrow ? 360 : 1100, height: 810 } });
      page.setDefaultTimeout(4000);
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('request', (r) => {
        if (/^https?:/.test(r.url())) errors.push(r.url());
      });
      const seen: string[] = [];
      await page.exposeFunction('bridge', (name: string, input: unknown) => {
        seen.push(name + JSON.stringify(input));
        return { opened: true };
      });
      await page.setContent(
        await testDocument({
          surface: narrow ? 'panel' : 'page',
          theme: narrow ? 'dark' : 'light',
          methods: ['task.openDraft'],
        }),
      );
      const btn = (name: string) => page.getByRole('button', { name, exact: true });
      const logo = page.getByRole('img', { name: 'Jenkins' });
      await logo.waitFor();
      assert.ok(await logo.evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        return img.src.startsWith('data:image/png;base64,') && img.naturalWidth > 0 && img.naturalHeight > 0;
      }));
      const draft = page.getByRole('textbox', { name: '任务草稿' });
      if (narrow) {
        await btn('查看离线示例').click();
        await btn('失败 2').click();
        await draft.fill('保留手改');
        await page.getByRole('button', { name: /#343/ }).click();
        assert.equal(await draft.inputValue(), '保留手改');
        await btn('重新生成').click();
        await btn('确认替换').click();
        assert.match(await draft.inputValue(), /#343/);
        assert.equal(await btn('交给 Work 审阅').count(), 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.deepEqual(seen, []);
      } else {
        await page.getByRole('textbox', { name: '构建 JSON' }).fill('bad');
        await btn('解析粘贴内容').click();
        await page.getByText(/JSON 格式无效/).waitFor();
        await page
          .locator('input[type=file]')
          .setInputFiles({
            name: 'test.json',
            mimeType: 'application/json',
            buffer: Buffer.from(
              JSON.stringify([
                {
                  id: 1,
                  project_id: 2,
                  status: 'failed',
                  ref: 'main',
                  created_at: '2026-12-20T01:02:03Z',
                  private: 'sensitive',
                },
              ]),
            ),
          });
        await btn('交给 Work 审阅').click();
        await page.getByText('已打开 Work 审阅。').waitFor();
        assert.equal(seen.length, 1);
        assert.doesNotMatch(seen[0]!, /sensitive/);
        await btn('重新导入').click();
        await btn('确认清空').click();
        await btn('查看离线示例').waitFor();
      }
    });
  }
