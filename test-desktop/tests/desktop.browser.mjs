import assert from 'node:assert/strict';
import { before, after, describe, test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { hostSamples, sampleRun } from '../ui/shared/contracts/host.ts';
import { sample } from '../ui/plan.ts';
import { fixture, controls } from './fixture.mjs';

for (const browserType of [chromium, webkit])
  describe(browserType.name(), () => {
    let browser;
    before(async () => {
      browser = await browserType.launch();
    });
    after(async () => {
      await browser?.close();
    });
    test('直接打开本地文件时中文显示正常，只能临时编辑，没有联网和运行入口', async (t) => {
      const page = await browser.newPage({ locale: 'en-US', viewport: { width: 360, height: 750 } });
      t.after(() => page.close());
      const external = [];
      await page.route(/^https?:/, (route) => {
        external.push(route.request().url());
        return route.abort();
      });
      for (const entry of ['page', 'panel']) {
        await page.goto(new URL('../dist/test-desktop/' + entry + '.html', import.meta.url).href);
        await page.getByText('本机应用测试', { exact: true }).first().waitFor({ timeout: 4000 });
        assert.equal(await page.evaluate(() => document.characterSet), 'UTF-8');
        if (entry === 'page') {
          await page.getByRole('button', { name: '插入示例', exact: true }).click();
          assert.equal(await page.getByRole('textbox', { name: '中文步骤' }).inputValue(), sample);
        }
        assert.equal(await page.getByRole('button', { name: /选择应用|保存方案|审阅运行/ }).count(), 0);
      }
      assert.deepEqual(external, []);
    });
    test('Work 可审阅完整步骤时直接交给 Work，插件内不再弹第二个确认框', async (t) => {
      const { click, field, frame, calls, bind } = await fixture(t, browser);
      await bind();
      await field.fill(sample);
      await field.evaluate(() => { window.work.host.reviewsTestRuns = true; });
      await click('审阅运行');
      await frame.getByText('5 / 5 通过').waitFor();
      assert.equal(await frame.getByRole('dialog').count(), 0);
      assert.equal(calls.filter((c) => c.key === 'testing.runs.preview').length, 1);
      assert.equal(calls.filter((c) => c.key === 'testing.runs.start').length, 1);
    });
    test('桌面主题、五步、取消、一次提交与只读回放', async (t) => {
      const { button, click, field, frame, calls, bind, check, capture } = await fixture(t, browser);
      await button('选择应用').waitFor();
      assert.ok(!calls.find((c) => c.key === 'testing.desktop.select'));
      await capture('start');
      await bind();
      await click('加入填写「测试名称」');
      assert.equal(await field.inputValue(), '在「测试名称」填写「」');
      await field.pressSequentially('样例');
      for (const name of ['加入向下滚动「纵向滚动条」', '加入向右滚动「横向滚动条」', '加入点击「提交测试」'])
        await click(name);
      await field.fill((await field.inputValue()) + '\n检查「操作通过」');
      assert.equal(await field.inputValue(), sample);
      await check();
      await capture('editor');
      await click('审阅运行');
      const dialog = frame.getByRole('dialog');
      await dialog.waitFor();
      assert.doesNotMatch(await dialog.innerText(), /样例/);
      assert.match(await dialog.innerText(), /2 字/);
      await capture('review');
      await click('取消');
      assert.equal(calls.filter((c) => c.key === 'testing.runs.start').length, 0);
      await bind();
      await click('审阅运行');
      await click('交给 Work 确认');
      await frame.getByText('5 / 5 通过').waitFor();
      await capture('passed');
      assert.equal(calls.filter((c) => c.key === 'testing.runs.start').length, 1);
      const pos = calls.length;
      await click('运行记录');
      await frame.getByText('步骤时间轴').waitFor();
      await check();
      await capture('history');
      const log = await frame.getByRole('main').innerText();
      assert.doesNotMatch(log, /测试名称|样例|工作台专用测试窗口/);
      assert.ok(calls.slice(pos).every((c) => ['testing.reports.list', 'testing.runs.get'].includes(c.key)));
    });
    test('360 像素深色、控件筛选、排序、撤回、脱敏保存和恢复', async (t) => {
      const { frame, click, button, bind, field, calls, check, capture } = await fixture(t, browser, {
        width: 360,
        height: 790,
        theme: 'dark',
      });
      await bind();
      await check();
      await capture('narrow');
      await frame.getByLabel('筛选控件').fill('提交测试');
      assert.equal(await frame.getByRole('list', { name: '窗口控件' }).getByRole('listitem').count(), 1);
      await click('插入示例');
      await click('排序');
      await click('下移第 1 步');
      await check();
      await click('文本');
      assert.ok((await field.inputValue()).startsWith('向下'));
      await click('撤回');
      assert.equal(await field.inputValue(), sample);
      await click('保存方案');
      await frame.getByLabel('方案名称').fill('验证提交结果');
      await check();
      await capture('save');
      await click('确认保存');
      await frame.getByText(/已保存「验证提交结果」/).waitFor();
      assert.doesNotMatch(JSON.stringify(calls.find((c) => c.key === 'testing.assets.save').data), /样例|value|窗口标题/);
      await click('方案库');
      await click('打开');
      await click('载入步骤');
      await button('选择应用').waitFor();
      assert.equal(await field.inputValue(), sample.replace('样例', ''));
      assert.equal(await button('审阅运行').isDisabled(), true);
      await check();
      await click('方案库');
      await click('删除方案「验证提交结果」');
      await click('确认删除');
      await frame.getByText('还没有保存方案').waitFor();
    });
    test('窗口控件在左栏和窄屏编辑区间切换，保留筛选和草稿，重新读取后清空筛选', async (t) => {
      const { page, frame, bind, click, button, field, check, calls } = await fixture(t, browser);
      await bind();
      await click('插入示例');
      await click('仅可操作');
      const search = frame.getByLabel('筛选控件');
      await search.fill('提交测试');
      assert.equal(await button('步骤编排').getAttribute('aria-current'), 'page');
      const list = frame.getByRole('list', { name: '窗口控件' });
      for (const width of [1100, 360, 320, 768]) {
        await page.setViewportSize({ width, height: 720 });
        await frame
          .locator(width >= 768 ? 'aside' : 'main')
          .getByLabel('筛选控件')
          .waitFor();
        assert.equal(await search.count(), 1);
        assert.equal(await search.inputValue(), '提交测试');
        assert.equal(await list.getByRole('listitem').count(), 1);
        assert.equal(await button('仅可操作').getAttribute('aria-pressed'), 'true');
        assert.equal(await field.inputValue(), sample);
        const heading = frame.getByRole('heading', { name: '测试步骤' });
        assert.ok(await heading.evaluate((n) => n.clientHeight <= parseFloat(getComputedStyle(n).lineHeight) + 1));
        await check();
      }
      assert.equal(calls.filter((c) => c.key === 'testing.desktop.read').length, 1);
      await click('清空搜索');
      assert.ok(await search.evaluate((node) => node === document.activeElement));
      assert.equal(await list.getByRole('listitem').count(), controls.length - 1);
      await search.fill('提交测试');
      await click('重新读取');
      await list.waitFor();
      assert.equal(await search.inputValue(), '');
      assert.equal(await button('仅可操作').getAttribute('aria-pressed'), 'false');
      assert.equal(await field.inputValue(), sample);
    });
    test('长方案名可搜索、载入和核对，窄屏下工具栏与记录不横向溢出', async (t) => {
      const { frame, state, click, check } = await fixture(t, browser, { width: 320, height: 680 });
      const name = '长名称'.repeat(26) + '结果';
      state.plans.push({ id: 'long', name, revision: 1, updated: 1, steps: [{ name: '提交', action: 'press' }] });
      await click('方案库');
      await frame.getByText(name, { exact: true }).waitFor();
      await check();
      await frame.getByLabel('搜索方案').fill('没有该名称');
      await frame.getByText('没有匹配的方案').waitFor();
      await click('清空搜索');
      await click('打开');
      await frame.getByRole('dialog').waitFor();
      await check();
      await click('载入步骤');
      await frame.getByRole('heading', { name }).waitFor();
      await check();
      state.run = sampleRun('unknown', 3);
      await click('运行记录');
      await frame.getByText(/应用没有确认操作/).waitFor();
      await check();
      assert.doesNotMatch(await frame.getByRole('main').innerText(), /长名称|提交/);
    });
    test('系统未授权、非 macOS 与旧接口都不枚举应用，组合输入不提交', async (t) => {
      for (const mode of [{ status: hostSamples.missingPermission }, { status: hostSamples.unsupported }, { legacy: true }]) {
        const { frame, field, button, check, calls } = await fixture(t, browser, { ...mode, width: 360 });
        await field.fill(sample);
        await field.dispatchEvent('compositionstart', { data: '组' });
        await field.press('Control+s');
        await field.dispatchEvent('compositionend', { data: '组' });
        assert.equal(await frame.getByRole('dialog').count(), 0);
        assert.equal(await button('选择应用').count(), 0);
        assert.equal(await button('审阅运行').count(), 0);
        await check();
        assert.ok(calls.every((c) => ['testing.desktop.status', 'testing.runs.get'].includes(c.key)));
        await field.fill('脚本「不执行」');
        await frame.getByText(/第 1 行 · 仅支持/).waitFor();
      }
    });
    test('导入选中文字、保存键盘快捷键、隐藏与恢复、取消已过期的绑定', async (t) => {
      const { frame, bind, click, field, button, calls } = await fixture(t, browser);
      await bind();
      await click('导入草稿');
      await click('读取选中文字');
      await click('追加步骤');
      assert.equal(await field.inputValue(), sample);
      // A locator.press would focus the editor first, masking a late dialog
      // cleanup that moved focus back to the import button.
      await frame.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert.ok(await field.evaluate((n) => n === document.activeElement));
      await field.page().keyboard.press('Control+s');
      await frame.getByRole('dialog').waitFor();
      await field.page().keyboard.press('Escape');
      await frame.getByRole('dialog').waitFor({ state: 'detached' });
      await frame.locator('#steps:focus').waitFor();
      assert.ok(await field.evaluate((n) => n === document.activeElement));
      await frame.evaluate(() => window.notify('visibility.changed', { visible: false }));
      await frame.getByText('工作台专用测试窗口', { exact: true }).waitFor({ state: 'detached' });
      await frame.evaluate(() => window.notify('visibility.changed', { visible: true }));
      await button('选择应用').waitFor();
      assert.equal(await field.inputValue(), sample);
      assert.equal(calls.filter((c) => c.key === 'testing.desktop.select').length, 1);
      assert.ok(!calls.some((c) => c.key === 'testing.runs.start'));
    });
    test('截断与重名限制不能通过筛选绕开', async (t) => {
      const { state, bind, frame, click, button } = await fixture(t, browser);
      state.view = { ...state.view, truncated: true, controls: [...controls, { ...controls[1] }] };
      await bind();
      await click('插入示例');
      await frame.getByLabel('筛选控件').fill('测试名称');
      assert.equal(await button('加入填写「测试名称」').isDisabled(), true);
      assert.ok(await button('审阅运行').isDisabled());
      state.view.truncated = false;
      await click('重新读取');
      await frame.getByText(/第 4 行 · 匹配到多个控件/).waitFor();
      assert.ok(await button('审阅运行').isDisabled());
    });
    test('开始超时只按原请求查询，展示未确认状态', async (t) => {
      const { state, bind, frame, click, calls } = await fixture(t, browser);
      const base = state.respond;
      state.respond = async (key, data) => {
        if (key === 'testing.runs.start') {
          state.run = sampleRun('unknown', 4);
          throw Error('Host timed out');
        }
        return base(key, data);
      };
      await bind();
      await click('插入示例');
      await click('审阅运行');
      await click('交给 Work 确认');
      await frame.getByText(/应用没有确认操作/).waitFor();
      const starts = calls.filter((c) => c.key === 'testing.runs.start');
      assert.equal(starts.length, 1);
      assert.ok(calls.find((c) => c.key === 'testing.runs.get' && c.data.requestId === starts[0].data.requestId));
    });
    test('没有可用控件和读取凭据失效时，禁用提交并保留草稿', async (t) => {
      const { state, frame, click, bind, button, field, calls } = await fixture(t, browser);
      state.view.controls = [];
      await bind();
      await click('插入示例');
      assert.ok(await button('审阅运行').isDisabled());
      await frame.getByText('没有可访问的控件', { exact: true }).waitFor();
      state.view.controls = controls;
      await click('重新读取');
      const base = state.respond;
      state.respond = (key, data) => {
        if (key === 'testing.runs.preview') throw Error('预览已失效');
        return base(key, data);
      };
      await click('审阅运行');
      await button('选择应用').waitFor();
      assert.equal(await field.inputValue(), sample);
      assert.ok(!calls.find((c) => c.key === 'testing.runs.start'));
    });
    test('丢失开始回执且第一次查询失败时保留编辑能力，手动查询沿用原编号', async (t) => {
      const { state, frame, click, field, bind, calls } = await fixture(t, browser);
      const base = state.respond;
      let reads = 0;
      state.respond = async (key, data) => {
        if (key === 'testing.runs.start') throw Error('Host timed out');
        if (key === 'testing.runs.get' && data.requestId) {
          if (++reads === 1) throw Error('lost');
          return sampleRun('unknown', 4);
        }
        return base(key, data);
      };
      await bind();
      await click('插入示例');
      await click('审阅运行');
      await click('交给 Work 确认');
      await frame.getByText(/结果待核对，请按原请求刷新/).waitFor();
      assert.ok(await field.isEditable());
      await click('刷新状态');
      await frame.getByText(/应用没有确认操作/).waitFor();
      const ids = calls.filter((c) => c.key === 'testing.runs.get' && c.data.requestId).map((c) => c.data.requestId);
      assert.equal(ids.length, 2);
      assert.equal(ids[0], ids[1]);
      assert.equal(calls.filter((c) => c.key === 'testing.runs.start').length, 1);
    });
    test('编排版通过 1.6 项目私有存储保存，补值后也不出现运行入口', async (t) => {
      const { frame, click, button, field, calls, check } = await fixture(t, browser, { legacy: true, width: 360 });
      await click('插入示例');
      await click('保存方案');
      await frame.getByLabel('方案名称').fill('旧版示例');
      await click('确认保存');
      await frame.getByText(/已保存「旧版示例」/).waitFor();
      assert.doesNotMatch(JSON.stringify(calls.find((c) => c.key === 'storage.set').data), /样例|value":"样例/);
      await click('方案库');
      await click('打开');
      await click('载入步骤');
      assert.equal(await field.inputValue(), sample.replace('样例', ''));
      await field.fill(sample);
      assert.equal(await button('审阅运行').count(), 0);
      assert.equal(await button('选择应用').count(), 0);
      await click('运行记录');
      await frame.getByText('当前 Work 暂不支持本机测试记录').waitFor();
      assert.ok(!calls.some((c) => c.key.startsWith('testing.')));
      await check();
    });
    test('缓存页初始不可见不访问宿主。隐藏和撤权清理方案、运行详情和窗口，恢复仅重查', async (t) => {
      const run = { ...sampleRun(), revision: 2, modified: true };
      const { state, frame, click, button, field, calls } = await fixture(t, browser, { visible: false, initial: run });
      const show = (visible) => frame.evaluate((visible) => window.notify('visibility.changed', { visible }), visible);
      const change = () => frame.evaluate(() => window.notify('host.methodsChanged', {}));
      assert.equal(calls.length, 0);
      await show(true);
      await button('选择应用').waitFor();
      await click('插入示例');
      state.plans.push({
        id: 'fixture',
        name: '原项目方案',
        revision: 1,
        updated: 1,
        steps: [{ name: '提交', action: 'press' }],
      });
      await click('方案库');
      await frame.getByText('原项目方案').waitFor();
      await show(false);
      await frame.getByText('原项目方案').waitFor({ state: 'detached' });
      await show(true);
      await frame.getByText('原项目方案').waitFor();
      const base = state.respond;
      let denied = true;
      state.respond = (key, data) => {
        if (denied && ['testing.assets.list', 'testing.reports.list', 'testing.runs.get'].includes(key))
          throw Error('项目未授权');
        return base(key, data);
      };
      await change();
      await frame.getByText('原项目方案').waitFor({ state: 'detached' });
      await frame.getByText(/统一授权全部 Work 项目/).waitFor();
      denied = false;
      await change();
      await frame.getByText('原项目方案').waitFor();
      await click('运行记录');
      await frame.getByText(/方案 v2 · 含未保存修改/).waitFor();
      denied = true;
      await change();
      await frame.getByText('步骤时间轴').waitFor({ state: 'detached' });
      await frame.getByText(/统一授权全部 Work 项目/).waitFor();
      state.status = { ...hostSamples.granted, granted: false };
      await click('步骤编排');
      await frame.getByText('需要授权').waitFor();
      assert.equal(await field.inputValue(), sample);
      assert.equal(await button('选择应用').count(), 0);
      assert.ok(!calls.find((c) => ['testing.desktop.select', 'testing.runs.start'].includes(c.key)));
    });
    test('记录保存失败后只重试记录，不重发测试', async (t) => {
      const { state, frame, click, bind, calls } = await fixture(t, browser);
      const original = state.respond;
      state.respond = async (key, data) => {
        if (key === 'testing.runs.start') {
          state.run = { ...sampleRun(), unsaved: true };
          return hostSamples.approved;
        }
        if (key === 'testing.desktop.retryRecord') {
          state.run = sampleRun();
          return true;
        }
        return original(key, data);
      };
      await bind();
      await click('插入示例');
      await click('审阅运行');
      await click('交给 Work 确认');
      await click('重试保存记录');
      await frame.getByText('重试保存记录').waitFor({ state: 'detached' });
      assert.equal(calls.filter((c) => c.key === 'testing.runs.start').length, 1);
      assert.equal(calls.filter((c) => c.key === 'testing.desktop.retryRecord').length, 1);
    });
    test('40 步执行时整页与侧栏仅滚动时间轴，保持当前步骤和停止入口可见', async (t) => {
      const initial = {
        ...sampleRun('running', 2),
        total: 40,
        current: 38,
        rows: Array.from({ length: 40 }, (_, index) => ({
          rowId: 'row-' + index,
          seq: index + 1,
          line: index + 1,
          action: 'down',
          duration: index < 37 ? 150 : 0,
          category: '',
          status: index < 37 ? 'passed' : index === 37 ? 'running' : 'pending',
        })),
      };
      for (const surface of ['panel', 'page']) {
        const { frame, button, check } = await fixture(t, browser, {
          surface,
          width: 320,
          height: 550,
          theme: 'dark',
          initial,
        });
        await frame.getByText('第 38 / 40 步').waitFor();
        const list = frame.getByRole('list', { name: '步骤时间轴' });
        await frame.waitForFunction(() => document.querySelector('ol[aria-label="步骤时间轴"]')?.scrollTop > 0);
        assert.ok(
          await list.evaluate((node) => {
            const item = node.children[37].getBoundingClientRect();
            const area = node.getBoundingClientRect();
            return item.top >= area.top - 1 && item.bottom <= area.bottom + 1 && item.bottom <= innerHeight;
          }),
        );
        assert.ok(
          await button('停止运行').evaluate((node) => {
            const box = node.getBoundingClientRect();
            return box.top >= 0 && box.bottom <= innerHeight;
          }),
        );
        await check();
      }
    });
    test('侧栏只查停，不展示控件或应用正文，切换入口后可打开整页', async (t) => {
      const { calls, frame, click, check, button, capture } = await fixture(t, browser, {
        surface: 'panel',
        width: 320,
        height: 550,
        theme: 'dark',
        initial: sampleRun('running', 2),
      });
      await frame.getByText('第 2 / 5 步').waitFor();
      await check();
      await capture('panel');
      assert.doesNotMatch(await frame.getByRole('main').innerText(), /提交测试|样例|测试名称/);
      await click('停止运行');
      await frame.getByText('已停止').first().waitFor();
      await frame.evaluate(() => window.enable('work.openPage', false));
      await button('打开测试整页').waitFor({ state: 'detached' });
      await frame.evaluate(() => window.enable('work.openPage', true));
      await click('打开测试整页');
      assert.ok(calls.every((c) => ['testing.runs.get', 'testing.runs.stop', 'work.openPage'].includes(c.key)));
    });
  });
