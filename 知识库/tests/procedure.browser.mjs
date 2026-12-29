import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';
import { prepare, frameScript } from './bridge.mjs';
import { guideFile, guideText, question } from './procedure-fixture.mjs';

const button = (target, name) => target.getByRole('button', { name, exact: typeof name === 'string' });
for (const engine of [webkit, chromium])
  test(
    engine.name() + ' · 操作流程实时分段、清单条件、进度、复制、原文预览和选择',
    {
      timeout: 60000,
      skip: !frameScript().includes('model.generate') && '旧版 Work 不支持流式输出',
    },
    async (t) => {
      const app = await prepare({ setup: (f) => f.write(guideFile, guideText) });
      t.after(async () => {
        const offline = app.offline();
        await app.close();
        assert(offline);
      });
      const browser = await engine.launch();
      t.after(() => browser.close());
      const model = { source: 'work', agent: 'pi', model: 'test/guide' };
      assert.deepEqual((await app.worker.request('kb.configure', model, 'page')).value, model);
      let call;
      const view = await app.connect(browser, 'page', 1200, 850, 'light', {
        'model.list': () => [model],
        'model.generate': (params) =>
          new Promise((resolve) => {
            call = { params, resolve };
          }),
      });
      t.after(async () => {
        call?.resolve({ cancelled: true });
        await view.close();
      });
      const { frame: f, post } = view;
      try {
        await f
          .getByText(/全库 6 份/)
          .first()
          .waitFor();
        await post({ kind: 'panelMethods', methods: ['model.list', 'model.generate', 'work.openTask'] });
        await f.locator('#kb-query').fill(question);
        await button(f, '提交问题').click();
        for (let n = 0; n < 180 && !call; n++) await wait(30);
        assert(call);
        assert.match(call.params.prompt, /JSON Lines/);
        const { candidates } = JSON.parse(call.params.prompt.split('\n').at(-1));
        const row = (kind, part) => {
          const c = candidates.find((c) => c.lines.some((s) => s.includes(part)));
          const line = c.lines.findIndex((s) => s.includes(part)) + 1;
          return JSON.stringify({ kind, id: c.id, line, text: c.lines[line - 1] }) + '\n';
        };
        const id = view.hostCalls.find((c) => c.method === 'model.generate').id;
        const emit = (text) => post({ kind: 'delta', id, text });
        const head = row('intro', '通行管理'),
          middle = row('check', '个人') + row('check', 'PLAN') + row('check', '保存信息');
        const steps =
          row('step', '选择可用园区') +
          row('step', '登记') +
          row('step', '保存信息') +
          row('step', '点击提交') +
          row('step', '通行记录');
        const answer = f.getByTestId('answer');
        await emit(head.slice(0, 20));
        await wait(80);
        assert.equal(await answer.count(), 0);
        await emit(head.slice(20));
        await answer
          .getByText(/通行管理/)
          .first()
          .waitFor();
        assert(await button(f, '停止生成').isVisible());
        assert.equal(await answer.locator('li').count(), 0);
        await emit(middle);
        const checks = answer.getByTestId('checklist');
        await checks.waitFor();
        const count = checks.getByRole('progressbar');
        assert.equal(await count.getAttribute('aria-valuetext'), '已核对 0 / 2');
        await checks.getByRole('checkbox').first().click();
        assert.equal(await count.getAttribute('aria-valuetext'), '已核对 1 / 2');
        await button(f, '团体').click();
        await checks.getByText(/负责人/).waitFor();
        assert.equal(await count.getAttribute('aria-valuetext'), '已核对 0 / 2');
        await checks.getByRole('switch').click();
        assert.equal(await count.getAttribute('aria-valuetext'), '已核对 0 / 3');
        await button(f, '个人').click();
        assert.equal(await count.getAttribute('aria-valuetext'), '已核对 1 / 3');
        await emit(steps);
        await answer.locator('ol li').nth(4).waitFor();
        call.resolve({ text: head + middle + steps });
        await button(f, '重新回答').waitFor();
        assert.equal(await count.getAttribute('aria-valuetext'), '已核对 1 / 3');
        assert.equal(await button(f, '任务草稿').count(), 0);
        await button(f, '复制示例').click();
        await f.getByText('已复制', { exact: true }).waitFor();
        await button(f, '查看完整操作指南').click();
        await f.getByTestId('original').filter({ hasText: '入场申请操作指南' }).waitFor();
        await view.page.keyboard.press('Escape');
        await button(f, /条原文/).click();
        const files = f.getByTestId('source-files');
        assert.equal(await files.getByText(guideFile, { exact: true }).count(), 1);
        assert.equal(await files.getByRole('checkbox').count(), 0);
        await button(f, '选择原文').click();
        await files.getByRole('checkbox').first().click();
        await button(f, '任务草稿').waitFor();
        assert.equal(await count.getAttribute('aria-valuetext'), '已核对 1 / 3');
        await button(f, '结束选择').click();
        await view.page.setViewportSize({ width: 336, height: 710 });
        await view.theme('dark');
        await checks.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await view.capture(engine.name() + '-guide-dark');
        assert(await f.getByTestId('transcript').evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
        assert.deepEqual(view.failures, []);
      } catch (e) {
        await view.capture(engine.name() + '-guide-error');
        throw e;
      }
    },
  );
