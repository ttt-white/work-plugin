import { test, type TestContext } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { testDocument, type Surface } from './entry.mts';
import { webkit, chromium, type Page } from 'playwright';
import { fixture, iterations, row } from './fixture.mts';

const { commands } = JSON.parse(readFileSync(join(process.env.TAPD_TEST_PACKAGE || 'dist', 'work-plugin.json'), 'utf8'));
const documents = { page: await testDocument('page'), panel: await testDocument('panel') };
async function shot(page: Page, name: string) {
  if (!process.env.TAPD_SCREENSHOTS) return;
  await page.screenshot({ path: process.env.TAPD_SCREENSHOTS + '/' + name + '.png', animations: 'disabled' });
}
async function setup(t: TestContext, engine = webkit, surface: Surface = 'page') {
  const browser = await engine.launch();
  const context = await browser.newContext({ viewport: { width: 330, height: 700 }, locale: 'zh-CN' });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(4500);
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  const service = fixture();
  await page.exposeFunction('host', service.respond);
  const load = async (view: Surface = surface) => {
    await page.goto('about:blank');
    await page.setContent(documents[view]);
  };
  const button = (name: string) =>
    page.getByRole(['需求', 'Bug', '收藏'].includes(name) ? 'radio' : 'button', { name, exact: true });
  await load();
  await page.getByText('消息列表支持按未读和提及筛选', { exact: true }).first().waitFor();
  return { ...service, page, button, load };
}

const title = '消息列表支持按未读和提及筛选';
const storyButton = '查看需求 · ' + title;
const storyInput = '/tapd-story-doc\n【' + title + '】\nhttps://www.tapd.cn/tapd_fe/68905005/story/detail/' + row('story', 0).id;
const bugInput = '/tapd-story-doc\n【' + row('bug', 0).title + '】\nhttps://www.tapd.cn/tapd_fe/68905005/bug/detail/' + row('bug', 0).id;
test('身份不可用时显示全部人员和说明，重新连接恢复默认与我相关', async (t) => {
  const { page, button, switches, calls, load } = await setup(t);
  switches.relatedDisabledReason = '未能识别当前用户，暂时显示全部人员。';
  calls.length = 0;
  await load();
  await page.getByText(switches.relatedDisabledReason, { exact: true }).waitFor();
  assert.ok(await button('全部人员').isDisabled());
  await page.getByRole('list', { name: '需求列表' }).waitFor();
  assert.ok(calls.filter((c) => c.name === 'tapd.list').every((c) => c.input.related === false));
  switches.relatedDisabledReason = '';
  await load();
  assert.equal(await button('与我相关').getAttribute('aria-pressed'), 'true');
});
for (const engine of [webkit, chromium]) {
  test(engine.name() + ' · 花费面板登记日期、小数时长和备注，回读记录且重复点击只提交一次', async (t) => {
    const { page, button, calls, switches } = await setup(t, engine);
    await page.setViewportSize({ width: 1200, height: 820 });
    await button('填写花费').click();
    const panel = page.getByRole('dialog', { name: '填写花费', exact: true });
    const duration = panel.getByLabel('花费时长', { exact: true });
    const date = panel.getByLabel('花费日期', { exact: true });
    const memo = panel.getByLabel('花费备注', { exact: true });
    await duration.waitFor();
    assert.equal(await panel.getAttribute('data-slot'), 'sheet-content');
    assert.equal(await panel.getAttribute('data-side'), 'right');
    await panel.getByText('历史花费记录 1', { exact: true }).waitFor();
    assert.ok(await button('保存花费').isDisabled());
    await date.fill('2026-12-30'); await duration.fill('0');
    assert.ok(await button('保存花费').isDisabled());
    await duration.fill('1.5'); await memo.fill('排查异常并补充回归\n验证空列表');
    switches.slowTimesheet = true;
    await button('保存花费').evaluate((el) => { (el as HTMLButtonElement).click(); (el as HTMLButtonElement).click(); });
    await button('保存中…').waitFor();
    assert.ok(!(await duration.isEditable()));
    await panel.getByText('已保存并核对花费记录。', { exact: true }).waitFor();
    const saves = calls.filter((c) => c.name === 'tapd.saveTimesheet');
    assert.equal(saves.length, 1);
    assert.equal(saves[0]!.input.owner, '示例用户');
    assert.equal(saves[0]!.input.date, '2026-12-30');
    assert.equal(saves[0]!.input.duration, '1.5');
    assert.equal(saves[0]!.input.memo, '排查异常并补充回归\n验证空列表');
    assert.equal(saves[0]!.input.record, undefined);
    assert.equal(saves[0]!.input.confirm, true);
    const history = panel.getByRole('region', { name: '日期工时记录' });
    await history.getByText('排查异常并补充回归', { exact: false }).waitFor();
    assert.ok(await button('更新花费').isDisabled());
    await page.setViewportSize({ width: 360, height: 700 });
    await fits(page);
    await shot(page, engine.name() + '-timesheet-narrow');
    await button('关闭花费面板').click();
    await panel.waitFor({ state: 'detached' });
    assertScope(calls);
  });

  test(engine.name() + ' · 花费日期筛选、历史记录分页、重复日期更新和未保存草稿保护', async (t) => {
    const { page, button, calls, switches } = await setup(t, engine);
    switches.manyTimesheets = true;
    await page.setViewportSize({ width: 1200, height: 820 });
    await button('填写花费').click();
    const panel = page.getByRole('dialog', { name: '填写花费', exact: true });
    const history = panel.getByRole('region', { name: '日期工时记录' });
    await history.getByText('已加载 20 条记录，还有更多').waitFor();
    await button('加载更多花费记录').click();
    await history.getByText('已加载 25 条记录', { exact: true }).waitFor();
    assert.equal(await history.getByRole('listitem').count(), 25);
    await history.getByLabel('记录日期', { exact: true }).fill('2026-11-01');
    await history.getByText('所选日期暂无花费记录').waitFor();
    await button('全部日期').click();
    await history.getByText('已加载 20 条记录，还有更多').waitFor();
    const date = panel.getByLabel('花费日期', { exact: true });
    await date.fill('2026-12-30');
    await panel.getByLabel('花费时长', { exact: true }).fill('2');
    await panel.getByLabel('花费备注', { exact: true }).fill('保留这份花费草稿');
    await button('关闭花费面板').click();
    await button('继续填写').click();
    assert.equal(await panel.getByLabel('花费备注', { exact: true }).inputValue(), '保留这份花费草稿');
    await button('关闭花费面板').click(); await button('放弃草稿').click();
    await button('填写花费').click();
    // Use a date with one existing entry in the first page. A new entry is
    // changed into an explicit update only after the user sees that record.
    await date.fill('2026-12-04');
    await panel.getByLabel('花费时长', { exact: true }).fill('2.25');
    await panel.getByLabel('花费备注', { exact: true }).fill('补记当天花费');
    await button('保存花费').click();
    await panel.getByText('该日期已有花费记录，请核对后更新。').waitFor();
    await panel.getByText('原记录：2026-12-04 · 示例用户 · 时长 1.5').waitFor();
    assert.equal(await panel.getByLabel('花费时长', { exact: true }).inputValue(), '2.25');
    assert.ok(!(await date.isEditable()));
    await button('更新花费').click();
    await panel.getByText('已保存并核对花费记录。').waitFor();
    const saves = calls.filter((c) => c.name === 'tapd.saveTimesheet');
    assert.equal(saves.length, 2); assert.ok(saves[1]!.input.record);
    await shot(page, engine.name() + '-timesheet-history');
  });

  test(engine.name() + ' · 花费权限拒绝和未知结果保留草稿，主动核对成功后不重复提交', async (t) => {
    const { page, button, calls, switches } = await setup(t, engine, 'panel');
    await button(storyButton).click();
    await button('填写花费').click();
    const panel = page.getByRole('dialog', { name: '填写花费', exact: true });
    await panel.getByLabel('花费日期', { exact: true }).fill('2026-12-30');
    await panel.getByLabel('花费时长', { exact: true }).fill('0.75');
    await panel.getByLabel('花费备注', { exact: true }).fill('权限失败后保留');
    switches.denyTimesheet = true;
    await button('保存花费').click();
    await panel.getByText('TAPD 拒绝访问，请检查花费填写权限。').waitFor();
    assert.equal(await panel.getByLabel('花费备注', { exact: true }).inputValue(), '权限失败后保留');
    switches.denyTimesheet = false; switches.unknownTimesheet = true; switches.applyUnknownTimesheet = true;
    await button('保存花费').click();
    await button('核对提交结果').waitFor();
    assert.ok(await button('保存花费').isDisabled());
    await button('核对提交结果').click();
    await panel.getByText('已保存并核对花费记录。').waitFor();
    assert.equal(calls.filter((c) => c.name === 'tapd.saveTimesheet').length, 2);
    await button('关闭花费面板').click();
    await panel.waitFor({ state: 'detached' });
    await page.waitForFunction(() => (document.activeElement as HTMLElement)?.textContent?.includes('填写花费'));
  });

  test(engine.name() + ' · 花费只读时仅显示日期记录，查询失败可重试，缺少查询工具时禁用入口', async (t) => {
    const { page, button, switches, load } = await setup(t, engine);
    switches.timesheetReadOnly = true; switches.failTimesheets = true;
    await page.setViewportSize({ width: 1200, height: 820 });
    await button('填写花费').click();
    const panel = page.getByRole('dialog', { name: '填写花费', exact: true });
    await panel.getByText('花费记录读取失败').waitFor();
    await panel.getByText('当前 MCP 未提供花费工时填写工具，可以查看已有记录。').waitFor();
    assert.equal(await panel.getByLabel('花费时长', { exact: true }).count(), 0);
    assert.equal(await button('保存花费').count(), 0);
    switches.failTimesheets = false;
    await panel.getByRole('button', { name: '重试', exact: true }).click();
    await panel.getByText('历史花费记录 1', { exact: true }).waitFor();
    await button('关闭花费面板').click();
    switches.timesheetAvailable = false; await load();
    await page.getByText('需求描述', { exact: true }).waitFor();
    assert.ok(await button('填写花费').isDisabled());
  });
}
function assertScope(calls: ReturnType<typeof fixture>['calls']) {
  for (const c of calls.filter((c) => c.name.startsWith('tapd.') && c.name !== 'tapd.connect'))
    assert.equal(c.input.workspace, '68905005', c.name);
}
async function fits(page: Page) {
  const extra = await page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        'main,nav,article,footer,header,ul,aside,section[aria-label="工单浏览"]',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.nodeName, el.scrollWidth - el.clientWidth]),
  );
  assert.deepEqual(extra, []);
}
for (const engine of [webkit, chromium]) {
  const name = engine.name();
  test(name + ' · 筛选、列表和详情使用一致的状态色，浅色与深色可区分六种需求状态', async (t) => {
    const { page, button } = await setup(t, engine);
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.getByText('需求描述', { exact: true }).waitFor();
    for (const dark of [false, true]) {
      await page.evaluate((dark) => {
        document.documentElement.classList.toggle('dark', dark);
        document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
      }, dark);
      await button('状态筛选').click();
      const options = page.locator('[data-slot=popover-content] [data-status]');
      await options.last().waitFor();
      const palette = await options.evaluateAll((nodes) => nodes.map((node) => ({
        label: node.textContent,
        color: getComputedStyle(node).color,
        background: getComputedStyle(node).backgroundColor,
        dot: getComputedStyle(node.firstElementChild!).backgroundColor,
      })));
      assert.equal(palette.length, 6);
      assert.equal(new Set(palette.map((s) => s.color)).size, 6);
      assert.ok(palette.every((s) => s.background !== 'rgba(0, 0, 0, 0)'));
      assert.ok(palette.every((s) => s.dot === s.color));
      await shot(page, name + '-status-' + (dark ? 'dark' : 'light'));
      if (!dark) {
        await button('全选').click();
        await button('应用筛选').click();
        await page.getByRole('list', { name: '需求列表' }).locator('[data-status=testing]').first().waitFor();
      } else {
        await page.keyboard.press('Escape');
      }
      const shown = await page.locator('main [data-status]').evaluateAll((nodes) => nodes.map((node) => ({
        label: node.textContent, color: getComputedStyle(node).color,
      })));
      assert.ok(shown.length > 4);
      for (const badge of shown) assert.equal(badge.color, palette.find((s) => s.label === badge.label)?.color);
    }
  });

  test(name + ' · 三栏对齐、迭代进度主题色、宽窄详情以及侧栏回退色', async (t) => {
    const { page, button, calls } = await setup(t, engine);
    await page.setViewportSize({ width: 2056, height: 1290 });
    await page.getByText('需求描述').waitFor();
    await page.getByText('42 / 94').waitFor();
    const metrics = () =>
      page.evaluate(() => {
        const css = (selector: string) => getComputedStyle(document.querySelector(selector)!);
        return {
          heights: Array.from(
            document.querySelectorAll('.column-header, [data-panel-header]'),
            (node) => node.getBoundingClientRect().bottom,
          ),
          progress: css('nav [data-slot="progress-indicator"]').backgroundColor,
          sidebar: css('nav').backgroundColor,
          columns: css('article dl').gridTemplateColumns.split(' ').length,
          active: css('li [aria-current=true]').backgroundColor,
          primary: css('footer [data-variant="composer-primary"]').backgroundColor,
        };
      });
    await page.evaluate(() => {
      document.documentElement.style.cssText =
        '--work-sidebar:#e7f1fa;--work-muted:#ececec;--work-status-success:#258464;--work-primary:#193355;--work-foreground:#142233';
    });
    const wide = await metrics();
    assert.equal(wide.heights.length, 3);
    assert.equal(new Set(wide.heights).size, 1);
    assert.equal(wide.progress, 'rgb(37, 132, 100)');
    assert.equal(wide.sidebar, 'rgb(231, 241, 250)');
    assert.equal(wide.columns, 3);
    assert.notEqual(wide.active, wide.primary);
    const refresh = button('刷新进度 CPS-9.3.12');
    const row = button('查看迭代 CPS-9.3.12');
    await row.focus();
    await page.keyboard.press('Tab');
    // macOS WebKit can skip ordinary buttons unless full keyboard access is on.
    // Option+Tab includes those controls with the default system preference.
    if (
      name === 'webkit' &&
      process.platform === 'darwin' &&
      !(await refresh.evaluate((n) => n === document.activeElement))
    ) {
      await row.focus();
      await page.keyboard.press('Alt+Tab');
    }
    assert.ok(
      await refresh.evaluate(
        (node) => node === document.activeElement && getComputedStyle(node.parentElement!).opacity === '1',
      ),
    );
    await page.evaluate(() => {
      document.documentElement.style.removeProperty('--work-sidebar');
    });
    await page.setViewportSize({ width: 1350, height: 860 });
    const medium = await metrics();
    assert.equal(medium.columns, 2);
    assert.equal(medium.sidebar, 'rgb(236, 236, 236)');
    await page.setViewportSize({ width: 990, height: 680 });
    assert.equal((await metrics()).columns, 1);
    await fits(page);
    await page.setViewportSize({ width: 300, height: 680 });
    await button('Bug').click();
    const label = page.getByRole('list', { name: 'Bug列表' }).getByText('接受/处理', { exact: true });
    await label.waitFor();
    assert.ok(await label.evaluate((node) => node.clientWidth >= node.scrollWidth));
    await fits(page);
    assert.equal(calls.filter((call) => call.name === 'tapd.connect').length, 1);
  });

  test(name + ' · 三栏、迭代、默认关联和多选、收藏与小窗', async (t) => {
    const { page, button, calls, load, storage } = await setup(t, engine);
    await page.setViewportSize({ width: 1350, height: 830 });
    const stories = page.getByRole('list', { name: '需求列表' }),
      detail = page.getByRole('complementary', { name: '工单详情' }),
      nav = page.getByRole('navigation', { name: '迭代导航' });
    await detail.getByText('需求描述').waitFor();
    await nav.getByText('42 / 94').waitFor();
    assert.equal(await nav.getByText('当前', { exact: true }).count(), 2);
    assert.equal(await nav.getByText('45%').count(), 1);
    assert.equal(await stories.getByRole('listitem').count(), 6);
    assert.equal(await button('状态筛选').getAttribute('title'), '需求、开发');
    assert.equal(await button('与我相关').getAttribute('aria-pressed'), 'true');
    const geometry = await page.evaluate(() =>
      ['nav', 'section[aria-label="工单浏览"]', 'aside'].map((s) => {
        const { x, right, width } = document.querySelector(s)!.getBoundingClientRect();
        return { x, right, width };
      }),
    );
    assert.ok(geometry.every((v) => v.width > 200));
    assert.ok(Math.abs(geometry[0]!.right - geometry[1]!.x) < 2);
    assert.ok(Math.abs(geometry[1]!.right - geometry[2]!.x) < 2);
    assert.equal(geometry[2]!.right, 1350);
    await fits(page);
    await shot(page, name + '-workspace');
    await button('关闭详情').click();
    await detail.waitFor({ state: 'detached' });
    const expanded = await page.getByRole('region', { name: '工单浏览' }).boundingBox();
    assert.ok(expanded && Math.abs(expanded.width - geometry[1]!.width - geometry[2]!.width) <= 1);
    await shot(page, name + '-list');
    await button(storyButton).click();
    await detail.getByText('需求描述').waitFor();
    assert.equal(await button('上一条').isDisabled(), true);
    await button('下一条').click();
    await detail.getByText('优化项目切换时的加载体验').waitFor();
    await button('上一条').click();
    await detail.getByText(title, { exact: true }).waitFor();
    await detail.getByRole('button', { name: '收藏工单' }).click();
    await stories.getByRole('button', { name: '取消收藏' }).waitFor();
    await button('链接').click();
    assert.match(await page.getByLabel('工单链接', { exact: true }).inputValue(), /68905005.*1168905005/);
    await button('在 TAPD 打开').click();
    assert.ok(!calls.some((c) => c.input.iteration === '0'));
    await button('置顶 CPS-9.3.10').click();
    await button('取消置顶 CPS-9.3.10').waitFor();
    assert.equal(
      await nav
        .getByRole('button', { name: /查看迭代/ })
        .first()
        .getAttribute('aria-label'),
      '查看迭代 CPS-9.3.10',
    );
    await button('查看迭代 CPS-9.3.10').click();
    await stories.getByText('工作台支持跟随系统切换深色模式').waitFor();
    assert.equal(await stories.getByRole('listitem').count(), 1);
    assert.ok(calls.some((c) => c.input.iteration === iterations.at(-1)!.id));
    await button('收起迭代').click();
    await nav.waitFor({ state: 'detached' });
    await button('展开迭代').click();
    await button('待规划').click();
    await stories.getByText('待规划').waitFor();
    assert.ok(calls.some((c) => c.input.iteration === '0'));
    await button('Bug').click();
    assert.equal(await button('状态筛选').getAttribute('title'), '新、接受/处理、重新打开');
    await button('状态筛选').click();
    await page.getByRole('checkbox', { name: '接受/处理' }).uncheck();
    await button('应用筛选').click();
    await page.getByText('暂无与我相关的Bug').waitFor();
    await button('查看全部人员').click();
    await page.getByText('没有匹配的工单').waitFor();
    const query = calls.filter((c) => c.name === 'tapd.list' && c.input.kind === 'bug').at(-1)!.input;
    assert.deepEqual(query.statuses, ['new', 'reopened']);
    assert.equal(query.iteration, '0');
    assert.equal(query.related, false);
    await button('需求').click();
    assert.equal(await button('状态筛选').getAttribute('title'), '需求、开发');
    await nav.getByRole('button', { name: /全部迭代/ }).click();
    await button('状态筛选').click();
    await button('全选').click();
    await button('应用筛选').click();
    assert.equal(await button('状态筛选').getAttribute('title'), '全部状态');
    await stories.getByText('新增多选工单批量导出功能', { exact: true }).waitFor();
    await button('状态筛选').click();
    await button('清空').click();
    assert.equal(await button('应用筛选').isDisabled(), true);
    await button('恢复默认').click();
    await button('应用筛选').click();
    assert.equal(await button('状态筛选').getAttribute('title'), '需求、开发');
    await button('Bug').click();
    assert.equal(await button('状态筛选').getAttribute('title'), '新、重新打开');
    await button('状态筛选').click();
    await button('恢复默认').click();
    await button('应用筛选').click();
    await detail.getByText('缺陷描述').waitFor();
    await load();
    await button('取消置顶 CPS-9.3.10').waitFor();
    await button('收藏').click();
    await page.getByRole('list', { name: '收藏列表' }).getByText(title).waitFor();
    await button('刷新收藏').click();
    await page.getByText('已更新 1 条收藏').waitFor();
    assert.equal(storage.get('pinned.iterations.v1') instanceof Array, true);
    await page.setViewportSize({ width: 330, height: 680 });
    await button('展开迭代').click();
    await page.getByRole('dialog', { name: '选择迭代' }).waitFor();
    await nav.getByRole('button', { name: /全部迭代/ }).click();
    await button(storyButton).click();
    await detail.getByText('需求描述').waitFor();
    const box = await detail.boundingBox();
    assert.ok(box && box.x === 0 && box.width === 330 && box.height === 680);
    await page.evaluate(() => {
      document.documentElement.className = 'dark';
      document.documentElement.style.cssText =
        'color-scheme:dark;--work-background:#16191f;--work-foreground:#f0f2f6;--work-border:#343a44;--work-muted:#272c35;--work-muted-foreground:#afb4c0;--work-accent:#30343b';
    });
    await fits(page);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(22, 25, 31)');
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).color), 'rgb(240, 242, 246)');
    await shot(page, name + '-detail-dark');
    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'detached' });
    await button(storyButton).waitFor();
    await fits(page);
    await shot(page, name + '-compact');
    assertScope(calls);
  });
  test(name + ' · 图片重试与缩放、任务入口不可用时复制、编辑确认及拒绝保留草稿', async (t) => {
    const { page, button, calls, switches } = await setup(t, engine);
    switches.image = true;
    switches.failImage = true;
    await page.setViewportSize({ width: 1150, height: 860 });
    await button('重试图片').waitFor();
    switches.failImage = false;
    await button('重试图片').click();
    const big = button('放大查看 示意图');
    await big.waitFor();
    await big.click();
    const lightbox = page.getByRole('dialog', { name: '图片预览' });
    await lightbox.waitFor();
    await button('放大').click();
    await button('125%').waitFor();
    await button('缩小').click();
    await button('100%').waitFor();
    const originalWidth = (await lightbox.getByRole('img').boundingBox())!.width;
    await button('缩小').click();
    await button('75%').waitFor();
    assert.ok((await lightbox.getByRole('img').boundingBox())!.width < originalWidth);
    await button('75%').click();
    await button('100%').waitFor();
    await page.keyboard.press('Escape');
    await lightbox.waitFor({ state: 'detached' });
    await button('一键修复').click();
    await page.waitForTimeout(100);
    const call = calls.find((c) => c.name === 'task.openDraft');
    assert.deepEqual(call?.input, { taskId: 'tapd-story-doc', input: storyInput });
    await page.evaluate(() => {
      Reflect.get(window, 'setWorkMethod')('task.openDraft', false);
    });
    await button('一键修复').click();
    const fallback = page.getByRole('dialog', { name: '修复任务' });
    await fallback.waitFor();
    await fallback.getByText(/当前工作区无法直接打开任务/).waitFor();
    assert.equal(await fallback.getAttribute('data-side'), 'right');
    assert.equal(calls.filter((c) => c.name === 'task.openDraft').length, 1);
    const content = await page.getByLabel('修复提示词', { exact: true }).inputValue();
    assert.equal(content, commands[0].template.replace('{{input}}', () => storyInput));
    assert.equal(content, storyInput);
    assert.equal(content.split('\n').length, 3);
    await shot(page, name + '-task');
    await button('复制修复提示词').click();
    await button('关闭任务').click();
    await button('编辑').click();
    const editor = page.getByRole('dialog', { name: '编辑工单' });
    const field = page.getByLabel('标题', { exact: true });
    await field.waitFor();
    assert.equal(await button('预览修改').isDisabled(), true);
    assert.equal(await editor.getAttribute('data-slot'), 'sheet-content');
    assert.equal(await editor.getAttribute('data-side'), 'right');
    await editor.evaluate(async (el) => { await Promise.all(el.getAnimations().map((a) => a.finished)); });
    const bounds = await editor.boundingBox();
    assert.ok(bounds && Math.abs(bounds.x + bounds.width - 1150) <= 1 && bounds.y === 0 && bounds.height === 860);
    assert.ok(bounds.width <= 560);
    const spacing = await editor.evaluate((el) => {
      const css = (selector: string) => getComputedStyle(el.querySelector(selector)!);
      return {
        title: css('header h2').fontSize,
        header: css('[data-panel-header]').paddingLeft,
        body: css('[data-panel-body]').paddingLeft,
        footer: css('[data-panel-footer]').paddingRight,
      };
    });
    assert.deepEqual(spacing, { title: '14px', header: '20px', body: '20px', footer: '20px' });
    for (const label of ['工单编号', '抄送人', '版本', '冻结字段', '系统字段', '更多字段'])
      assert.equal(await editor.getByText(label, { exact: true }).count(), 0, label);
    await editor.getByText('自定义字段 · 1').click();
    await editor.getByLabel('补充说明', { exact: true }).waitFor();
    await field.fill('放弃');
    await page.setViewportSize({ width: 480, height: 660 });
    await editor.waitFor();
    const narrow = await editor.boundingBox();
    assert.ok(narrow && narrow.x === 0 && narrow.width === 480 && narrow.y === 0 && narrow.height === 660);
    assert.equal(await field.inputValue(), '放弃');
    await page.setViewportSize({ width: 1150, height: 860 });
    await button('取消').click();
    await button('继续编辑').click();
    assert.equal(await field.inputValue(), '放弃');
    await button('取消').click();
    await button('放弃草稿').click();
    assert.ok(!calls.some((c) => c.name === 'tapd.save'));
    await button('编辑').click();
    await field.fill('修改后的模拟标题');
    await editor.getByLabel('处理人', { exact: true }).fill('成员甲');
    await editor.getByRole('option', { name: '示例成员甲' }).click();
    await editor.getByRole('heading', { name: '编辑需求', exact: true }).click();
    await editor.getByRole('option', { name: '示例成员甲' }).waitFor({ state: 'hidden' });
    assert.equal(await editor.getByRole('region', { name: '需求描述预览' }).count(), 0);
    assert.equal(await editor.getByText('需求描述', { exact: true }).count(), 0);
    assert.equal(await editor.locator('textarea,[contenteditable=true]').count(), 0);
    assert.equal(await field.inputValue(), '修改后的模拟标题');
    assert.equal(await button('放弃草稿').count(), 0);
    await shot(page, name + '-edit');
    await button('预览修改').click();
    await editor.getByText('原值').first().waitFor();
    assert.doesNotMatch(
      JSON.stringify(calls.find((c) => c.name === 'tapd.review')?.input.changes),
      /description|markdown/,
    );
    await editor.getByText('修改后的模拟标题', { exact: true }).waitFor();
    assert.equal(calls.filter((c) => c.name === 'tapd.save').length, 0);
    await button('返回编辑').click();
    assert.equal(await field.inputValue(), '修改后的模拟标题');
    await button('预览修改').click();
    switches.deny = true;
    await button('确认保存').click();
    await editor.getByText('TAPD 拒绝访问').waitFor();
    assert.equal(await field.inputValue(), '修改后的模拟标题');
    assert.equal(await editor.getByText('需求描述', { exact: true }).count(), 0);
    switches.deny = false;
    switches.conflict = true;
    await button('预览修改').click();
    await button('确认保存').click();
    await editor.getByText(/已被其他人修改/).waitFor();
    assert.equal(await field.inputValue(), '修改后的模拟标题');
    switches.conflict = false;
    await button('重新核对并保留草稿').click();
    await editor.getByText(/已读取最新工单并保留草稿/).waitFor();
    assert.equal(await field.inputValue(), '修改后的模拟标题');
    await button('预览修改').click();
    await button('确认保存').click();
    await editor.waitFor({ state: 'detached' });
    await page.getByText('已保存并核对 TAPD 工单').waitFor();
    await page.locator('article').getByText('修改后的模拟标题', { exact: true }).waitFor();
    assert.equal(calls.filter((c) => c.name === 'tapd.save').length, 3);
    assert.ok(calls.some((c) => c.name === 'tapd.list' && c.input.refresh && c.input.kind === 'story'));
    assertScope(calls);
  });
}

test('仅显示和刷新 CPS 收藏，原项目与同桶收藏共存，断开后仍可查看', async (t) => {
  const { page, button, storage, load, switches, calls } = await setup(t);
  const other = { ...row('story', 0, '12345678'), project: '旧项目', title: '外部工单' };
  const key = 'favorites.v1.' + (Number(other.id.slice(-5)) % 16);
  storage.set(key, [other]);
  storage.set('preferences', { source: 'auto', workspace: other.workspace });
  await load();
  await button('收藏工单').first().click();
  await button('取消收藏').waitFor();
  assert.equal((storage.get(key) as unknown[]).length, 2);
  await button('收藏').click();
  await button('刷新收藏').click();
  await page.getByText('已更新 1 条收藏').waitFor();
  assert.equal(await page.getByText('外部工单').count(), 0);
  assert.ok((storage.get(key) as { title: string }[]).some((v) => v.title === '外部工单'));
  assertScope(calls);
  switches.failConnect = true;
  await load();
  await page.getByText('无法连接 TAPD').waitFor();
  await button('收藏').click();
  await button(storyButton).click();
  await page.getByText(/正在显示本机收藏/).waitFor();
  await button('关闭详情').click();
  await button('需求').click();
  switches.failConnect = false;
  await button('重新连接').click();
  await button(storyButton).waitFor();
  await button('MCP 连接设置').click();
  await page.getByText('当前连接的更新能力').waitFor();
  await button('返回').click();
});

for (const [engine, surface] of [[webkit, 'page'], [chromium, 'panel']] as const) {
  test(engine.name() + ' · ' + surface + ' 工单列表接近底部时逐页加载，保留滚动位置并在末页停止', async (t) => {
    const { page, button, switches, calls } = await setup(t, engine, surface);
    if (surface === 'page') await page.setViewportSize({ width: 1350, height: 830 });
    switches.bugCount = 48;
    await button('与我相关').click();
    await button('Bug').click();
    const list = page.getByRole('region', { name: '工单浏览' }).locator('.scroll');
    const rows = list.getByRole('listitem');
    const pages = () => calls.filter((c) => c.name === 'tapd.list' && c.input.kind === 'bug' && !c.input.related)
      .map((c) => c.input.page);
    await rows.nth(19).waitFor();
    assert.equal(await list.getByRole('button', { name: /加载更多/ }).count(), 0);
    assert.deepEqual(pages(), [1]);
    for (const count of [40, 48]) {
      const top = await list.evaluate((el) => {
        el.scrollTop = el.scrollHeight - el.clientHeight - 100;
        return el.scrollTop;
      });
      assert.ok(top > 0);
      await rows.nth(count - 1).waitFor();
      assert.equal(await rows.count(), count);
      assert.equal(await list.evaluate((el) => el.scrollTop), top);
    }
    await rows.last().scrollIntoViewIfNeeded();
    await button('需求').click();
    await list.getByRole('list', { name: '需求列表' }).waitFor();
    assert.equal(await list.evaluate((el) => el.scrollTop), 0);
    assert.equal(await rows.count(), 20);
    assert.deepEqual(pages(), [1, 2, 3]);
  });
}

test('滚动加载失败后保留工单并重试、慢搜索与本地存储异常', async (t) => {
  const { page, button, switches, calls } = await setup(t);
  switches.failSave = true;
  await button('收藏工单').first().click();
  await page.getByText('收藏写入失败').waitFor();
  await button('关闭提示').click();
  switches.failSave = false;
  switches.failBug = true;
  switches.failMore = true;
  await button('与我相关').click();
  const lastOnFirstPage = page.getByRole('listitem').nth(19);
  await lastOnFirstPage.scrollIntoViewIfNeeded();
  await page.getByText('下一页暂时不可用').waitFor();
  assert.equal(await page.getByRole('listitem').count(), 20);
  switches.failMore = false;
  await button('重试').click();
  await page.getByRole('listitem').nth(23).waitFor();
  assert.equal(await page.getByRole('listitem').count(), 24);
  assert.equal(calls.filter((c) => c.name === 'tapd.list' && c.input.page === 2).length, 2);
  await button('Bug').click();
  await page.getByText('Bug 暂时无法加载').waitFor();
  switches.failBug = false;
  await button('重试').click();
  await page.getByText('切换工作区后，搜索条件未重置').waitFor();
  await button('需求').click();
  const search = page.getByPlaceholder('搜索标题、编号或工单链接');
  await search.fill('slow');
  await page.waitForTimeout(350);
  await search.fill('#1012481');
  await button(storyButton).waitFor();
  await page.waitForTimeout(380);
  assert.equal(await page.getByRole('listitem').count(), 1);
  await search.press('Escape');
  await lastOnFirstPage.waitFor();
  await button('刷新需求和 Bug').click();
  await lastOnFirstPage.waitFor();
  assert.ok(calls.some((c) => c.input.refresh));
  assertScope(calls);
});

for (const engine of [webkit, chromium]) {
  const name = engine.name();
  test(name + ' · shadcn 单选、搜索、成员多选、日期、Esc 和窄窗弹层', async (t) => {
    const { page, button, calls } = await setup(t, engine);
    await page.setViewportSize({ width: 1160, height: 900 });
    await button('状态筛选').click();
    await page.locator('[data-slot=popover-content]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-slot=popover-content]').waitFor({ state: 'hidden' });
    await button('编辑').click();
    const dialog = page.getByRole('dialog', { name: '编辑工单' });
    const status = dialog.locator('[data-slot=select-trigger][aria-label=状态]');
    const iteration = dialog.locator('[data-slot=combobox-trigger][aria-label=所属迭代]');
    await status.waitFor();
    assert.equal(await page.locator('select, datalist, input[type=date], input[type=datetime-local]').count(), 0);
    await status.click();
    await page.getByRole('option', { name: '需求' }).waitFor();
    await shot(page, name + '-select');
    await page.keyboard.press('Escape');
    await page.getByRole('option', { name: '需求' }).waitFor({ state: 'hidden' });
    assert.ok(await dialog.isVisible());
    await status.click();
    await page.getByRole('option', { name: '需求' }).click();
    assert.equal((await status.innerText()).trim(), '需求');
    await iteration.click();
    const search = dialog.getByLabel('搜索所属迭代', { exact: true });
    await search.fill('9.3.10');
    await dialog.getByRole('option', { name: 'CPS-9.3.10' }).waitFor();
    await shot(page, name + '-iteration-choices');
    await search.press('ArrowDown');
    await search.press('Enter');
    assert.equal((await iteration.innerText()).trim(), 'CPS-9.3.10');
    await dialog.getByLabel('处理人', { exact: true }).fill('成员甲');
    await dialog.getByRole('option', { name: '示例成员甲' }).click();
    await button('移除 示例成员甲').waitFor();
    await button('移除 示例用户').click();
    await button('选择预计结束').click();
    const calendar = page.locator('[data-slot=calendar]');
    await calendar.waitFor();
    assert.equal(await page.locator('select').count(), 0);
    await calendar.getByRole('button', { name: /2026.*12.*28/ }).click();
    assert.equal(await dialog.getByLabel('预计结束', { exact: true }).inputValue(), '2026-12-28');
    await page.setViewportSize({ width: 338, height: 640 });
    await page.evaluate(() => {
      document.documentElement.className = 'dark';
      document.documentElement.style.cssText =
        'color-scheme:dark;--work-background:#16191f;--work-foreground:#f0f2f6;--work-border:#343a44;--work-muted:#272c35;--work-muted-foreground:#afb4c0;--work-accent:#30343b';
    });
    await iteration.click();
    await search.fill('12');
    await dialog.getByRole('option', { name: 'CPS-9.3.12' }).waitFor();
    await dialog.evaluate(async (el) => {
      await Promise.allSettled(
        el
          .getAnimations({ subtree: true })
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .map((a) => a.finished),
      );
    });
    await shot(page, name + '-picker-dark');
    const box = await dialog.locator('[data-slot=combobox-content]').boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 339 && box.y + box.height <= 641);
    await search.press('Escape');
    await search.waitFor({ state: 'hidden' });
    assert.equal(await dialog.getByText('需求描述', { exact: true }).count(), 0);
    await button('预览修改').click();
    const changes = calls.find((c) => c.name === 'tapd.review')?.input.changes as { fields: Record<string, string> };
    assert.deepEqual(changes.fields, {
      owner: '示例成员甲',
      status: 'new',
      iteration_id: iterations.at(-1)!.id,
      due: '2026-12-28',
    });
    assert.equal(Object.hasOwn(changes, 'description'), false);
    assert.ok(!calls.some((c) => c.name === 'tapd.save'));
  });
  test(name + ' · 详情和评论区一键修复发送相同的三行技能调用，评论支持图片、空结果和重试', async (t) => {
    const { page, button, calls, switches, storage } = await setup(t, engine);
    switches.commentImage = true;
    await page.setViewportSize({ width: 1240, height: 840 });
    const comments = page.getByRole('region', { name: '工单评论' });
    await page.getByRole('status', { name: '评论数量 2', exact: true }).waitFor();
    assert.equal(await comments.getByRole('listitem').count(), 2);
    await comments.getByText(/已和设计确认/).waitFor();
    await comments.getByText(/已和设计确认/).scrollIntoViewIfNeeded();
    await button('放大查看 评论示意图').click();
    await button('关闭图片').click();
    await button('从第 2 条评论发起一键修复').click();
    await page.waitForFunction(() => !document.querySelector('footer button[data-variant=default]:disabled'));
    const prompt = String(calls.find((c) => c.name === 'task.openDraft')?.input.input);
    assert.equal(prompt, storyInput);
    await button('一键修复').click();
    await page.waitForFunction(() => !document.querySelector('footer button[data-variant=default]:disabled'));
    assert.equal(calls.filter((c) => c.name === 'task.openDraft').at(-1)?.input.input, storyInput);
    assert.doesNotMatch(JSON.stringify([...storage.values()]), /请补充空列表场景|隐藏角标/);
    await button('下一条').click();
    await page.getByRole('status', { name: '评论数量 0', exact: true }).waitFor();
    await comments.getByText('暂无评论').waitFor();
    switches.failComments = true;
    await button('上一条').click();
    await page.getByRole('status', { name: '评论数量 —', exact: true }).waitFor();
    await comments.getByText(/权限不足/).waitFor();
    assert.equal(await comments.getByText('暂无评论').count(), 0);
    switches.failComments = false;
    switches.commentImage = false;
    await comments.getByRole('button', { name: '重试' }).click();
    await page.getByRole('status', { name: '评论数量 2', exact: true }).waitFor();
    await comments.scrollIntoViewIfNeeded();
    await shot(page, name + '-comments');
    await button('Bug').click();
    await page.getByRole('status', { name: '评论数量 2', exact: true }).waitFor();
    await comments.getByText('流转备注').waitFor();
    await button('从第 1 条评论发起一键修复').click();
    await page.waitForFunction(() => !document.querySelector('footer button[data-variant=default]:disabled'));
    assert.equal(calls.filter((c) => c.name === 'task.openDraft').at(-1)?.input.input, bugInput);
    assert.ok(!calls.some((c) => c.name === 'tapd.save'));
    assertScope(calls);
  });
}

test('评论分页去重，分批展示，检测重复页和切换工单时取消过期响应', async (t) => {
  const { page, button, switches, calls } = await setup(t);
  switches.manyComments = true;
  await page.setViewportSize({ width: 1100, height: 730 });
  await page.getByRole('status', { name: '评论数量 23', exact: true }).waitFor();
  assert.deepEqual(
    calls.filter((c) => c.name === 'tapd.comments').map((c) => c.input.page),
    [1, 2, 3],
  );
  await button('查看更多评论（剩余 3 条）').click();
  await page.getByText('测试评论 23', { exact: true }).waitFor();
  switches.repeatComments = true;
  await button('刷新评论').click();
  await page.getByText(/评论分页重复/).waitFor();
  assert.equal(await page.getByRole('status', { name: '评论数量 10+', exact: true }).count(), 1);
  switches.repeatComments = false;
  switches.manyComments = false;
  switches.slowComments = true;
  await button('刷新评论').click();
  await page.getByText('正在读取评论…').waitFor();
  assert.equal(await button('一键修复').isEnabled(), true);
  await button('下一条').click();
  await page.getByRole('status', { name: '评论数量 0', exact: true }).waitFor();
  await page.waitForTimeout(650);
  assert.equal(await page.getByRole('status', { name: '评论数量 0', exact: true }).count(), 1);
  assert.equal(await page.getByText(/请补充空列表场景/).count(), 0);
});

test('Bug 只读描述不显示，仅改可编辑描述的差异预览与撤销', async (t) => {
  const { page, button, switches, calls } = await setup(t);
  switches.readOnlyDescription = true;
  await page.setViewportSize({ width: 1250, height: 790 });
  await button('Bug').click();
  await page.getByText('缺陷描述').waitFor();
  await button('编辑').click();
  const md = page.getByLabel('描述（Markdown）', { exact: true });
  await page.getByRole('dialog', { name: '编辑工单' }).getByLabel('标题', { exact: true }).waitFor();
  assert.equal(await md.count(), 0);
  assert.equal(await page.getByText('描述为只读字段', { exact: true }).count(), 0);
  assert.ok(await button('预览修改').isDisabled());
  await button('取消').click();
  switches.readOnlyDescription = false;
  await button('编辑').click();
  await md.waitFor();
  const initial = await md.inputValue();
  await md.fill(initial + '\n\n## 交互验收');
  await button('预览修改').click();
  await page.getByText('请核对以下 1 项变更。确认后将写入 TAPD。').waitFor();
  await page.getByText(/## 交互验收/).waitFor();
  assert.deepEqual(calls.find((c) => c.name === 'tapd.review')?.input.changes, {
    fields: {},
    description: initial + '\n\n## 交互验收',
  });
  await button('返回编辑').click();
  await md.fill(initial);
  assert.ok(await button('预览修改').isDisabled());
  await button('取消').click();
  assert.ok(!calls.some((c) => c.name === 'tapd.save'));
});

test('评论分页失败和重试均不影响一键修复的三行提示词', async (t) => {
  const { page, button, switches, calls } = await setup(t);
  switches.manyComments = true;
  switches.failCommentsPage = 2;
  await page.setViewportSize({ width: 1100, height: 770 });
  await page.getByRole('status', { name: '评论数量 10+', exact: true }).waitFor();
  await page.getByText(/部分评论未能加载/).waitFor();
  await button('一键修复').click();
  const prompt = () => String(calls.filter((c) => c.name === 'task.openDraft').at(-1)?.input.input);
  await page.waitForFunction(() => !document.querySelector('footer button[data-variant=default]:disabled'));
  assert.equal(prompt(), storyInput);
  switches.failCommentsPage = 0;
  await button('重试').click();
  await page.getByRole('status', { name: '评论数量 23', exact: true }).waitFor();
  await button('一键修复').click();
  await page.waitForFunction(() => !document.querySelector('footer button[data-variant=default]:disabled'));
  assert.equal(prompt(), storyInput);
  assert.equal(calls.filter((c) => c.name === 'task.openDraft').length, 2);
});

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' · 直接提交需求与 Bug 评论，底部无评论按钮，发送后计数同步且不把评论带入修复任务', async (t) => {
    const { page, button, calls, storage, switches } = await setup(t, engine);
    await page.setViewportSize({ width: 1200, height: 760 });
    const area = page.getByRole('region', { name: '工单评论' });
    const text = area.getByRole('textbox', { name: '评论内容' });
    const send = button('提交评论');
    const posts = () => calls.filter((c) => c.name === 'tapd.addComment');
    await text.waitFor();
    assert.equal(await page.locator('footer').getByRole('button', { name: /评论/ }).count(), 0);
    await text.fill('   ');
    assert.ok(await send.isDisabled());
    await text.fill('字'.repeat(12001));
    assert.ok(await send.isDisabled());
    await text.fill('第一行');
    await text.press('Enter');
    await text.pressSequentially('ok');
    assert.equal(posts().length, 0);
    const body = '第一行\nok';
    assert.equal(await text.inputValue(), body);
    switches.slowPost = true;
    await send.evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    await button('提交中…').waitFor();
    assert.ok(!(await text.isEditable()));
    assert.ok(await button('一键修复').isDisabled());
    await page.getByRole('status', { name: '评论数量 3', exact: true }).waitFor();
    assert.equal(await text.inputValue(), '');
    assert.equal(posts().length, 1);
    const payload = posts()[0]!.input;
    assert.equal(payload.kind, 'story');
    assert.equal(payload.text, body);
    assert.equal(payload.confirm, true);
    assert.equal(payload.author, undefined);
    assert.ok(calls.some((c) => c.name === 'tapd.comments' && c.input.refresh === true));
    assert.equal(await area.getByRole('listitem').count(), 3);
    for (const b of ['一键修复', '从第 1 条评论发起一键修复']) {
      await button(b).click();
      await page.waitForFunction(() => !document.querySelector('footer button[data-variant=default]:disabled'));
      const prompt = String(calls.filter((c) => c.name === 'task.openDraft').at(-1)!.input.input);
      assert.equal(prompt, storyInput);
    }
    switches.slowPost = false;
    await button('下一条').click();
    await page.getByText('暂无评论').waitFor();
    await button('上一条').click();
    await page.getByRole('status', { name: '评论数量 3', exact: true }).waitFor();
    assert.equal(calls.filter((c) => c.name === 'tapd.comments' && c.input.refresh).length, 1);
    await button('Bug').click();
    await page.getByText('缺陷描述').waitFor();
    await text.fill('缺陷已有修复，请验证。');
    await send.click();
    await area.getByText('缺陷已有修复，请验证。', { exact: true }).waitFor();
    await area.getByText('流转备注').waitFor();
    assert.equal(posts().length, 2);
    assert.equal(posts()[1]!.input.kind, 'bug');
    assert.equal(await area.getByText('第一行', { exact: false }).count(), 0);
    assert.equal(calls.filter((c) => c.name === 'tapd.save').length, 0);
    assert.doesNotMatch(JSON.stringify([...storage]), /第一行|已有修复/);
    await button('查看Bug · 切换工作区后，搜索条件未重置').click();
    await page.setViewportSize({ width: 320, height: 670 });
    await page.locator('main > header[inert]').waitFor({ state: 'attached' });
    await page.getByRole('navigation', { name: '迭代导航' }).waitFor({ state: 'detached' });
    await text.scrollIntoViewIfNeeded();
    assert.equal(await page.locator('footer').getByRole('button', { name: /评论/ }).count(), 0);
    await fits(page);
    assertScope(calls);
  });
}
test('评论草稿、延迟回执、权限错误、结果未知与回读滞后均按工单隔离', async (t) => {
  const { page, button, calls, switches } = await setup(t);
  await page.setViewportSize({ width: 1230, height: 760 });
  const text = page.getByLabel('评论内容', { exact: true });
  const send = button('提交评论');
  await text.fill('留在原工单');
  await button('下一条').click();
  await page.getByText('暂无评论').waitFor();
  assert.equal(await text.inputValue(), '');
  await text.fill('第二条草稿');
  await button('上一条').click();
  await page.getByText(/隐藏角标/).waitFor();
  assert.equal(await text.inputValue(), '留在原工单');
  switches.denyComment = true;
  await send.click();
  await page.getByText(/拒绝访问/).waitFor();
  assert.equal(await text.inputValue(), '留在原工单');
  switches.denyComment = false;
  switches.unknownPost = true;
  await send.click();
  await page.getByText(/提交结果未知/).waitFor();
  assert.ok(await send.isDisabled());
  await button('刷新评论').click();
  assert.equal(calls.filter((c) => c.name === 'tapd.addComment').length, 2);
  await button('已核对，允许重试').click();
  switches.unknownPost = false;
  switches.slowPost = true;
  switches.delayPostReadback = true;
  await send.click();
  await button('提交中…').waitFor();
  await button('下一条').click();
  await page.waitForTimeout(700);
  assert.equal(await text.inputValue(), '第二条草稿');
  assert.equal(await page.getByText('留在原工单').count(), 0);
  await button('上一条').click();
  await page.getByText('留在原工单').waitFor();
  await page.getByText(/列表尚未同步/).waitFor();
  assert.equal(await text.inputValue(), '');
  switches.delayPostReadback = false;
  await button('刷新评论').click();
  await page.getByText(/列表尚未同步/).waitFor({ state: 'detached' });
  assert.equal(await page.getByText('留在原工单').count(), 1);
  assert.equal(calls.filter((c) => c.name === 'tapd.addComment').length, 3);
});
test('只读 MCP 可以查看评论和发起一键修复，不能提交', async (t) => {
  const { page, button, load, switches, calls } = await setup(t);
  switches.commentDisabledReason = '当前 MCP 未提供新增评论工具';
  await load();
  await button(storyButton).click();
  await page.getByText(/未提供新增评论/).waitFor();
  assert.equal(await button('提交评论').count(), 0);
  assert.equal(await page.getByLabel('评论内容').count(), 0);
  await button('从第 1 条评论发起一键修复').click();
  assert.equal(calls.filter((c) => c.name === 'tapd.addComment').length, 0);
});

test('分区刷新只请求对应数据，离屏进度不预取，刷新失败保留已读内容与评论草稿', async (t) => {
  const { switches, page, button, calls } = await setup(t);
  await button(storyButton).click();
  await page.getByLabel('评论内容').waitFor();
  await page.waitForTimeout(400);
  assert.ok(!calls.some((c) => c.name === 'tapd.progress'));
  await page.setViewportSize({ width: 1200, height: 700 });
  await page.getByText('42 / 94').waitFor();
  assert.ok(
    !calls.some((c) => c.name === 'tapd.progress' && (c.input.ids as string[]).includes(iterations.at(-1)!.id)),
  );
  const capture = async (label: string) => {
    calls.length = 0;
    await button(label).click();
    await page.waitForTimeout(100);
    return calls.filter((c) => c.name.startsWith('tapd.')).map((c) => [c.name, c.input.refresh, c.input.kind]);
  };
  assert.deepEqual(await capture('刷新需求列表'), [['tapd.list', true, 'story']]);
  assert.deepEqual(await capture('刷新工单详情'), [['tapd.detail', true, 'story']]);
  assert.deepEqual(await capture('刷新评论'), [['tapd.comments', true, 'story']]);
  assert.deepEqual(await capture('刷新迭代和状态'), [['tapd.iterations', true, undefined]]);
  assert.deepEqual(await capture('刷新进度 CPS-9.3.12'), [['tapd.progress', true, undefined]]);
  assert.deepEqual(calls.find((c) => c.name === 'tapd.progress')?.input.ids, [iterations[0]!.id]);
  const text = page.getByLabel('评论内容');
  await text.fill('保留这条草稿');
  switches.failComments = true;
  await capture('刷新评论');
  await page.getByText(/评论读取权限不足/).waitFor();
  assert.equal(await text.inputValue(), '保留这条草稿');
  await page.getByText(/隐藏角标/).waitFor();
  switches.failDetail = true;
  await capture('刷新工单详情');
  await page.getByText(/详情刷新失败/).waitFor();
  assert.equal(await text.inputValue(), '保留这条草稿');
  switches.failProgress = true;
  await capture('刷新进度 CPS-9.3.12');
  await page.getByText(/进度更新暂停/).waitFor();
  await page.getByText('63 / 87').waitFor();
  switches.failWindow = true;
  await capture('刷新迭代和状态');
  await page.getByText('迭代刷新失败').waitFor();
  await button(storyButton).waitFor();
  assert.equal(await text.inputValue(), '保留这条草稿');
});

for (const engine of [webkit, chromium]) {
  test(engine.name() + ' · Worker 停用时保留已读详情，恢复后手动重试且不重复请求', async (t) => {
    const { page, button, calls } = await setup(t, engine, 'panel');
    await button(storyButton).click();
    const text = page.getByRole('textbox', { name: '评论内容' });
    await text.fill('保留草稿');
    const reads = () => calls.filter((call) => call.name === 'tapd.detail').length;
    assert.equal(reads(), 1);
    await page.evaluate(() => Reflect.get(window, 'setWorkMethod')('plugin.request', false));
    await button('刷新工单详情').click();
    const warning = page.getByRole('alert').filter({ hasText: '确认 TAPD Worker 正在运行' });
    await warning.waitFor();
    assert.equal(reads(), 1);
    await page.evaluate(() => Reflect.get(window, 'setWorkMethod')('plugin.request', true));
    await warning.getByRole('button', { name: '重试' }).click();
    await warning.waitFor({ state: 'detached' });
    await page.waitForFunction(() => !document.querySelector('button[aria-label="刷新工单详情"]:disabled'));
    assert.equal(reads(), 2);
    assert.equal(await text.inputValue(), '保留草稿');
    assert.ok(!calls.some(({ name }) => name === 'tapd.addComment'));
  });

  test(engine.name() + ' · 隐藏整页暂停读取，恢复时保留评论并按当前任务能力更新入口', async (t) => {
    const { page, button, calls } = await setup(t, engine);
    await page.setViewportSize({ width: 1160, height: 740 });
    const text = page.getByRole('textbox', { name: '评论内容' });
    const repair = button('一键修复');
    await text.fill('此草稿保留到切回');
    await page.getByRole('status', { name: '评论数量 2', exact: true }).waitFor();
    const count = (name: string) => calls.filter((call) => call.name === name).length;
    const reads = count('storage.keys');
    const visibility = (visible: boolean) => page.evaluate((visible) => {
      Reflect.get(window, 'postToPanel')({ event: 'visibility.changed', payload: { visible } });
    }, visible);
    await visibility(false);
    await page.evaluate(() => {
      Reflect.get(window, 'notifyStorage')('preferences');
      Reflect.get(window, 'setWorkMethod')('task.openDraft', false);
    });
    await page.waitForTimeout(120);
    assert.equal(count('storage.keys'), reads);
    await visibility(true);
    await page.waitForFunction(() => document.querySelector('[title="查看并复制修复提示词"]') !== null);
    assert.equal(await text.inputValue(), '此草稿保留到切回');
    assert.equal(count('storage.keys'), reads + 1);
    assert.equal(count('tapd.connect'), 1);
    await page.evaluate(() => Reflect.get(window, 'setWorkMethod')('task.openDraft', true));
    assert.equal(await repair.getAttribute('title'), '先生成需求文档，确认后再编码');
    assert.equal(count('task.openDraft'), 0);
    assert.equal(count('tapd.addComment'), 0);
  });

  test(engine.name() + ' · 宿主配色和字号应用到整页与右侧设置，窄窗保留选项和固定操作栏', async (t) => {
    const { page, button } = await setup(t, engine);
    await page.setViewportSize({ width: 1140, height: 760 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => {
      const root = document.documentElement;
      root.className = 'dark';
      root.style.cssText = [
        'color-scheme:dark', '--work-background:#16191f', '--work-foreground:#f0f2f6', '--work-border:#343a44',
        '--work-muted:#272c35', '--work-muted-foreground:#afb4c0', '--work-accent:#30343b', '--work-radius:10px',
        '--work-form-font-size:14px', '--work-theme-accent:#8fbcfa', '--work-status-success:#5fcb85',
      ].join(';');
    });
    await page.getByText('需求描述', { exact: true }).waitFor();
    const row = button(storyButton);
    assert.deepEqual(await row.evaluate((el) => {
      const css = getComputedStyle(el);
      return [css.backgroundColor, css.color, css.fontSize];
    }), ['rgb(48, 52, 59)', 'rgb(240, 242, 246)', '14px']);
    await button('MCP 连接设置').click();
    const drawer = page.getByRole('dialog', { name: 'MCP 连接', exact: true });
    const choice = drawer.getByRole('radio', { name: 'TAPD 独立配置' });
    await choice.click();
    await shot(page, engine.name() + '-settings');
    const bounds = await drawer.boundingBox();
    assert.ok(bounds && bounds.width === 560 && bounds.x === 580);
    await page.setViewportSize({ width: 330, height: 480 });
    assert.equal(await choice.getAttribute('aria-checked'), 'true');
    const footer = drawer.locator('[data-panel-footer]');
    const before = await footer.boundingBox();
    await drawer.getByText('当前连接的更新能力').scrollIntoViewIfNeeded();
    assert.deepEqual(await footer.boundingBox(), before);
    assert.ok(before && before.y + before.height === 480);
    const narrow = await drawer.boundingBox();
    assert.ok(narrow && narrow.x === 0 && narrow.width === 330);
    await fits(page);
    await shot(page, engine.name() + '-settings-compact');
    await button('取消').click();
    await drawer.waitFor({ state: 'detached' });
  });

  test(engine.name() + ' · 关闭设置、迭代、工单编辑和修复任务后恢复键盘焦点', async (t) => {
    const { page, button } = await setup(t, engine, 'panel');
    async function checkDialog(action: string, title: string) {
      const trigger = button(action);
      await trigger.press('Enter');
      const dialog = page.getByRole('dialog', { name: title, exact: true });
      await dialog.waitFor();
      assert.equal(await dialog.getAttribute('data-side'), 'right');
      assert.equal(await dialog.getAttribute('data-slot'), 'sheet-content');
      await page.waitForFunction(() => document.activeElement?.closest('[role=dialog]') !== null);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      await page.waitForFunction((trigger) => document.activeElement === trigger, await trigger.elementHandle());
    }
    await checkDialog('展开迭代', '选择迭代');
    await checkDialog('MCP 连接设置', 'MCP 连接');
    await button(storyButton).press('Enter');
    await page.getByText('需求描述').waitFor();
    await checkDialog('编辑', '编辑工单');
    await page.evaluate(() => {
      Reflect.get(window, 'setWorkMethod')('task.openDraft', false);
    });
    await page.getByRole('status', { name: '评论数量 2', exact: true }).waitFor();
    await checkDialog('一键修复', '修复任务');
  });

  test(engine.name() + ' · 侧栏打开任务失败可复制相同的三行提示词，保留未发送评论且不带入提示词', async (t) => {
    const { page, button, calls } = await setup(t, engine, 'panel');
    await page.setViewportSize({ width: 300, height: 680 });
    await button(storyButton).click();
    const comment = page.getByLabel('评论内容', { exact: true });
    await comment.fill('仅保存在当前窗口的未发送评论');
    await page.evaluate(() => {
      const host = Reflect.get(window, 'work').host;
      const call = host.call;
      host.call = (method: string, params: unknown) =>
        method === 'task.openDraft' ? Promise.resolve({ opened: false }) : call(method, params);
    });
    await button('从第 1 条评论发起一键修复').click();
    const dialog = page.getByRole('dialog', { name: '修复任务' });
    await dialog.getByText(/未能打开修复任务/).waitFor();
    const content = await dialog.getByLabel('修复提示词').inputValue();
    assert.equal(content, commands[0].template.replace('{{input}}', () => storyInput));
    await fits(page);
    await button('关闭任务').click();
    assert.equal(await comment.inputValue(), '仅保存在当前窗口的未发送评论');
    assert.ok(!calls.some(({ name }) => name === 'tapd.addComment' || name === 'tapd.save'));
  });

  test(engine.name() + ' · 双入口布局独立，整页跳转保护草稿，降级可继续操作', async (t) => {
    const { page, button, calls, switches, storage, load } = await setup(t, engine, 'panel');
    const launch = button('打开 TAPD 整页');
    const jumps = () => calls.filter(({ name }) => name === 'work.openPage');
    const detail = page.getByRole('complementary', { name: '工单详情' });
    const text = page.getByRole('textbox', { name: '评论内容' });
    await page.setViewportSize({ width: 1280, height: 760 });
    await page.locator('main[data-surface=panel]').waitFor();
    await launch.waitFor();
    await shot(page, engine.name() + '-panel-wide');
    assert.equal(await detail.count(), 0);
    assert.equal(await page.getByRole('navigation').count(), 0);
    await button('展开迭代').waitFor();
    await fits(page);
    await page.setViewportSize({ width: 300, height: 680 });
    await fits(page);
    await shot(page, engine.name() + '-panel');
    await button(storyButton).focus();
    await page.keyboard.press('Enter');
    await text.fill('仅留在当前窗口');
    // An IME consumes Escape while candidates are open, including in WebKit.
    await text.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
    await text.dispatchEvent('keydown', { key: 'Escape', keyCode: 229 });
    assert.equal(await text.inputValue(), '仅留在当前窗口');
    await button('下一条').click();
    await page.getByText('暂无评论').waitFor();
    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'detached' });
    await page.waitForFunction((label) => document.activeElement?.getAttribute('aria-label') === label, storyButton);
    await launch.click();
    await page
      .getByRole('alert')
      .getByText(/有未处理的评论/)
      .waitFor();
    assert.equal(jumps().length, 0);
    assert.doesNotMatch(JSON.stringify([...storage]), /仅留在当前窗口/);
    await button(storyButton).click();
    assert.equal(await text.inputValue(), '仅留在当前窗口');
    await text.fill('');
    await button('关闭详情').click();
    switches.denyPage = true;
    await launch.click();
    await page
      .getByRole('alert')
      .getByText(/可见的插件面板/)
      .waitFor();
    assert.equal(jumps().length, 1);
    switches.denyPage = false;
    await launch.click();
    await page.getByRole('alert').waitFor({ state: 'detached' });
    assert.deepEqual(
      jumps().map((call) => call.input),
      [{}, {}],
    );
    assert.ok(!calls.some(({ name }) => name === 'tapd.addComment'));
    await page.evaluate(() => {
      Reflect.get(window, 'setWorkMethod')('work.openPage', false);
    });
    await launch.waitFor({ state: 'detached' });
    await page.evaluate(() => Reflect.get(window, 'setWorkMethod')('work.openPage', true));
    await launch.waitFor();
    await button('Bug').click();
    await button('查看Bug · 切换工作区后，搜索条件未重置').click();
    await detail.getByText('缺陷描述').waitFor();
    await load('page');
    await page.locator('main[data-surface=page]').waitFor();
    await button(storyButton).waitFor();
    assert.equal(await launch.count(), 0);
    assert.equal(await detail.count(), 0);
    await fits(page);
    await page.setViewportSize({ width: 990, height: 750 });
    await page.getByRole('navigation').waitFor();
    await detail.getByText('需求描述').waitFor();
    await fits(page);
    assertScope(calls);
  });

  test(engine.name() + ' · 双入口同步收藏、置顶和配置来源，忽略缓存变更', async (t) => {
    const { page, button, respond, calls, storage, switches } = await setup(t, engine, 'panel');
    const full = await page.context().newPage();
    full.setDefaultTimeout(4500);
    const errors: string[] = [];
    full.on('pageerror', (error) => errors.push(error.message));
    await full.exposeFunction('host', respond);
    await full.setViewportSize({ width: 1200, height: 820 });
    await full.setContent(documents.page);
    await full.getByText('需求描述').waitFor();
    const notify = async (target: Page, key: string) => {
      await target.evaluate((key) => Reflect.get(window, 'notifyStorage')(key), key);
    };
    const fullList = full.getByRole('list', { name: '需求列表' });
    const readCount = () => calls.filter((call) => call.name === 'storage.keys').length;
    const initial = readCount();
    await notify(page, 'cache.cps.v1.window');
    await notify(page, 'cache.cps.v1.story');
    await page.waitForTimeout(140);
    assert.equal(readCount(), initial);
    await button('收藏工单').first().click();
    await button('取消收藏').waitFor();
    const bucket = [...storage.keys()].find((k) => k.startsWith('favorites.v1.'))!;
    await notify(full, bucket);
    await fullList.getByRole('button', { name: '取消收藏' }).click();
    await fullList.getByRole('button', { name: '取消收藏' }).waitFor({ state: 'detached' });
    await notify(page, bucket);
    await button('取消收藏').waitFor({ state: 'detached' });
    await full.getByRole('button', { name: '置顶 CPS-9.3.10', exact: true }).click();
    await full.getByRole('button', { name: '取消置顶 CPS-9.3.10' }).waitFor();
    await notify(page, 'pinned.iterations.v1');
    await button('展开迭代').click();
    await button('取消置顶 CPS-9.3.10').waitFor();
    switches.failPins = true;
    await notify(page, 'pinned.iterations.v1');
    const readFailure = page.getByText(/无法读取置顶迭代/);
    await readFailure.waitFor();
    assert.ok(await button('取消置顶 CPS-9.3.10').isDisabled());
    switches.failPins = false;
    await notify(page, 'pinned.iterations.v1');
    await readFailure.waitFor({ state: 'detached' });
    assert.ok(await button('取消置顶 CPS-9.3.10').isEnabled());
    await button('收起迭代').click();
    await full.getByRole('button', { name: 'MCP 连接设置' }).click();
    await full.getByRole('radio', { name: 'TAPD 独立配置' }).click();
    await full.getByRole('button', { name: '连接 TAPD', exact: true }).click();
    await full.getByText('需求描述').waitFor();
    assert.deepEqual(storage.get('preferences'), { source: 'file', workspace: '68905005' });
    await notify(page, 'preferences');
    await page.waitForFunction(() => !document.querySelector('main > header[inert]'));
    await page.waitForTimeout(160);
    await button('MCP 连接设置').click();
    assert.equal(await page.getByRole('radio', { name: 'TAPD 独立配置' }).getAttribute('aria-checked'), 'true');
    assert.equal(calls.filter(({ name, input }) => name === 'tapd.connect' && input.source === 'file').length, 2);
    assert.equal(await full.getByRole('dialog').count(), 0);
    assert.deepEqual(errors, []);
    assertScope(calls);
  });
}
