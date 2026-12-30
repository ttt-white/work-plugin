import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, webkit } from 'playwright';
import { fixture, methods, sampleCode } from './fixture.mjs';
import { sandbox } from './sandbox.mjs';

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
for (const engine of [chromium, webkit]) {
  describe(engine.name() + ' · Work 安装包', () => {
    let browser;
    before(async () => {
      browser = await engine.launch();
    });
    after(async () => {
      await browser?.close();
    });
    test('22 步回放仅滚动列表，定位失败和尺寸变化后当前步仍完整可见', async (t) => {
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
          if (method === 'testing.replay.list') return { items };
          if (method === 'testing.replay.image') return image;
        },
      });
      const { page, frame, shot } = await mounted(t, browser, f, { width: 1240, height: 815 });
      await click(frame, '填入示例');
      await start(frame);
      await visible(frame, '19 / 22');
      await frame.locator('article img').waitFor();
      const list = frame.getByRole('list', { name: '执行步骤' });
      async function checkStep() {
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
        assert.equal(await frame.locator('article').evaluate((el) => el.scrollTop), 0);
        await dimensions(frame);
      }
      await checkStep();
      await shot(engine.name() + '-steps-19');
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
      await click(frame, '未保存视频');
      await frame.getByText(/当前 Work 未提供录屏设置/).waitFor();
      assert.equal(
        f.calls.some(({ method }) => method === 'testing.replay.openVideo'),
        false,
      );
    });
    test('视频使用独立的宿主播放器，缺少步骤仍可播放，按步骤跳转使用录屏时间', async (t) => {
      const f = fixture({
        intercept(method, args) {
          if (method === 'testing.runs.get') {
            const run = f.runs.get(args.runId);
            if (run) run.rows[0].hasVideo = true;
          }
          if (method === 'testing.replay.list') {
            if (broken) throw Error('缺少步骤索引');
            return { videoStarted: 1000, items: [{ seq: 2, title: '输入待办', status: 'passed', at: 2730 }] };
          }
        },
      });
      let broken = true;
      const { frame } = await mounted(t, browser, f);
      await click(frame, '填入示例');
      await start(frame);
      await button(frame, '重读步骤').waitFor();
      await click(frame, '播放视频');
      broken = false;
      await click(frame, '重读步骤');
      await click(frame, '从此步播放视频');
      const videos = f.calls.filter((c) => c.method === 'testing.replay.openVideo').map((c) => c.args);
      const ref = { runId: 'trial-run-1', rowId: 'row-trial-run-1' };
      assert.deepEqual(videos, [
        { ...ref, seq: 1, offsetMs: 0 },
        { ...ref, seq: 2, offsetMs: 1730 },
      ]);
      assert.equal(
        f.calls.some(({ method }) => method === 'testing.replay.image'),
        false,
      );
    });
    test('取消录屏设置保留原策略，开启后可单独准备 FFmpeg', async (t) => {
      let video = 'off',
        cancel = true;
      const f = fixture({
        intercept(method, args) {
          if (method === 'testing.assets.list') return { revision: '1', video, selected: f.selected };
          if (method === 'testing.trial.setVideo') {
            if (cancel) return { canceled: true };
            video = args.video;
            return true;
          }
        },
      });
      f.available.add('testing.trial.setVideo');
      const { frame } = await mounted(t, browser, f);
      await click(frame, '运行环境');
      const select = frame.getByRole('combobox', { name: '连续录屏' });
      for (const choice of ['全部保留', '仅保留失败']) {
        await select.getByText('关闭', { exact: true }).first().waitFor();
        await select.click();
        await frame.getByRole('option', { name: choice }).click();
        if (cancel) {
          await visible(frame, '已取消操作。');
          cancel = false;
        }
      }
      await click(frame, '准备 FFmpeg');
      await visible(frame, '已完成安装');
      assert.equal(video, 'failed');
      assert.equal(f.runtime.browsers.ffmpeg, true);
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
      await click(frame, '放大截图');
      await frame.getByRole('dialog').waitFor();
      await page.keyboard.press('Escape');
      await frame.getByRole('combobox', { name: '回放示例' }).click();
      await frame.getByRole('option', { name: '本机 · 文字回放' }).click();
      await visible(frame, '按步骤顺序播放');
      await click(frame, '上一步');
      await click(frame, '定位失败');
      await visible(frame, '3 / 3');
      assert.equal(f.calls.filter((c) => /testing\.(runs|replay|drafts)/.test(c.method)).length, 0);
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
      await input.focus();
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
      await visible(frame, '粘贴需求');
      await tab(frame, /脚本草稿/);
      await click(frame, '另存用例');
      await frame.locator('#saveName').fill('周报回归');
      await click(frame, '确认另存');
      await visible(frame, '已另存为新用例「周报回归」。');
      await click(frame, '导出');
      await visible(frame, '周报回归.spec.ts');
      await click(frame, '选择保存位置');
      await visible(frame, '已导出测试文件。');
      assert.match(f.exported.text, /await page.goto/);
      await tab(frame, 'Midscene YAML');
      await visible(frame, '未复跑');
      await click(frame, '导出');
      await click(frame, '选择保存位置');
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
      await click(frame, '配置模型');
      await click(frame, '完成');
      assert.equal(f.starts, 1);
    });
    test('无测试接口时仍可本机另存、预览和导出文本，输入冲突不会提交', async (t) => {
      const f = fixture({ available: new Set(methods.filter((m) => !m.startsWith('testing.'))) });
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
      await click(frame, '确认另存');
      await visible(frame, '已另存为新用例「点击提交」。');
      await click(frame, '导出');
      await dimensions(frame);
      await shot(engine.name() + '-mobile-export');
      assert.match(await frame.locator('#exportContent').inputValue(), /aiAssert/);
      assert.equal(
        f.calls.some((c) => c.method.startsWith('testing.')),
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
      f.cancelExport = true;
      await click(frame, '导出');
      await click(frame, '选择保存位置');
      await visible(frame, '已取消导出，草稿已保留。');
      assert.equal(await frame.locator('#scriptBody').inputValue(), original);
      assert.equal(f.starts, 0);
    });
    test('缺图、用量未知、脚本恢复失败和本机权限拒绝均有可用的恢复操作', async (t) => {
      const f = fixture({ noDraft: true });
      f.intercept = async (method, args) => {
        if (method === 'testing.replay.list')
          return {
            items: [{ seq: 1, source: 'midscene', title: '已记录步骤', status: 'passed', image: true }],
            total: 1,
          };
        if (method === 'testing.replay.image') throw Error('已清理图片');
        if (method === 'testing.runs.get') {
          const run = structuredClone(f.runs.get(args.runId));
          run.rows[0].tokens = 0;
          return run;
        }
      };
      const { frame } = await mounted(t, browser, f, { width: 920, height: 656 });
      await click(frame, '填入示例');
      await start(frame);
      await visible(frame, '截图不可用，仍可查看执行步骤。');
      await visible(frame, '用量未知');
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
      assert.equal(f.calls.filter((c) => c.method === 'testing.drafts.generated').length, 0);
    });
  });
}
