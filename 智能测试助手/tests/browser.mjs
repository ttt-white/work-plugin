import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';
import { fixture, methods, sampleCode } from './fixture.mjs';
import { sandbox } from './sandbox.mjs';
import { previewData } from './web/fixture.mjs';

const button = (frame, name) => frame.getByRole('button', { name, exact: true });
const click = async (frame, name) => button(frame, name).click();
const tab = (frame, name) => frame.getByRole('tab', { name }).click();
const visible = async (frame, text) => frame.getByText(text, { exact: true }).first().waitFor();
async function mounted(t, browser, f, options) {
  const item = await sandbox(browser, f, options);
  t.after(async () => {
    await item.close();
    assert.deepEqual(item.network, []);
    assert.deepEqual(item.errors, []);
  });
  return item;
}
const start = async (frame) => {
  await click(frame, '核对试跑');
  await click(frame, '确认试跑');
};
async function drawer(frame, width = 560) {
  const panel = frame.locator('[data-panel-surface="drawer"][data-state="open"]');
  await panel.waitFor();
  await panel.evaluate((node) => Promise.all(node.getAnimations().map((animation) => animation.finished.catch(() => {}))));
  const size = await panel.evaluate((node) => [node.offsetWidth, innerWidth]);
  assert.equal(size[0], Math.min(width, size[1]));
  assert.equal(await panel.getAttribute('data-side'), 'right');
}
async function dimensions(frame) {
  const widths = await frame.evaluate(() => [
    innerWidth,
    document.documentElement.scrollWidth,
    ...Array.from(document.querySelectorAll('main, aside, article, [role=dialog]')).map((v) => v.scrollWidth),
  ]);
  assert.ok(
    widths.every((w) => w <= widths[0] + 1),
    JSON.stringify(widths),
  );
}
function combinedFixture() {
  const f = fixture({ slow: true }), web = previewData();
  const handlers = {
    ...web.methods,
    'work.setProjectSwitchBlocked': () => true,
    'work.enableProjectUpdates': () => true,
  };
  for (const method of Object.keys(handlers)) f.available.add(method);
  f.intercept = (method, args) => handlers[method]?.(args);
  return { f, web, handlers };
}
async function until(check) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > 3500) throw Error('等待宿主状态超时');
    await wait(20);
  }
}
for (const engine of [chromium, webkit]) {
  describe(engine.name() + ' · Work 安装包', () => {
    let browser;
    before(async () => {
      browser = await engine.launch();
    });
    after(async () => {
      await browser?.close();
    });
    test('合并入口在 320、900、1440px 切换保留两份草稿，隐藏草稿持续拦截项目切换', async (t) => {
      for (const width of [320, 900, 1440]) {
        const { f } = combinedFixture();
        const { frame, emit, shot } = await mounted(t, browser, f, { width, height: 850 });
        const guard = () => f.calls.filter((call) => call.method === 'work.setProjectSwitchBlocked').at(-1)?.args.blocked;
        await click(frame, '填入示例');
        const prompt = '保留快速试跑草稿 ' + width;
        await frame.locator('#prompt').fill(prompt);
        await visible(frame, '草稿已保存');
        await tab(frame, '用例与回归');
        const name = frame.getByRole('textbox', { name: '用例名称', exact: true });
        await name.waitFor();
        const title = '保留回归用例草稿 ' + width;
        await name.fill(title);
        await until(() => guard() === true);
        await dimensions(frame);
        await shot(engine.name() + '-merged-' + width);
        await tab(frame, '快速试跑');
        assert.equal(await frame.locator('#prompt').inputValue(), prompt);
        await until(() => guard() === true);
        await dimensions(frame);
        await tab(frame, '用例与回归');
        assert.equal(await name.inputValue(), title);
        await click(frame, '保存用例');
        await until(() => guard() === false);
        await click(frame, '测试设置');
        await drawer(frame);
        const budget = frame.getByRole('spinbutton', { name: '每月 Token 提醒额度', exact: true });
        await budget.fill('123');
        await until(() => guard() === true);
        await emit('visibility.changed', { visible: false });
        await frame.getByRole('dialog').waitFor({ state: 'hidden' });
        await emit('visibility.changed', { visible: true });
        await drawer(frame);
        assert.equal(await budget.inputValue(), '123');
        await until(() => guard() === true);
        await frame.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
        await until(() => guard() === false);
        await dimensions(frame);
      }
    });
    test('切换模式只轮询当前工作区，整页隐藏后两个模式停止读取', async (t) => {
      const { f, web } = combinedFixture();
      web.run.status = 'running';
      const { frame, emit } = await mounted(t, browser, f);
      const count = (prefix) => f.calls.filter((call) => call.method.startsWith(prefix)).length;
      await click(frame, '填入示例');
      await start(frame);
      await visible(frame, '运行中');
      await tab(frame, '用例与回归');
      await frame.getByRole('textbox', { name: '用例名称', exact: true }).waitFor();
      await wait(120);
      const trial = count('trial.runs.get'), webBefore = count('testing.reports.list');
      await wait(1250);
      assert.equal(count('trial.runs.get'), trial);
      assert.ok(count('testing.reports.list') > webBefore);
      await tab(frame, '快速试跑');
      await visible(frame, '运行中');
      await wait(120);
      const webHidden = count('testing.reports.list'), trialBefore = count('trial.runs.get');
      await wait(1250);
      assert.equal(count('testing.reports.list'), webHidden);
      assert.ok(count('trial.runs.get') > trialBefore);
      await emit('visibility.changed', { visible: false });
      await wait(120);
      const hidden = f.calls.length;
      await wait(1250);
      assert.equal(f.calls.length, hidden);
      assert.equal(f.starts, 1);
    });
    test('回归证据使用共享录屏播放器，切换模式和隐藏页面释放播放会话', async (t) => {
      const { f, web, handlers } = combinedFixture();
      for (const row of web.run.rows) row.hasVideo = true;
      const png = readFileSync(new URL('../ui/example/done.png', import.meta.url)).toString('base64');
      handlers['testing.replay.list'] = () => ({ videoStarted: 1000, items: [
        { seq: 1, title: '录屏步骤', status: 'passed', source: 'playwright', at: 4100, duration: 5000 },
      ] });
      handlers['testing.video.read'] = () => ({ total: 20000, token: 'web-recording', done: false, parts: [
        { time: 5100, data: png, complete: true },
        { time: 19000, data: png, complete: true },
      ] });
      handlers['testing.video.close'] = () => true;
      f.available.add('testing.video.read');
      f.available.add('testing.video.close');
      const { frame, emit } = await mounted(t, browser, f);
      const videoCalls = (method) => f.calls.filter((call) => call.method === method);
      await tab(frame, '用例与回归');
      await click(frame, '执行证据');
      await click(frame, '从此步播放视频');
      await frame.getByAltText('连续录屏画面').waitFor();
      assert.equal(videoCalls('testing.video.read')[0].args.offsetMs, 5100);
      assert.equal(await button(frame, '导出视频').count(), 0);
      await click(frame, '放大录屏');
      await drawer(frame, 800);
      await tab(frame, '快速试跑').catch(async () => {
        await click(frame.getByRole('dialog'), '返回回放');
        await tab(frame, '快速试跑');
      });
      await until(() => videoCalls('testing.video.close').length >= 1);
      const hiddenReads = videoCalls('testing.video.read').length;
      await wait(100);
      assert.equal(videoCalls('testing.video.read').length, hiddenReads);
      await tab(frame, '用例与回归');
      await frame.getByAltText('连续录屏画面').waitFor();
      const closed = videoCalls('testing.video.close').length;
      await emit('visibility.changed', { visible: false });
      await until(() => videoCalls('testing.video.close').length > closed);
      await frame.getByRole('dialog').waitFor({ state: 'hidden' });
      const pageHiddenReads = videoCalls('testing.video.read').length;
      await wait(100);
      assert.equal(videoCalls('testing.video.read').length, pageHiddenReads);
    });
    test('22 步回放定位失败和尺寸变化后当前步完整可见，窄窗口上下布局', async (t) => {
      const image =
        'data:image/png;base64,' + readFileSync(new URL('../ui/example/done.png', import.meta.url)).toString('base64');
      const items = Array.from({ length: 22 }, (_, i) => ({
        seq: i + 1,
        source: 'midscene',
        title: '检查待办列表',
        status: i === 18 ? 'failed' : 'passed',
        detail: '确认待办的内容',
        duration: 900,
        at: 1800000000000 + i * 1000,
        image: true,
      }));
      const f = fixture({
        status: 'failed',
        intercept(method) {
          if (method === 'trial.replay.list') return { items };
          if (method === 'trial.replay.image') return { data:image.split(',')[1], next:null };
        },
      });
      const { page, frame, shot } = await mounted(t, browser, f, { width: 1240, height: 815 });
      await click(frame, '填入示例');
      await start(frame);
      await visible(frame, '19 / 22');
      await frame.getByRole('img', { name: '检查待办列表', exact: true }).waitFor();
      const list = frame.getByRole('list', { name: '执行步骤' });
      async function checkStep() {
        await list.scrollIntoViewIfNeeded();
        await frame.waitForFunction(() => {
          const list = document.querySelector('article ol');
          const current = list?.querySelector('[aria-current="step"]');
          if (!current) return false;
          const step = current.getBoundingClientRect(),
            box = list.getBoundingClientRect();
          return (
            list.scrollTop > 0 &&
            step.top >= box.top - 1 &&
            step.bottom <= box.bottom + 1 &&
            box.bottom <= innerHeight + 1
          );
        });
        const areas = await frame.locator('.replay-workbench').evaluate((el) => {
          const stage = el.querySelector('.replay-stage').getBoundingClientRect();
          const report = el.querySelector('.replay-report').getBoundingClientRect();
          const picture = el.querySelector('.replay-picture').getBoundingClientRect();
          const controls = el.querySelector('[aria-label="播放控制"]').getBoundingClientRect();
          return { stacked: report.top >= stage.bottom, separate: picture.bottom <= controls.top + 1, pictureHeight: picture.height };
        });
        assert.ok(areas.separate, JSON.stringify(areas));
        assert.ok(areas.pictureHeight >= 100, JSON.stringify(areas));
        await dimensions(frame);
      }
      await checkStep();
      await shot(engine.name() + '-steps-19');
      await click(frame, '定位第 22 步 · 检查待办列表');
      await visible(frame, '22 / 22');
      assert.equal(await button(frame, '定位第 22 步 · 检查待办列表').getAttribute('aria-pressed'), 'true');
      await list.evaluate((el) => {
        el.scrollTop = 0;
      });
      await click(frame, '定位失败');
      await checkStep();
      await frame.getByRole('slider').press('End');
      await visible(frame, '22 / 22');
      for (const [width, height] of [
        [920, 640],
        [320, 568],
      ]) {
        await page.setViewportSize({ width, height });
        await checkStep();
      }
      await click(frame, '放大截图');
      const preview = frame.getByRole('dialog', { name: /第 22 步/ });
      const imageInPreview = preview.getByRole('img');
      await imageInPreview.waitFor();
      assert.ok((await imageInPreview.boundingBox()).width <= 320);
      await click(preview, '原始尺寸');
      assert.equal((await imageInPreview.boundingBox()).width, 960);
      await dimensions(frame);
      await click(preview, '适应窗口');
      assert.ok((await imageInPreview.boundingBox()).width <= 320);
      await shot(engine.name() + '-screenshot-narrow');
      await click(preview, '退出放大');
      await visible(frame, '22 / 22');
      await checkStep();
      await click(frame, '未保存视频');
      await frame.getByRole('combobox', { name: '连续录屏' }).waitFor();
      assert.doesNotMatch(await frame.locator('body').innerText(), /ffmpeg/i);
      assert.equal(
        f.calls.some(({ method }) => method === 'trial.video.read'),
        false,
      );
    });
    test('实时试跑结束时保持放大的截图，退出后能定位失败步骤', async (t) => {
      const image = 'data:image/png;base64,' + readFileSync(new URL('../ui/example/type.png', import.meta.url)).toString('base64');
      const items = [{ seq: 1, source: 'midscene', title: '填写待办', status: 'passed', image: true }];
      const f = fixture({
        slow: true,
        intercept(method) {
          if (method === 'trial.replay.list') return { items: structuredClone(items) };
          if (method === 'trial.replay.image') return { data:image.split(',')[1], next:null };
        },
      });
      const { frame } = await mounted(t, browser, f);
      await click(frame, '填入示例');
      await start(frame);
      await visible(frame, '1 / 1');
      await click(frame, '放大截图');
      const preview = frame.getByRole('dialog', { name: '第 1 步 · 填写待办' });
      await preview.getByRole('img').waitFor();
      items.push({ seq: 2, source: 'midscene', title: '提交待办', status: 'failed' });
      const run = f.runs.get('trial-run-1');
      run.status = run.rows[0].status = 'failed';
      await frame.locator('article').getByText('分析失败', { exact: true }).waitFor();
      assert.ok(await preview.getByRole('img').isVisible());
      await click(preview, '退出放大');
      await visible(frame, '2 / 2');
      await visible(frame, '此步没有截图');
      await click(frame, '上一步');
      await visible(frame, '1 / 2');
      await click(frame, '定位失败');
      await visible(frame, '2 / 2');
    });
    test('视频使用插件内播放器，缺少步骤仍可播放，按步骤跳转使用录屏时间', async (t) => {
      const f = fixture({
        intercept(method, args) {
          if (method === 'trial.runs.get') {
            const run = f.runs.get(args.runId);
            if (run) run.rows[0].hasVideo = true;
          }
          if (method === 'trial.replay.list') {
            if (broken) throw Error('缺少步骤索引');
            return { videoStarted: 1000, items: [{ seq: 2, title: '输入待办', status: 'passed', at: 2730 }] };
          }
        },
      });
      let broken = true;
      const { page, frame, shot } = await mounted(t, browser, f);
      await click(frame, '填入示例');
      await start(frame);
      await button(frame, '重读步骤').waitFor();
      await click(frame, '播放视频');
      await frame.getByAltText('连续录屏画面').waitFor();
      await click(frame, '放大录屏');
      const dialog = frame.getByRole('dialog', { name:'连续录屏' });
      await dialog.waitFor();
      assert.equal(await dialog.getAttribute('data-panel-surface'), 'drawer');
      await drawer(frame, 800);
      await click(dialog, '退出放大');
      await click(frame, '关闭录屏');
      broken = false;
      await click(frame, '重读步骤');
      await click(frame, '从此步播放视频');
      await frame.getByAltText('连续录屏画面').waitFor();
      const videos = f.calls.filter((c) => c.method === 'trial.video.read').map((c) => c.args);
      const ref = { runId: 'trial-run-1', rowId: 'row-trial-run-1' };
      assert.deepEqual(videos.map(({runId, rowId, seq, offsetMs}) => ({runId, rowId, seq, offsetMs})), [
        { ...ref, seq: 1, offsetMs: 0 },
        { ...ref, seq: 2, offsetMs: 1730 },
      ]);
      assert.equal(
        f.calls.some(({ method }) => method === 'trial.replay.image'),
        false,
      );
      await page.setViewportSize({ width: 320, height: 740 });
      await click(frame, '导出视频');
      await click(frame, '关联目录');
      const directory = frame.getByRole('combobox', { name: '导出目录' });
      await directory.getByText('/exports', { exact: true }).first().waitFor();
      assert.ok((await directory.boundingBox()).width > 130);
      await dimensions(frame);
      await shot(engine.name() + '-video-export-narrow');
      await click(frame, '保存 WebM');
      await visible(frame, '已导出 recording.webm');
    });
    test('录屏已关闭时可从旧视频修复播放环境，修复后重试不改变录屏设置', async (t) => {
      const f = fixture({
        intercept(method, args) {
          if (method === 'trial.runs.get') {
            const run = f.runs.get(args.runId);
            if (run) run.rows[0].hasVideo = true;
          }
          if (method === 'trial.video.read' && !f.runtime.browsers.recording)
            throw Error('无法读取视频，请在运行环境中重新准备 Chromium。');
        },
      });
      const { frame } = await mounted(t, browser, f);
      await click(frame, '填入示例');
      await start(frame);
      await button(frame, '播放视频').waitFor();
      f.runtime.browsers.recording = false;
      await click(frame, '播放视频');
      await click(frame, '检查运行环境');
      await visible(frame, '准备 Chromium 后即可回看已保存的视频。此操作不更改录屏设置。');
      await click(frame, '准备 Chromium');
      await visible(frame, '已完成安装');
      await click(frame, '完成');
      await click(frame, '重试播放');
      await frame.getByAltText('连续录屏画面').waitFor();
      assert.equal(f.video, 'off');
      assert.equal(f.calls.some(({ method }) => method === 'trial.video.set'), false);
      assert.equal(f.starts, 1);
    });
    test('录屏关闭时无需额外组件，开启后缺少录制能力只提示准备 Chromium', async (t) => {
      let video = 'off',
        cancel = true;
      const f = fixture({
        intercept(method, args) {
          if (method === 'trial.assets.list') return { revision: '1', video, selected: f.selected };
          if (method === 'trial.video.set') {
            if (cancel) return { canceled: true };
            video = args.video;
            return true;
          }
        },
      });
      f.runtime.browsers.recording = false;
      const { frame, shot } = await mounted(t, browser, f, { width: 320, height: 780, theme: engine === webkit ? 'dark' : 'light' });
      await click(frame, '运行环境');
      const select = frame.getByRole('combobox', { name: '连续录屏' });
      await select.waitFor();
      const components = frame.getByRole('list', { name: '运行组件' });
      const names = () => components.locator('li > span:first-child').allTextContents();
      assert.deepEqual(await names(), ['Node.js', 'Playwright', 'Midscene', 'Chromium']);
      assert.equal(await button(frame, '准备 Chromium').count(), 0);
      for (const choice of ['全部保留', '仅保留失败']) {
        await select.getByText('关闭', { exact: true }).first().waitFor();
        await select.click();
        await frame.getByRole('option', { name: choice }).click();
        if (cancel) {
          await visible(frame, '已取消操作。');
          cancel = false;
        }
      }
      await button(frame, '准备 Chromium').waitFor();
      assert.doesNotMatch(await frame.locator('body').innerText(), /ffmpeg/i);
      await dimensions(frame);
      await shot(engine.name() + '-recording-missing');
      await select.click();
      await frame.getByRole('option', { name: '关闭' }).click();
      await button(frame, '准备 Chromium').waitFor({ state: 'hidden' });
      assert.equal(f.calls.filter(({ method }) => method === 'trial.runtime.ensure').length, 0);
      await select.click();
      await frame.getByRole('option', { name: '仅保留失败' }).click();
      await click(frame, '准备 Chromium');
      await visible(frame, '已完成安装');
      await button(frame, '准备 Chromium').waitFor({ state: 'hidden' });
      assert.deepEqual(await names(), ['Node.js', 'Playwright', 'Midscene', 'Chromium']);
      assert.doesNotMatch(await frame.locator('body').innerText(), /ffmpeg/i);
      assert.equal(f.calls.filter(({ method }) => method === 'trial.runtime.ensure').length, 1);
      assert.equal(video, 'failed');
      assert.equal(f.runtime.browsers.recording, true);
      assert.equal(f.starts, 0);
    });
    test('另一页新建任务时关闭旧导出确认，避免保存与预览不同的内容', async (t) => {
      const f = fixture();
      const first = await mounted(t, browser, f);
      await click(first.frame, '填入示例');
      await visible(first.frame, '草稿已保存');
      await tab(first.frame, /脚本草稿/);
      await tab(first.frame, 'Midscene YAML');
      await visible(first.frame, '草稿已保存');
      const second = await mounted(t, browser, f);
      await click(first.frame, '导出');
      assert.match(await first.frame.locator('#exportContent').inputValue(), /aiAssert/);
      await click(second.frame, '新建试跑');
      await click(second.frame, '新建试跑');
      await first.frame.getByRole('dialog').waitFor({ state: 'hidden' });
      assert.equal(await first.frame.locator('#prompt').inputValue(), '');
      assert.equal(f.exported, null);
      assert.equal(f.starts, 0);
    });
    test('收起导航、查找和预览用例不会替换草稿，小窗口仍可操作表单底部', async (t) => {
      const asset = {
        id: 'weekly',
        name: '周报回归',
        url: 'https://example.com/weekly',
        mode: 'script',
        steps: '添加周报',
        expected: '显示周报',
        script: sampleCode,
      };
      const f = fixture({
        cases: [asset, { ...asset, id: 'todo', name: '待办回归', url: 'https://example.com/todo' }],
      });
      const { frame, page, shot } = await mounted(t, browser, f, { width: 1320, height: 820 });
      await click(frame, '填入示例');
      await visible(frame, '草稿已保存');
      await frame.getByRole('region', { name: '步骤回放' }).getByRole('img').first().waitFor();
      await shot(engine.name() + '-collection');
      const original = await frame.locator('#prompt').inputValue();
      const search = frame.getByRole('textbox', { name: '搜索用例或网址' });
      await search.fill('WEEKLY');
      assert.equal(await frame.getByRole('button', { name: /待办回归/ }).count(), 0);
      const item = frame.getByRole('button', { name: /周报回归/ });
      await item.press('Enter');
      await button(frame, '打开副本').waitFor();
      await page.keyboard.press('Escape');
      await frame.getByRole('dialog').waitFor({ state: 'hidden' });
      assert.equal(await frame.locator('#prompt').inputValue(), original);
      await click(frame, '收起测试导航');
      await search.waitFor({ state: 'hidden' });
      await button(frame, '我的用例').waitFor();
      await click(frame, '展开测试导航');
      assert.equal(await search.inputValue(), 'WEEKLY');
      await click(frame, '清空搜索');
      await search.fill('待办');
      await frame.getByRole('button', { name: /待办回归/ }).waitFor();
      await page.setViewportSize({ width: 320, height: 568 });
      await tab(frame, '任务');
      await dimensions(frame);
      const settings = frame.getByRole('button', { name: /测试模型/ });
      await settings.scrollIntoViewIfNeeded();
      const model = await settings.boundingBox();
      const run = await button(frame, '核对试跑').boundingBox();
      assert.ok(model && run && model.y + model.height <= run.y && run.y + run.height <= 568);
      await settings.click();
      await click(frame, '完成');
      assert.equal(await frame.locator('#prompt').inputValue(), original);
      assert.equal(f.starts, 0);
    });
    test('空白工作区、示例播放、纯文字、窄屏、主题与输入法', async (t) => {
      const f = fixture();
      const { page, frame, shot } = await mounted(t, browser, f, { height: 823, width: 1200 });
      await frame.getByRole('region', { name: '步骤回放' }).getByRole('img').first().waitFor();
      await dimensions(frame);
      await frame.evaluate(() => document.fonts.ready);
      await shot(engine.name() + '-cover');
      await click(frame, '下一步');
      await visible(frame, '2 / 4');
      await click(frame, '播放');
      await click(frame, '暂停');
      await frame.getByRole('slider').press('End');
      await visible(frame, '4 / 4');
      const thumbnail = await frame.locator('.replay-picture img').boundingBox();
      await click(frame, '放大截图');
      const preview = frame.getByRole('dialog', { name: /第 4 步/ });
      await preview.waitFor();
      await drawer(frame, 800);
      assert.deepEqual(await preview.boundingBox(), { x: page.viewportSize().width - 800, y: 0, width: 800, height: 823 });
      assert.ok((await preview.getByRole('img').boundingBox()).width > thumbnail.width);
      await shot(engine.name() + '-screenshot-expanded');
      await page.keyboard.press('Escape');
      await frame.locator('[aria-label="放大截图"]:focus').waitFor();
      await visible(frame, '4 / 4');
      await frame.getByRole('combobox', { name: '回放示例' }).click();
      await frame.getByRole('option', { name: '本机 · 文字回放' }).click();
      await visible(frame, '按步骤顺序播放');
      await click(frame, '上一步');
      await click(frame, '定位失败');
      await visible(frame, '3 / 3');
      assert.equal(f.calls.filter((c) => /trial\.(runs|replay|drafts)/.test(c.method)).length, 0);
      await page.setViewportSize({ width: 360, height: 810 });
      await tab(frame, '任务');
      await click(frame, '填入示例');
      await dimensions(frame);
      await visible(frame, '草稿已保存');
      const box = await button(frame, '核对试跑').boundingBox();
      assert.ok(box && box.y + box.height <= 810);
      const input = frame.locator('#prompt');
      await input.focus();
      await input.dispatchEvent('compositionstart', { data: '准备' });
      await input.press('Control+Enter');
      assert.equal(await frame.getByRole('dialog').count(), 0);
      await input.dispatchEvent('compositionend', { data: '准备' });
      await input.press('Control+Enter');
      await visible(frame, '核对 AI 试跑');
      await dimensions(frame);
      await page.keyboard.press('Escape');
      await frame.getByRole('dialog').waitFor({ state: 'hidden' });
      assert.equal(f.starts, 0);
      assert.equal(f.modelCalls, 0);
      await frame.locator('#prompt:focus').waitFor();
      await page.keyboard.press('Tab');
      assert.equal(await frame.evaluate(() => document.activeElement.id), 'outcome');
      await shot(engine.name() + '-mobile');
    });
    test('AI 试跑、脚本复跑、改错断言、失败定位、脱敏预览、历史对照、修正复跑', async (t) => {
      const f = fixture();
      const { frame, shot } = await mounted(t, browser, f, { theme: 'dark', width: 1240, height: 860 });
      await click(frame, '填入示例');
      await start(frame);
      await visible(frame, 'AI 试跑通过，V1 待复跑');
      await tab(frame, /脚本草稿/);
      await frame.locator('#scriptBody').waitFor();
      assert.equal(await frame.locator('#scriptBody').inputValue(), sampleCode);
      await click(frame, '复跑脚本');
      await visible(frame, '核对脚本复跑');
      assert.equal(await button(frame, '确认复跑').isDisabled(), true);
      await frame.getByRole('checkbox').click();
      await click(frame, '确认复跑');
      await visible(frame, 'AI 试跑通过，V1 复跑通过');
      assert.equal(f.modelCalls, 3);
      assert.equal(f.starts, 2);
      await tab(frame, /脚本草稿/);
      await shot(engine.name() + '-script');
      await frame.locator('#scriptBody').fill(sampleCode.replace("hasText: '准备周报'", "hasText: '错误断言'"));
      await visible(frame, 'V2 待复跑');
      await click(frame, '复跑脚本');
      await frame.getByRole('checkbox').click();
      await click(frame, '确认复跑');
      await visible(frame, '定位失败');
      await click(frame, '定位失败');
      await visible(frame, '3 / 3');
      await click(frame, '分析失败');
      const text = await frame.getByRole('textbox', { name: '脱敏失败摘要' }).inputValue();
      assert.doesNotMatch(text, /准备周报|127\.0|错误断言|实际结果与预期/);
      assert.match(text, /第 3 步/);
      assert.equal(f.task, null);
      await click(frame, '打开聊天草稿');
      await frame.waitForFunction(() => !document.querySelector('[role=dialog]'));
      await click(frame, '对照');
      await frame
        .getByRole('button', { name: /AI 试跑.*通过|通过.*AI 试跑/ })
        .first()
        .click();
      await visible(frame, '执行对照');
      await drawer(frame, 800);
      await dimensions(frame);
      await click(frame, '关闭');
      await tab(frame, /脚本草稿/);
      await frame.locator('#scriptBody').fill(sampleCode);
      await visible(frame, 'V3 待复跑');
      await click(frame, '复跑脚本');
      await frame.getByRole('checkbox').click();
      await click(frame, '确认复跑');
      await visible(frame, 'AI 试跑通过，V3 复跑通过');
      await click(frame, '运行历史');
      await frame.getByRole('button', { name: /脚本复跑 V1/ }).click();
      await visible(frame, '历史记录 · 只读');
      await click(frame, '返回当前任务');
      await click(frame, '展开任务设置');
      await frame.locator('#outcome').fill('其他条件');
      await tab(frame, /脚本草稿/);
      assert.equal(await button(frame, '复跑脚本').isDisabled(), true);
      assert.equal(f.modelCalls, 3);
      assert.equal(f.starts, 4);
      assert.deepEqual(f.task, { command: 'diagnose', destination: 'workbench', input: text });
    });
    test('保存副本、重新打开、导出与模型配置，关闭聊天入口不影响脚本工作区', async (t) => {
      const f = fixture();
      const { frame, emit } = await mounted(t, browser, f);
      await click(frame, '带入消息');
      await click(frame, '读取所选消息');
      await visible(frame, '采用草稿');
      await click(frame, '采用草稿');
      assert.match(await frame.locator('#prompt').inputValue(), /准备周报/);
      await start(frame);
      await visible(frame, 'AI 试跑通过，V1 待复跑');
      f.available.delete('work.openTask');
      f.available.delete('testing.drafts.importSelection');
      await emit('host.methodsChanged', [...f.available]);
      await click(frame, '展开任务设置');
      await visible(frame, '粘贴需求');
      await tab(frame, /脚本草稿/);
      await click(frame, '另存用例');
      await drawer(frame);
      await frame.locator('#saveName').fill('周报回归');
      await click(frame, '确认另存');
      await visible(frame, '已另存为新用例「周报回归」。');
      await click(frame, '导出');
      await visible(frame, '周报回归.spec.ts');
      await click(frame, '关联目录');
      await click(frame, '保存文件');
      await visible(frame, '已导出测试文件。');
      assert.match(f.exported.text, /await page.goto/);
      await tab(frame, 'Midscene YAML');
      await visible(frame, '未复跑');
      await click(frame, '导出');
      await frame.getByRole('combobox', { name:'导出目录' }).click();
      await frame.getByRole('option', { name:'/exports' }).click();
      await click(frame, '保存文件');
      await visible(frame, '已导出测试文件。');
      assert.match(f.exported.text, /aiAssert/);
      await click(frame, '新建试跑');
      await click(frame, '新建试跑');
      await click(frame, '我的用例');
      await frame.getByRole('button', { name: /周报回归/ }).click();
      await click(frame, '打开副本');
      assert.equal(await frame.locator('#scriptBody').inputValue(), sampleCode);
      assert.equal(f.starts, 1);
      await click(frame, '运行环境');
      await visible(frame, 'Midscene 测试模型');
      await frame.getByLabel('模型服务地址').waitFor();
      await click(frame, '完成');
      assert.equal(f.starts, 1);
    });
    test('任务设置直接选 Pi 和极高推理，取消或重选同一值不写入，失效时可刷新并切换', async (t) => {
      const model = 'minimax-cn/MiniMax-M3.1-Flash';
      const id = 'work/pi/' + model;
      const pi = { id, agent: 'pi', model, label: 'Pi · MiniMax-M3.1-Flash · MiniMax (China)', efforts: ['high', 'xhigh'] };
      const f = fixture({ selected: '', providers: [], workModels: [pi] });
      f.available.add('model.pick');
      const picks = [null, 'xhigh', 'xhigh', null, 'high'];
      f.intercept = (method) => {
        if (method !== 'model.pick') return;
        const effort = picks.shift();
        return effort ? { agent: 'pi', model, effort } : null;
      };
      const { frame, shot } = await mounted(t, browser, f, { width: 320, height: 670 });
      const picker = frame.locator('#task-model');
      const writes = () => f.calls.filter((call) => call.method === 'trial.models.select');
      await picker.getByText('选择智能体与模型').waitFor();
      await picker.click();
      await frame.locator('#task-model:enabled').waitFor();
      assert.equal(writes().length, 0);
      await picker.click();
      await visible(frame, '推理强度 极高');
      assert.equal(await picker.getAttribute('title'), pi.label);
      assert.deepEqual(writes().map((call) => call.args.id), [id + '#effort=xhigh']);
      assert.equal(await frame.getByRole('dialog').count(), 0);
      await dimensions(frame);
      await shot('task-model-narrow-' + engine.name());
      await picker.click();
      await picker.click();
      await frame.locator('#task-model:enabled').waitFor();
      assert.equal(writes().length, 1);
      assert.equal(f.calls.filter((call) => call.method === 'model.pick').at(-1).args.effort, 'xhigh');
      await click(frame, '运行环境');
      f.workModels = [];
      await click(frame, '刷新状态');
      await frame.getByText(/暂无可用于试跑的视觉模型/).waitFor();
      assert.equal(f.calls.filter((call) => call.method === 'model.list').at(-1).args.refresh, true);
      assert.equal(await button(frame, '智能体与模型').isDisabled(), true);
      await click(frame, '完成');
      await visible(frame, '原模型或推理强度已不可用，请重新选择。');
      await click(frame, '填入示例');
      await click(frame, '核对试跑');
      await visible(frame, 'Midscene 测试模型');
      assert.equal(f.calls.some((call) => call.method === 'trial.runs.preview'), false);
      f.workModels = [{ ...pi, efforts: ['high'] }];
      await click(frame, '刷新状态');
      await frame.locator('#work-vision:enabled').waitFor();
      await click(frame, '完成');
      await picker.click();
      await visible(frame, '推理强度 高');
      assert.equal(f.calls.filter((call) => call.method === 'model.pick').at(-1).args.effort, undefined);
      assert.equal(writes().length, 2);
      assert.equal(f.selected, 'provider-2:' + id + '#effort=high');
      assert.equal(f.modelCalls + f.starts, 0);
    });
    test('窄屏长名称、取消及推理强度回显，切回自定义不触发试跑', async (t) => {
      const f = fixture();
      f.available.add('model.pick');
      const model = f.workModels[0];
      model.label += ' · ' + 'VeryLongName'.repeat(14);
      const answers = [null, 'high', 'low', 'high', null];
      f.intercept = (method, args) => {
        if (method !== 'model.pick') return;
        assert.ok(args.anchor.width > 100 && args.anchor.height > 10 && args.anchor.x >= 0);
        const effort = answers.shift();
        return effort ? { agent: model.agent, model: model.model, effort } : null;
      };
      const { frame, shot } = await mounted(t, browser, f, { width: 360, height: 780, theme: 'dark' });
      await click(frame, '运行环境');
      await tab(frame, 'Work 模型');
      const picker = button(frame, '智能体与模型');
      await picker.click();
      await click(frame, '完成');
      await click(frame, '运行环境');
      await tab(frame, 'Work 模型');
      await picker.click();
      await button(frame, '应用模型').waitFor();
      await dimensions(frame);
      await shot('model-picker-narrow-' + engine.name());
      await picker.click();
      await click(frame, '取消更改');
      assert.equal(f.selected, 'mock:Local Vision');
      await picker.click();
      await click(frame, '应用模型');
      await click(frame, '完成');
      assert.equal(f.selected, 'provider-1:work/codex/gpt-5#effort=high');
      await click(frame, '运行环境');
      assert.equal(await picker.getAttribute('title'), model.label);
      await visible(frame, '推理强度 高');
      await picker.click();
      await tab(frame, '自定义');
      const last = f.calls.filter((c) => c.method === 'model.pick').at(-1).args;
      assert.deepEqual([last.agent, last.model, last.effort], ['codex', 'gpt-5', 'high']);
      await frame.getByRole('combobox', { name: '本次服务已配置的模型' }).click();
      await frame.getByRole('option', { name: 'Local Vision' }).click();
      await visible(frame, 'Local Vision');
      await frame.getByLabel('模型服务地址').waitFor();
      await click(frame, '完成');
      assert.equal(f.selected, 'mock:Local Vision');
      await frame.locator('#task-model').getByText('Local Vision').waitFor();
      answers.push('high');
      await frame.locator('#task-model').click();
      await visible(frame, '推理强度 高');
      assert.equal(f.selected, 'provider-1:work/codex/gpt-5#effort=high');
      assert.equal(f.providers.length, 2);
      assert.equal(f.modelCalls + f.starts, 0);
    });
    test('只有公开目录时仍可从同一位置选择 Work 模型', async (t) => {
      const f = fixture();
      const { frame } = await mounted(t, browser, f);
      await click(frame, '运行环境');
      await tab(frame, 'Work 模型');
      await frame.getByRole('combobox', { name: '智能体与模型' }).click();
      await frame.getByRole('option', { name: /GPT-5/ }).click();
      await click(frame, '应用模型');
      await click(frame, '完成');
      assert.equal(f.selected, 'provider-1:work/codex/gpt-5');
    });
    test('未提供 Work 试跑模型时说明原因，手填入口仍然可用', async (t) => {
      const f = fixture();
      f.available.delete('model.list');
      const { frame } = await mounted(t, browser, f);
      await click(frame, '运行环境');
      await frame.getByLabel('模型服务地址').fill('http://127.0.0.1:11234/v1');
      await frame.getByLabel('模型 ID').fill('qwen3-vl');
      await frame.getByLabel('API 密钥').fill('private-fixture');
      assert.equal(await frame.getByRole('tab', { name: 'Work 模型' }).count(), 0);
      await click(frame, '应用自定义模型');
      await visible(frame, 'qwen3-vl');
      assert.equal(await frame.getByLabel('API 密钥').inputValue(), '');
      await click(frame, '完成');
      assert.equal(f.calls.filter((row) => row.method === 'trial.models.custom').length, 1);
      assert.doesNotMatch(JSON.stringify([...f.storage]), /private-fixture/);
    });
    test('无测试接口时仍可本机另存、预览和导出文本，输入冲突不会提交', async (t) => {
      const f = fixture({ available: new Set(methods.filter((m) => m !== 'plugin.request')) });
      const { frame, shot } = await mounted(t, browser, f, { width: 360, height: 780, theme: 'dark' });
      await frame.locator('#address').fill('https://u:p@invalid.org');
      await click(frame, '预览试跑');
      await frame
        .getByText(/不含账号密码/)
        .first()
        .waitFor();
      await frame.locator('#address').fill('http://127.0.0.1/');
      await frame.locator('#prompt').fill('打开 https://example.com，点击提交，验证出现成功');
      await frame.getByText(/两个入口/).waitFor();
      await frame.locator('#address').fill('');
      await click(frame, '预览试跑');
      await visible(frame, '点击提交');
      await click(frame, '返回编辑');
      await tab(frame, '脚本');
      await tab(frame, 'Midscene YAML');
      await click(frame, '另存用例');
      await drawer(frame);
      await click(frame, '确认另存');
      await visible(frame, '已另存为新用例「点击提交」。');
      await click(frame, '导出');
      await dimensions(frame);
      await shot(engine.name() + '-mobile-export');
      assert.match(await frame.locator('#exportContent').inputValue(), /aiAssert/);
      assert.equal(
        f.calls.some((c) => c.method.startsWith('trial.')),
        false,
      );
    });
    test('过期、跨项目和网址冲突的消息不能替换草稿，文件选择取消不改内容', async (t) => {
      const f = fixture();
      const { frame } = await mounted(t, browser, f);
      await click(frame, '填入示例');
      const prompt = await frame.locator('#prompt').inputValue();
      f.intercept = async (method) =>
        method === 'testing.drafts.importSelection'
          ? { text: '打开 http://127.0.0.1:4173/，进入页面', workspaceId: 'another' }
          : undefined;
      await click(frame, '带入消息');
      await click(frame, '读取所选消息');
      await frame.getByText(/不属于当前项目/).waitFor();
      assert.equal(await button(frame, '采用草稿').count(), 0);
      f.intercept = undefined;
      f.selection = '打开 https://wrong.invalid/，点击按钮';
      await click(frame, '读取所选消息');
      await frame.getByText(/与当前任务不同/).waitFor();
      assert.ok(await button(frame, '采用草稿').isDisabled());
      await click(frame, '取消');
      assert.equal(await frame.locator('#prompt').inputValue(), prompt);
      assert.equal(f.starts, 0);
      await tab(frame, /脚本草稿/);
      await tab(frame, 'Midscene YAML');
      const original = await frame.locator('#scriptBody').inputValue();
      f.cancelDirectory = true;
      await click(frame, '导出');
      await click(frame, '关联目录');
      assert.ok(await button(frame, '保存文件').isDisabled());
      assert.equal(f.exported, null);
      await click(frame, '取消');
      assert.equal(await frame.locator('#scriptBody').inputValue(), original);
      assert.equal(f.starts, 0);
    });
    test('缺图、用量未知、脚本恢复失败和本机权限拒绝均有可用的恢复操作', async (t) => {
      const f = fixture({ noDraft: true });
      f.intercept = async (method, args) => {
        if (method === 'trial.replay.list')
          return {
            items: [{ seq: 1, source: 'midscene', title: '已记录步骤', status: 'passed', image: true }],
            total: 1,
          };
        if (method === 'trial.replay.image') throw Error('已清理图片');
        if (method === 'trial.runs.get') {
          const run = structuredClone(f.runs.get(args.runId));
          run.rows[0].tokens = 0;
          run.tokens = 0;
          return run;
        }
      };
      const { frame } = await mounted(t, browser, f, { width: 920, height: 656 });
      await click(frame, '填入示例');
      await start(frame);
      await visible(frame, '截图不可用，仍可查看执行步骤。');
      await frame.getByText(/^用量未知(?: · 重规划 \d+ 次)?$/).waitFor();
      await visible(frame, '已记录步骤');
      await tab(frame, /脚本草稿/);
      await click(frame, '重新读取');
      await click(frame, '手动补写');
      await frame.locator('#scriptBody').fill("await page.getByRole('textbox').fill('准备周报')");
      await frame.locator('#checkText').fill('准备周报');
      await click(frame, '补入断言');
      assert.match(await frame.locator('#scriptBody').inputValue(), /await expect/);
      assert.equal(f.starts, 1);
      f.denied = true;
      await click(frame, '复跑脚本');
      await visible(frame, '尚未统一授权网页试跑');
      assert.equal(f.starts, 1);
      assert.match(await frame.locator('#scriptBody').inputValue(), /准备周报/);
      f.denied = false;
      await click(frame, '运行环境');
      await click(frame, '刷新状态');
      await visible(frame, 'Midscene 测试模型');
      await click(frame, '完成');
      assert.equal(f.starts, 1);
    });
    test('侧栏读取、停用整页按钮与停止，隐藏的整页暂停轮询', async (t) => {
      const f = fixture({ slow: true });
      const main = await mounted(t, browser, f);
      const frame = main.frame;
      await click(frame, '填入示例');
      await start(frame);
      await visible(frame, '运行中');
      await main.emit('visibility.changed', { visible: false });
      await wait(100);
      const before = f.calls.length;
      await wait(1100);
      assert.equal(f.calls.length, before);
      const panel = await mounted(t, browser, f, { surface: 'panel', width: 328, height: 620, theme: 'dark' });
      await visible(panel.frame, '正在填写待办事项');
      await dimensions(panel.frame);
      await panel.shot(engine.name() + '-panel');
      await click(panel.frame, '打开整页');
      assert.equal(f.opened, true);
      await panel.emit(
        'host.methodsChanged',
        methods.filter((x) => x !== 'work.openPage'),
      );
      await button(panel.frame, '打开整页').waitFor({ state: 'hidden' });
      await click(panel.frame, '停止');
      await visible(panel.frame, '已取消');
      await main.emit('visibility.changed', { visible: true });
      await visible(frame, '已取消');
      assert.equal(f.starts, 1);
      assert.equal(f.calls.filter((c) => c.method === 'trial.drafts.generated').length, 0);
    });
  });
}
