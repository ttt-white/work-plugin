import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, webkit, type BrowserType, type Locator, type Page } from 'playwright';
import { testDocument } from './entry.mts';
import { extraJobs, fixture, records } from './fixtures.mts';

async function setup(t: TestContext, engine: BrowserType, narrow = false, failOnce = false, intents?: unknown[]) {
  const browser = await engine.launch();
  const errors: string[] = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  const page = await browser.newPage({
    viewport: { width: narrow ? 340 : 1140, height: 800 },
    reducedMotion: 'reduce',
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push(req.url());
  });
  page.setDefaultTimeout(4500);
  const { bridge, state, calls } = fixture();
  state.jobs.push(...extraJobs);
  await page.exposeFunction('bridge', async (name: string, input: unknown) => {
    if (name === 'work.openBuildAutomation' && intents) {
      intents.push(input);
      return true;
    }
    if (failOnce && name === 'build.catalog') {
      failOnce = false;
      throw Error('host offline');
    }
    return bridge(name, input);
  });
  await page.setContent(
    await testDocument({
      methods: intents ? ['plugin.request', 'work.openBuildAutomation'] : undefined,
      surface: narrow ? 'panel' : 'page',
      theme: narrow ? 'dark' : 'light',
    }),
  );
  const btn = (name: string) => page.getByRole('button', { name, exact: true });
  const input = (name: string) => page.getByRole('textbox', { name, exact: true });
  const check = (name: string) => page.getByRole('checkbox', { name, exact: true });
  return { page, btn, input, check, calls, state };
}
async function fits(page: Page) {
  const overflow = await page.evaluate(() => [
    document.documentElement.scrollWidth - innerWidth,
    document.documentElement.scrollHeight - innerHeight,
    window.scrollY,
  ]);
  assert.deepEqual(overflow, [0, 0, 0]);
}
async function bottom(area: Locator) {
  const top = await area.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert.ok(top > 0);
  return top;
}
async function inView(item: Locator, area: Locator) {
  const box = await item.boundingBox(),
    viewport = await area.boundingBox();
  assert.ok(box && viewport && box.y >= viewport.y && box.y + box.height <= viewport.y + viewport.height);
}
for (const engine of [chromium, webkit]) {
  test(engine.name() + ' · 窄屏内配置 MCP、失败恢复、保存重连和切回本机，授权不回填', async (t) => {
    const { page, btn, input, check, state } = await setup(t, engine, true);
    await check('前端 Web').waitFor();
    await btn('Jenkins 连接设置').click();
    const mode = page.getByRole('combobox', { name: '配置来源' });
    await mode.click();
    await page.getByRole('option', { name: '插件内配置', exact: true }).click();
    await input('MCP 地址').fill('http://remote.invalid/mcp');
    await page.getByLabel('Authorization（可选）', { exact: true }).fill('Bearer browser-only');
    await btn('保存并重新连接').click();
    await page.getByText(/请为 Jenkins MCP 配置/).waitFor();
    await input('MCP 地址').fill('https://example.invalid/mcp');
    await btn('保存并重新连接').click();
    await page.getByRole('heading', { name: 'Jenkins 连接设置', exact: true }).waitFor({ state: 'hidden' });
    await check('前端 Web').waitFor();
    await btn('Jenkins 连接设置').click();
    assert.equal(await input('MCP 地址').inputValue(), 'https://example.invalid/mcp');
    assert.equal(await page.getByLabel('Authorization（可选）', { exact: true }).inputValue(), '');
    assert.doesNotMatch(await page.locator('body').innerText(), /masterlink-ops|browser-only/);
    await fits(page);
    await page.keyboard.press('Escape');
    await page.getByRole('heading', { name: 'Jenkins 连接设置', exact: true }).waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Jenkins 连接设置');
    await btn('Jenkins 连接设置').click();
    await mode.click();
    await page.getByRole('option', { name: '读取本机配置', exact: true }).click();
    await btn('保存并重新连接').click();
    await check('前端 Web').waitFor();
    assert.equal(state.triggered, false);
    await fits(page);
  });
  test(engine.name() + ' · 自动化入口只传递当前巡检或构建草稿', async (t) => {
    const intents: unknown[] = [];
    const { page, btn, input, check, state } = await setup(t, engine, true, false, intents);
    await btn('添加定时巡检').click();
    await input('构建分支').fill('feature/task');
    await check('前端 Web').click();
    await btn('添加到自动化').click();
    await page.waitForTimeout(50);
    assert.equal(intents.length, 2);
    assert.match(JSON.stringify(intents[0]), /"mode":"inspect"/);
    const sent = intents[1] as { actionId: string; mode: string; draft: { values: Record<string, unknown> } };
    assert.deepEqual(
      [sent.actionId, sent.mode, sent.draft.values.BRANCH, sent.draft.values.cps_frontend],
      ['pipeline', 'build', 'feature/task', true],
    );
    assert.equal(state.triggered, false);
    await fits(page);
  });
  test(engine.name() + ' · 41 条流水线仅列表滚动，筛选、返回和重开定位正确', async (t) => {
    const { page, btn, input, check, calls } = await setup(t, engine, true);
    const picker = btn('切换流水线');
    const list = page.getByRole('region', { name: '流水线列表' });
    const editor = page.getByRole('region', { name: '构建状态与参数' });
    const search = input('搜索产品流水线');
    const last = btn('dt_demo_30');
    await page.setViewportSize({ width: 340, height: 540 });
    await btn('日志').waitFor();
    await input('构建分支').fill('feature/scroll');
    await check('前端 Web').click();
    const buttonBox = await picker.boundingBox();
    const position = await bottom(editor);
    assert.deepEqual(await picker.boundingBox(), buttonBox);
    await inView(btn('预览构建'), editor);
    await picker.click();
    await list.waitFor();
    assert.equal(await list.getByRole('button').count(), 41);
    await bottom(list);
    await inView(last, list);
    await btn('返回详情').click();
    assert.equal(await editor.evaluate((el) => el.scrollTop), position);
    await picker.click();
    await page.setViewportSize({ width: 478, height: 1230 });
    await page.waitForFunction(() => document.querySelector('main')?.clientHeight === 1230);
    const nav = page.getByRole('navigation');
    const fixed = [nav, btn('产品'), search, btn('刷新列表'), btn('返回详情')];
    const boxes = () => Promise.all(fixed.map((el) => el.boundingBox()));
    const before = await boxes();
    await list.hover();
    await page.mouse.wheel(0, 689);
    await page.waitForFunction(() => document.querySelector('[aria-label="流水线列表"]')!.scrollTop > 0);
    await bottom(list);
    assert.deepEqual(await boxes(), before);
    await fits(page);
    await search.fill('dt_demo');
    assert.equal(await list.evaluate((el) => el.scrollTop), 0);
    await search.fill('无匹配');
    await page.getByText('没有匹配结果').waitFor();
    await search.press('Escape');
    assert.equal(await input('构建分支').inputValue(), 'feature/scroll');
    assert.ok(await check('前端 Web').isChecked());
    assert.ok(await picker.evaluate((el) => el === document.activeElement));
    await page.keyboard.press('Enter');
    await search.waitFor();
    assert.equal(await search.inputValue(), '');
    await inView(page.getByRole('button', { name: /CPS 主线/ }), list);
    await bottom(list);
    await last.click();
    await page.getByRole('heading', { name: 'dt_demo_30' }).waitFor();
    assert.equal(await editor.evaluate((el) => el.scrollTop), 0);
    await picker.click();
    await list.waitFor();
    await inView(last, list);
    assert.equal(await last.getAttribute('aria-pressed'), 'true');
    assert.ok(await last.evaluate((el) => el === document.activeElement));
    await btn('项目').click();
    const project = input('输入项目简称或全称');
    await project.fill('示例'.repeat(40));
    await project.press('Enter');
    await page.getByRole('button', { name: /示例制造/ }).waitFor();
    await fits(page);
    await btn('返回详情').click();
    await page.getByRole('heading', { name: 'dt_demo_30' }).waitFor();
    await picker.click();
    await inView(last, list);
    assert.ok(await last.evaluate((el) => el === document.activeElement));
    assert.ok(calls.every((c) => !c.tool.startsWith('trigger') && c.tool !== 'get_project'));
  });
  test(engine.name() + ' · 项目加载更多时列表不跳动，取消切换后保留已加载的页和选中项', async (t) => {
    const { page, btn, input, calls, state } = await setup(t, engine, true);
    state.projects.unshift(
      ...Array.from({ length: 40 }, (_, i) => ({
        short_name: 'site_' + i,
        full_name: '示例工厂 ' + i,
        version: '9.3',
        status: 0,
      })),
    );
    const list = page.getByRole('region', { name: '流水线列表' });
    const selected = list.getByRole('button', { name: /示例制造/ });
    const search = input('输入项目简称或全称');
    await btn('切换流水线').click();
    await btn('项目').click();
    await search.fill('示例');
    await search.press('Enter');
    await btn('显示更多').waitFor();
    const position = await bottom(list);
    const fixed = await search.boundingBox();
    await btn('显示更多').click();
    await selected.waitFor();
    assert.equal(await list.evaluate((el) => el.scrollTop), position);
    assert.deepEqual(await search.boundingBox(), fixed);
    await selected.click();
    await page.getByRole('heading', { name: '示例制造' }).waitFor();
    await btn('切换流水线').click();
    await btn('产品').click();
    await input('搜索产品流水线').fill('无匹配');
    await btn('返回详情').click();
    await btn('切换流水线').click();
    assert.equal(await search.inputValue(), '示例');
    assert.equal(await list.getByRole('button').count(), 41);
    await inView(selected, list);
    assert.equal(await selected.getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    assert.deepEqual(
      calls.filter((v) => v.tool === 'list_projects').map((v) => v.args.offset),
      [0, 30],
    );
    await fits(page);
  });
  test(engine.name() + ' · 双栏独立滚动，缩小窗口后能选中末条并返回', async (t) => {
    const { page, btn } = await setup(t, engine);
    const list = page.getByRole('region', { name: '流水线列表' });
    const editor = page.getByRole('region', { name: '构建状态与参数' });
    await page.setViewportSize({ width: 960, height: 500 });
    await btn('日志').waitFor();
    const offset = await bottom(list);
    const detailOffset = await bottom(editor);
    assert.equal(await list.evaluate((el) => el.scrollTop), offset);
    await list.evaluate((el) => (el.scrollTop = 0));
    assert.equal(await editor.evaluate((el) => el.scrollTop), detailOffset);
    await page.setViewportSize({ width: 320, height: 210 });
    await btn('切换流水线').click();
    await page.waitForFunction(() => document.querySelector('main')?.clientHeight === 210);
    await bottom(list);
    await inView(btn('dt_demo_30'), list);
    await fits(page);
    await btn('dt_demo_30').click();
    await page.getByRole('heading', { name: 'dt_demo_30' }).waitFor();
    assert.equal(await editor.evaluate((el) => el.scrollTop), 0);
    await fits(page);
  });
  test(engine.name() + ' · 产品查询、键盘取消、常用配置、确认并跟踪失败、筛选日志和复用', async (t) => {
    const { page, btn, input, check, calls, state } = await setup(t, engine);
    await check('前端 Web').waitFor();
    assert.equal(await input('构建分支').inputValue(), '9.3.0.release');
    assert.equal(await btn('预览构建').isDisabled(), true);
    await check('前端 Web').click();
    await input('构建分支').fill('a..b');
    assert.equal(await btn('预览构建').isDisabled(), true);
    await input('构建分支').fill('feature/review');
    await input('镜像标签').fill('test-42');
    await btn('预览构建').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText(/cps-web-stable:test-42/).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () => document.activeElement?.textContent?.includes('预览构建') && document.activeElement.tagName === 'BUTTON',
    );
    assert.equal(state.triggered, false);
    await btn('保存为常用').click();
    await input('流水线名称').fill('日常发版');
    await btn('保存').click();
    await page.getByRole('heading', { name: '日常发版' }).waitFor();
    assert.equal(state.triggered, false);
    await btn('编辑常用').click();
    await input('流水线名称').fill('前端验收');
    await btn('保存').click();
    await page.getByRole('heading', { name: '前端验收' }).waitFor();
    await btn('产品').click();
    await input('搜索产品流水线').fill('dt_cps_dmp');
    await page.getByRole('button', { name: /CPS DMP/ }).click();
    assert.equal(await check('DMP 全量包').isChecked(), true);
    await page.getByRole('button', { name: /常用 1/ }).click();
    await check('前端 Web').waitFor();
    assert.equal(await check('前端 Web').isChecked(), true);
    assert.equal(await input('镜像标签').inputValue(), 'test-42');
    await btn('预览构建').click();
    await dialog.getByText(/BRANCH=feature\/review/).waitFor();
    state.success = false;
    await dialog.getByRole('button', { name: '确认构建', exact: true }).click();
    await page.getByText(/error TS2339/).waitFor();
    assert.equal(calls.filter((v) => v.tool === 'trigger_dev_build').length, 1);
    assert.equal(calls.filter((v) => v.tool === 'get_build_log').length, 1);
    assert.doesNotMatch(await page.locator('body').innerText(), /BEHIND_THE_SCENES/);
    await input('筛选日志行').fill('pipeline');
    assert.doesNotMatch(await page.locator('pre').innerText(), /error TS2339/);
    await btn('排障草稿').click();
    assert.match(await input('任务草稿').inputValue(), /未附日志/);
    await input('任务草稿').fill('保留本次排障笔记');
    await btn('离线对照').click();
    await btn('执行记录').click();
    await btn('排障草稿').click();
    assert.equal(await input('任务草稿').inputValue(), '保留本次排障笔记');
    await btn('复用参数').click();
    await check('前端 Web').waitFor();
    assert.equal(await input('构建分支').inputValue(), 'feature/review');
    await page.getByRole('button', { name: /常用 1/ }).click();
    await btn('移除常用流水线').click();
    await btn('确认移除').click();
    await page.getByText('尚未保存流水线').waitFor();
    await fits(page);
  });
  test(engine.name() + ' · Worker 恢复、侧栏切换、项目搜索与部署确认、当前工作负载', async (t) => {
    const { page, btn, input, check, calls, state } = await setup(t, engine, true, true);
    await btn('重新连接').click();
    await check('前端 Web').click();
    await btn('切换流水线').click();
    await btn('项目').click();
    const search = input('输入项目简称或全称');
    await search.fill('示例制造');
    await search.dispatchEvent('compositionstart');
    await search.press('Enter');
    assert.equal(calls.filter((v) => v.tool === 'list_projects').length, 0);
    await search.dispatchEvent('compositionend');
    await search.press('Enter');
    await page.getByRole('button', { name: /示例制造/ }).click();
    assert.equal(await check('前端 Web').isChecked(), false);
    await check('后端 API').click();
    const deploy = page.getByRole('switch', { name: '构建后部署到测试环境' });
    assert.equal(await deploy.getAttribute('aria-checked'), 'false');
    await deploy.click();
    await btn('预览构建').click();
    await page
      .getByRole('dialog')
      .getByText(/deploy=true/)
      .waitFor();
    assert.equal(await btn('确认执行').isDisabled(), true);
    await page.getByRole('dialog').getByRole('checkbox').click();
    assert.equal(state.triggered, false);
    await fits(page);
    await btn('确认执行').click();
    await page.getByText('demo/cps-web:latest').waitFor();
    assert.deepEqual(calls.find((v) => v.tool === 'trigger_build')?.args, {
      short_name: 'wmzn',
      params: { deploy: true, cps_api: true },
    });
    await btn('流水线').click();
    await btn('切换流水线').click();
    await btn('产品').click();
    await page.getByRole('button', { name: /CPS 主线/ }).click();
    assert.equal(await check('前端 Web').isChecked(), true);
    await fits(page);
  });
}
test('快速切换流水线时忽略过时的返回，离线页面不发构建请求', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1050, height: 760 } });
  page.setDefaultTimeout(4000);
  const { bridge, calls } = fixture(records());
  const deferred = Promise.withResolvers<void>();
  await page.exposeFunction('bridge', async (name: string, data: { key?: string }) => {
    if (name === 'build.describe' && data.key === 'dt_cps_mono') await deferred.promise;
    return bridge(name, data);
  });
  await page.setContent(await testDocument());
  await page.getByRole('button', { name: /CPS DMP/ }).click();
  await page.getByRole('checkbox', { name: 'DMP 全量包' }).waitFor();
  deferred.resolve();
  await page.getByRole('button', { name: '离线对照' }).click();
  await page.getByRole('button', { name: '查看离线示例' }).click();
  await page.getByRole('textbox', { name: '任务草稿' }).fill('草稿内容');
  await page.getByRole('button', { name: '流水线', exact: true }).click();
  await page.getByRole('checkbox', { name: 'DMP 全量包' }).waitFor();
  await page.getByRole('button', { name: '离线对照' }).click();
  assert.equal(await page.getByRole('textbox', { name: '任务草稿' }).inputValue(), '草稿内容');
  assert.ok(calls.every((c) => !c.tool.startsWith('trigger')));
});
