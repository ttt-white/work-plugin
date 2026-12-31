import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, webkit } from 'playwright';
import { fixture, previewData } from './fixture.mjs';
import { runSamples } from '../../ui/shared/contracts/runs.ts';
let chrome, safari;
before(async () => {
  chrome = await chromium.launch();
  safari = await webkit.launch();
});
after(async () => {
  await chrome?.close();
  await safari?.close();
});
const ui = async (t, options = {}, engine = chrome) => {
  const v = await fixture(engine, options);
  t.after(() => v.close());
  await v.f
    .getByRole('heading', { name: options.surface === 'panel' ? '网页测试' : '用例库', exact: true, includeHidden: true })
    .first()
    .waitFor({ state: 'attached' });
  if (options.surface !== 'panel') await v.f.locator('[aria-label="用例名称"]').waitFor();
  return v;
};
const textBox = (f, name) => f.getByRole('textbox', { name, exact: true });
for (const engine of ['chromium', 'webkit']) {
  test(engine + ' · 属性使用右侧 Panel，关闭丢弃临时编辑，支持嵌套选项与焦点恢复', async (t) => {
    const v = await ui(t, { methods: previewData().methods, width: 1160 }, engine === 'webkit' ? safari : chrome);
    const { f, page, click, button } = v;
    const popup = f.getByRole('dialog');
    const tags = textBox(f, '标签');
    const origin = button('编辑属性');
    assert.equal(await textBox(f, '用例名称').evaluate((element) => getComputedStyle(element).fontSize), '20px');
    await origin.click();
    await popup.waitFor();
    assert.equal(await popup.getAttribute('data-side'), 'right');
    assert.deepEqual(await popup.evaluate((element) => [element.offsetWidth, getComputedStyle(element).right]), [560, '0px']);
    assert.equal(await f.locator('[data-slot=sheet-overlay]').count(), 1);
    const originalTags = await tags.inputValue();
    const metrics = await tags.evaluate((element) => ({ height: element.getBoundingClientRect().height, font: getComputedStyle(element).fontSize }));
    assert.deepEqual(metrics, { height: 32, font: '13px' });
    assert.equal(await button('应用到草稿').evaluate((element) => element.getBoundingClientRect().height), 28);
    assert.equal(await popup.locator('[data-panel-body]').evaluate((element) => getComputedStyle(element).paddingLeft), '20px');
    assert.equal(await popup.getByRole('heading').evaluate((element) => getComputedStyle(element).fontSize), '14px');
    await tags.fill('未保存的属性');
    await page.keyboard.press('Escape');
    await popup.waitFor({ state: 'hidden' });
    assert.ok(await origin.evaluate((element) => document.activeElement === element));
    await origin.click();
    assert.equal(await tags.inputValue(), originalTags);
    await tags.fill('取消会丢弃');
    await page.mouse.click(10, 200);
    assert.ok(await popup.isVisible());
    assert.equal(await tags.inputValue(), '取消会丢弃');
    await popup.getByRole('button', { name: '取消', exact: true }).click();
    await popup.waitFor({ state: 'hidden' });
    assert.ok(await origin.evaluate((element) => document.activeElement === element));
    await origin.click();
    assert.equal(await tags.inputValue(), originalTags);
    await f.getByRole('combobox', { name: '优先级', exact: true }).click();
    await f.getByRole('option', { name: 'P1', exact: true }).click();
    await f.getByRole('listbox').waitFor({ state: 'hidden' });
    assert.ok(await popup.isVisible());
    await page.keyboard.press('Escape');
    await popup.waitFor({ state: 'hidden' });
    await origin.click();
    await v.check();
    await v.shot(engine + '-compact-properties');
    await page.keyboard.press('Escape');
    assert.equal(v.calls.filter(({ method }) => method === 'testing.assets.save').length, 0);
    await click('测试设置');
    await f.locator('[data-slot=sheet-overlay]').waitFor();
    assert.equal(await f.getByRole('dialog').getAttribute('data-side'), 'right');
  });
}
const openDialog = (f) => f.getByRole('dialog').waitFor();
async function escapeDialog(v) {
  await v.page.keyboard.press('Escape');
  await v.f.getByRole('dialog').waitFor({ state: 'hidden' });
}
for (const [engine, width, dark] of [
  ['chromium', 1360, false],
  ['webkit', 360, true],
  ['chromium', 360, false],
  ['webkit', 940, false],
]) {
  test(engine + ' ' + width + ' · 用例、视口、检查、历史、弹窗与主题', async (t) => {
    const { methods } = previewData();
    const v = await ui(t, { methods, width, dark, height: width === 360 ? 740 : 850 }, engine === 'webkit' ? safari : chrome);
    const { f, button, click, check, shot } = v;
    const small = width < 1030;
    await f.getByText('通过 7', { exact: true }).first().waitFor({ state: 'attached' });
    const key = width === 1360 ? 'editor' : engine + width;
    await check();
    await shot(key);
    if (width === 360) {
      const code = textBox(f, 'Playwright 脚本');
      assert.ok(await code.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    }
    await click('测试设置');
    await openDialog(f);
    await check();
    await escapeDialog(v);
    await click('录制网页操作');
    await openDialog(f);
    assert.ok(await button('开始录制').isDisabled());
    await check();
    await escapeDialog(v);
    await click('编辑属性');
    await openDialog(f);
    await check();
    await escapeDialog(v);
    if (small) await click('检查');
    await click('配置套件与视口');
    await openDialog(f);
    await click('视口 0');
    await click('桌面和手机 × 浅深色');
    await f.getByText(/1 个用例 · 8 次执行/).waitFor();
    await check();
    await shot(key + '-matrix');
    await click('页面检查');
    await f.getByRole('switch', { name: '启用视觉回归' }).click();
    await click('添加规则');
    await check();
    await escapeDialog(v);
    await click('执行证据');
    await f.getByText('订单状态与预期不符', { exact: false }).first().waitFor();
    await check();
    await click('仅复测此行');
    await openDialog(f);
    await f.getByText('共 1 次执行').waitFor();
    await check();
    await escapeDialog(v);
    const retry = v.calls.find((x) => x.method === 'testing.runs.preview');
    assert.deepEqual(retry.payload.request, { retryID: runSamples.detail.runId, caseIDs: ['r7'] });
    await click('资产');
    await f.getByText('测试资产', { exact: true }).waitFor();
    await check();
    await click('编辑套件 订单多端回归');
    await openDialog(f);
    await check();
    await escapeDialog(v);
    await click('历史');
    await f.locator('.history-grid').waitFor();
    await check();
    await shot(key + '-history');
    await click('质量');
    await check();
    assert.equal(v.calls.filter((x) => x.method === 'testing.runs.start').length, 0);
  });
}
test('真实 iframe 中的本地编辑、数据导入与缺少能力的降级', async (t) => {
  const v = await ui(t);
  const { f, click, button, shot } = v;
  await shot('blank');
  await click('订单示例');
  await click('数据 2');
  await f
    .locator('input[aria-label="选择数据文件"]')
    .setInputFiles({ name: 'orders.csv', mimeType: 'text/csv', buffer: Buffer.from('order\n001\n002') });
  await f.getByText('共 2 行 · order', { exact: true }).waitFor();
  assert.match(await textBox(f, 'JSON 数组或 CSV').inputValue(), /001/);
  await click('脚本');
  await click('保存用例');
  await f.getByText('已保存', { exact: true }).first().waitFor();
  await click('预览运行');
  await openDialog(f);
  await f.getByText('暂时无法运行', { exact: true }).first().waitFor();
  await escapeDialog(v);
  await click('导出');
  await openDialog(f);
  const data = JSON.parse(await f.locator('textarea[readonly]').first().inputValue());
  assert.match(JSON.stringify(data), /001/);
  assert.equal(data.cases.length, 1);
  await escapeDialog(v);
  await click('用例操作');
  await f.getByRole('menuitem', { name: '复制为新草稿' }).click();
  assert.equal(await textBox(f, '用例名称').inputValue(), '订单查询 副本');
  assert.equal(v.calls.length, 0);
  await v.check();
});
test('键盘焦点、中文组合输入、双执行器可视化偏好与筛选后隐藏选择', async (t) => {
  const { methods } = previewData(),
    v = await ui(t, { methods, dark: true, width: 1280 });
  const { click, f, page, button } = v;
  const script = textBox(f, 'Playwright 脚本'),
    name = textBox(f, '用例名称');
  await f.getByRole('switch', { name: '显示浏览器窗口' }).click();
  await script.fill('await page.title()');
  await click('切换至 ego lite');
  const ego = textBox(f, 'ego lite 脚本');
  assert.match(await ego.inputValue(), /page.fill/);
  await ego.fill('');
  await f.getByText(/缺少 ego lite 脚本/).waitFor();
  await click('切换至 Playwright');
  assert.equal(await script.inputValue(), 'await page.title()');
  assert.equal(await f.getByRole('switch', { name: '显示浏览器窗口' }).getAttribute('aria-checked'), 'true');
  await click('切换至 ego lite');
  assert.equal(await ego.inputValue(), '');
  await click('切换至 Playwright');
  await f.getByRole('checkbox', { name: '勾选 订单查询' }).check();
  await textBox(f, '搜索用例').fill('会员权益');
  await f.getByText('已选 1 · 隐藏 1').waitFor();
  await click('会员权益展示');
  await click('清空搜索');
  await f.getByRole('button', { name: /订单查询.*未保存/ }).click();
  assert.equal(await script.inputValue(), 'await page.title()');
  await name.focus();
  await name.evaluate((el) => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, isComposing: true, bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true, bubbles: true }));
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '订单' }));
  });
  assert.ok(!v.calls.some((x) => x.method === 'testing.assets.save' || x.method === 'testing.runs.preview'));
  await name.fill('查询已支付订单');
  await page.keyboard.press('Control+s');
  await f.getByText('已保存', { exact: true }).first().waitFor();
  assert.equal(v.calls.find((x) => x.method === 'testing.assets.save').payload.case.name, '查询已支付订单');
  const trigger = button('测试设置');
  await trigger.focus();
  await page.keyboard.press('Enter');
  await openDialog(f);
  await page.keyboard.press('Tab');
  assert.ok(await f.getByRole('dialog').evaluate((el) => el.contains(document.activeElement)));
  await escapeDialog(v);
  await f.locator('[aria-label="测试设置"]:focus').waitFor({ state: 'attached' });
  await v.shot('editor-dark');
  await v.check();
});
test('录制只生成可核对草稿，拒绝审阅、撤权和隐藏不触发重提', async (t) => {
  const { methods } = previewData();
  Object.assign(methods, {
    'testing.capture.start': () => ({ jobId: 'record-1' }),
    'testing.capture.finish': () => ({ status: 'done', result: 'await page.title()' }),
    'testing.jobs.get': () => ({ status: 'running' }),
    'testing.jobs.cancel': () => ({ status: 'cancelled' }),
    'testing.runs.start': () => {
      throw Error('已取消本次审阅');
    },
  });
  const v = await ui(t, { methods });
  const { f, click, calls, emit } = v;
  await click('录制网页操作');
  await click('开始录制');
  await click('结束录制');
  await f.getByText('核对录制结果').first().waitFor();
  await v.check();
  await escapeDialog(v);
  assert.ok(!calls.some((x) => x.method === 'testing.assets.save'));
  await click('运行套件 订单多端回归');
  await f.getByText('共 8 次执行').waitFor();
  await v.shot('preview');
  await click('确认执行');
  await f.getByText(/已取消本次审阅/).waitFor();
  assert.equal(calls.filter((x) => x.method === 'testing.runs.start').length, 1);
  await click('运行套件 订单多端回归');
  await openDialog(f);
  await emit(
    'host.methodsChanged',
    Object.keys(methods).filter((m) => m !== 'testing.runs.start'),
  );
  await f.getByRole('dialog').waitFor({ state: 'hidden' });
  await f.getByText(/可用权限已变化/).waitFor();
  await emit('visibility.changed', { visible: false });
  const count = calls.length;
  await emit('testing.assets.changed', {});
  await emit('testing.runs.changed', {});
  assert.equal(calls.length, count);
  await emit('visibility.changed', { visible: true });
  await v.check();
});
test('360 像素侧栏、停止指定批次与打开整页', async (t) => {
  const { history, methods } = previewData();
  history.items[0].status = 'running';
  history.items[0].counts = { running: 1, pending: 3, passed: 3, failed: 1 };
  history.used = 1;
  const v = await ui(t, { methods, width: 360, height: 710, surface: 'panel', dark: true });
  await v.button('停止').waitFor();
  await v.shot('panel');
  await v.check();
  await v.f.getByRole('button', { name: /订单多端回归/ }).click();
  await v.f
    .getByText(/数据 1/)
    .first()
    .waitFor();
  await v.check();
  await v.click('停止');
  await v.click('打开用例库');
  assert.deepEqual(v.calls.find((x) => x.method === 'testing.runs.stop').payload, { runId: history.items[0].runId });
  assert.ok(v.calls.some((x) => x.method === 'work.openPage'));
});
test('运行组件 · 只在复用的浏览器缺少录屏支持时提供修复入口', async (t) => {
  const { methods } = previewData();
  let ready = false;
  const status = () => ({ tools: true, shared: true, browsers: { chrome: true, ffmpeg: ready } });
  methods['testing.runtime.status'] = status;
  methods['testing.runtime.ensure'] = ({ component }) => {
    assert.equal(component, 'ffmpeg');
    ready = true;
    return status();
  };
  const v = await ui(t, { methods, width: 360, height: 800 });
  const dialog = v.f.getByRole('dialog');
  await v.click('测试设置');
  await dialog.getByRole('button', { name: '检查运行组件' }).click();
  const repair = dialog.getByText('补齐录屏支持', { exact: true });
  await repair.waitFor();
  assert.doesNotMatch(await dialog.innerText(), /ffmpeg/i);
  await repair.locator('..').getByRole('button', { name: '准备' }).click();
  await repair.waitFor({ state: 'hidden' });
  await dialog.getByText('Chromium 可视化').waitFor();
  assert.doesNotMatch(await dialog.innerText(), /ffmpeg|录屏支持/i);
  assert.equal(ready, true);
  await v.check();
});
test('首次启动 · 组件未准备时，拒绝安装可重试并保留编辑草稿', async (t) => {
  const { methods } = previewData();
  let ready = false,
    attempts = 0;
  const status = () => ({
    tools: ready,
    nodeVersion: '24.2.0',
    playwright: '1.66.1',
    midscene: '1.21.2',
    ego: false,
    browsers: {},
  });
  const list = methods['testing.assets.list'];
  Object.assign(methods, {
    'testing.assets.list': () => {
      if (!ready) throw Error('尚未准备匹配的网页测试运行包，或组件校验失败。请在 Work 中检查运行环境');
      return list();
    },
    'testing.runtime.status': status,
    'testing.runtime.ensure': ({ component }) => {
      assert.equal(component, 'tools');
      if (++attempts === 1) throw Error('已取消本次审阅');
      ready = true;
      return status();
    },
  });
  const v = await ui(t, { methods, width: 360, height: 800 });
  const { click, f, button } = v;
  await button('准备运行组件').waitFor();
  assert.ok(await button('保存用例').isDisabled());
  const field = textBox(f, '用例名称');
  await field.fill('准备组件前的草稿');
  await click('测试设置');
  await f.getByRole('dialog').getByRole('button', { name: '检查运行组件' }).click();
  const install = f.getByRole('dialog').getByRole('button', { name: '准备', exact: true }).first();
  await install.click();
  await f.getByText('已取消本次审阅').waitFor();
  await v.check();
  await escapeDialog(v);
  await click('准备运行组件');
  await install.click();
  await f.getByText('就绪', { exact: true }).waitFor();
  await v.check();
  await escapeDialog(v);
  await button('准备运行组件').waitFor({ state: 'hidden' });
  assert.equal(await field.inputValue(), '准备组件前的草稿');
  assert.ok(await button('保存用例').isEnabled());
  assert.equal(attempts, 2);
  assert.ok(!v.calls.some((c) => c.method === 'testing.runs.start' || c.method === 'testing.assets.save'));
});

test('工作区选择交由 Work，授权后加载旧用例，未保存时保护两个切换入口', async (t) => {
  let granted = false;
  const books = new Map();
  const methods = {
    'work.currentProject': () => (granted ? { displayName: '聊天项目' } : null),
    'work.openProjectPicker': () => ({ opened: true }),
    'work.setProjectSwitchBlocked': () => {},
    'workspace.readContext': () => ({ workspaceId: 'chat', displayName: 'chat' }),
    'storage.get': ({ key }) => books.get(key) ?? null,
    'storage.set': ({ key, value }) => { books.set(key, value); },
  };
  const v = await fixture(chrome, { methods });
  t.after(() => v.close());
  const { f, button, click, calls, emit } = v;
  const picker = button('切换工作区项目');
  const lastBlocked = () => calls.findLast((c) => c.method === 'work.setProjectSwitchBlocked')?.payload.blocked;
  const name = textBox(f, '用例名称');
  await f.getByText('选择工作区并统一授权', { exact: true }).waitFor();
  assert.equal(await name.count(), 0);
  assert.ok(!calls.some(({ method }) => method.startsWith('storage.')));
  const anchor = () => picker.evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  });
  assert.equal(await picker.getAttribute('aria-haspopup'), 'listbox');
  await picker.click();
  assert.deepEqual(calls.find((c) => c.method === 'work.openProjectPicker')?.payload, { anchor: await anchor() });
  granted = true;
  await emit('host.methodsChanged');
  await picker.getByText('聊天项目').waitFor();
  await f.getByRole('button', { name: /默认分组 0/ }).waitFor();
  await click('订单示例');
  await name.fill('11');
  await picker.click();
  await f.getByText(/有未保存的用例/).waitFor();
  assert.equal(lastBlocked(), true);
  assert.equal(calls.filter((c) => c.method === 'work.openProjectPicker').length, 1);
  await click('保存用例');
  await f.getByRole('checkbox', { name: '勾选 11' }).waitFor();
  await picker.press('ArrowDown');
  assert.equal(lastBlocked(), false);
  assert.deepEqual(calls.findLast((c) => c.method === 'work.openProjectPicker')?.payload, { anchor: await anchor() });
  assert.equal(calls.filter((c) => c.method === 'work.openProjectPicker').length, 2);
  await click('资产');
  await f.getByRole('button', { name: /^分组/ }).click();
  await click('编辑分组 默认分组');
  assert.equal(await textBox(f, '分组名称').inputValue(), '默认分组');
  await click('保存分组');
  await f.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal([...books.values()][0].assets.projects[0].name, '默认项目');
  await click('用例');
  granted = false;
  await emit('host.methodsChanged');
  await f.getByText('选择工作区并统一授权', { exact: true }).waitFor();
  assert.equal(await name.count(), 0);
  granted = true;
  await emit('host.methodsChanged');
  await picker.getByText('聊天项目').waitFor();
  assert.equal(await name.inputValue(), '11');
  await v.check();
});

for (const engine of ['chromium', 'webkit']) {
  test(engine + ' · 原位切换工作区保留编辑器外壳，分别读写各项目用例', async (t) => {
    let project = 'A';
    const books = new Map();
    const methods = {
      'work.enableProjectUpdates': () => {},
      'work.currentProject': () => ({ displayName: '项目 ' + project }),
      'work.openProjectPicker': () => ({ opened: true }),
      'workspace.readContext': () => ({ workspaceId: project, displayName: project }),
      'storage.get': ({ key }) => books.get(key) ?? null,
      'storage.set': ({ key, value }) => { books.set(key, value); },
    };
    const v = await ui(t, { methods }, engine === 'webkit' ? safari : chrome);
    const { f, click, button, emit } = v;
    const name = textBox(f, '用例名称');
    const editor = f.getByRole('article', { name: '用例编辑器', exact: true });
    await editor.evaluate((element) => { window.workspaceEditor = element; });
    for (const id of ['A', 'B']) {
      if (id !== project) {
        project = id;
        await emit('work.projectChanging');
        assert.equal(await f.locator('main').getAttribute('aria-busy'), 'true');
        await emit('work.projectChanged');
        await button('切换工作区项目').getByText('项目 ' + id, { exact: true }).waitFor();
        await f.getByRole('button', { name: /默认分组 0/ }).waitFor();
      }
      await click('订单示例');
      await name.fill(id + ' 的用例');
      await click('保存用例');
      await f.getByRole('checkbox', { name: '勾选 ' + id + ' 的用例', exact: true }).waitFor();
      assert.ok(await editor.evaluate((element) => window.workspaceEditor === element));
    }
    project = 'A';
    await emit('work.projectChanging');
    await emit('work.projectChanged');
    await f.getByRole('checkbox', { name: '勾选 A 的用例', exact: true }).waitFor();
    assert.equal(await name.inputValue(), 'A 的用例');
    assert.ok(await editor.evaluate((element) => window.workspaceEditor === element));
    assert.equal(books.size, 2);
    assert.equal(v.calls.filter(({ method }) => method === 'work.enableProjectUpdates').length, 1);
    await v.check();
  });
}
