import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { preview } from 'vite';
import { webkit, chromium } from 'playwright';
import { localSite } from './local-site.mjs';
import { pathToFileURL } from 'node:url';
const { desktop } = await import(pathToFileURL(join(process.cwd(), 'tests/browser/support/desktop.mjs')));
// Only the trusted main frame can translate Work calls to the test process.
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity }),
  messages = lines[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await messages.next()).value);
const fixture = await receive();
const { web, origin, counts } = await localSite(fixture);
process.stdout.write(JSON.stringify({ op: 'origin', raw: origin }) + '\n');
assert.equal((await receive()).result, true);
const site = await preview({
  configFile: false,
  logLevel: 'silent',
  build: { outDir: process.env.WORK_PREVIEW_DIST || 'dist' },
  preview: { host: '127.0.0.1', port: 0, open: false },
});
const browser = await (fixture.engine === 'chromium' ? chromium : webkit).launch();
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1530, height: 945 } });
page.setDefaultTimeout(15000);
const errors = [],
  calls = [];
let queue = Promise.resolve();
page.on('pageerror', (e) => errors.push(e.message));
const url = site.resolvedUrls.local[0];
await page.route(/^https?:/, (route) => {
  const target = new URL(route.request().url());
  return target.origin === new URL(url).origin ? route.continue() : route.abort();
});
await page.exposeBinding('webTestHost', ({ frame }, data) => {
  if (frame !== page.mainFrame()) throw Error('trusted parent required');
  calls.push(data.method === 'plugin.request' ? JSON.parse(data.raw).name : data.method || data.op);
  const next = queue.then(async () => {
    process.stdout.write(JSON.stringify(data) + '\n');
    const reply = await receive();
    if (reply.error) throw Error(reply.error);
    return reply.result;
  });
  queue = next.catch(() => {});
  return next;
});
function setup({ release, html, workModels, catalog, grants }) {
  const api = window.mygo.callWith;
  const data = {
    project: '/alpha',
    identity: 'alpha',
    epoch: '1',
    installed: [{ current: release, enabled: true, trusted: true, running: true, grants, settings: {} }],
    bundles: [],
    logs: [],
    catalogs: [],
    selected: {},
    checked: 0,
    checking: false,
    autoCheck: false,
  };
  window.mygo.callWith = async (name, args, options) => {
    if (workModels && name === 'AppService.Catalog') return { models: catalog, unavailable: [] };
    if (name === 'PluginService.List') return structuredClone(data);
    if (name === 'PluginService.Asset') return html;
    if (name === 'PluginService.Methods') return window.webTestHost({ op: 'methods', instance: args[3] });
    if (name === 'PluginService.FrameCall')
      return window.webTestHost({ op: 'call', instance: args[2], method: args[3], raw: args[4] });
    if (name === 'PluginService.DetachFrame') return window.webTestHost({ op: 'detach', instance: args[0] });
    return name.startsWith('PluginService.') ? '' : api(name, args, options);
  };
}
const capture = (name) =>
  page.screenshot({
    path: join(process.env.TRIAL_SHOTS, 'work-' + fixture.engine + '-' + name + '.png'),
    animations: 'disabled',
  });
const frame = page.frameLocator('#plugin-page iframe');
const button = (name) => frame.getByRole('button', { name, exact: true });
async function selectDestination() {
  await frame.getByRole('combobox', { name: '导出目录' }).click();
  await frame.getByRole('option', { name: /exports$/ }).click();
}
try {
  await page.addInitScript({
    content:
      'if(window===window.top){(' +
      desktop.toString() +
      ')(' +
      JSON.stringify({
        theme: fixture.engine === 'webkit' ? 'dark' : 'light',
        agent: 'codex',
        leftSidebarView: 'workspaces',
      }) +
      ');(' +
      setup.toString() +
      ')(' +
      JSON.stringify(fixture) +
      ');}',
  });
  await page.goto(url);
  await page.locator('[data-app-rail-item="panel:local.test-trial/trial"]').click();
  await frame.locator('#address').fill(origin + '/');
  await frame.locator('#prompt').fill('在待办事项中添加「准备周报」，按回车提交。');
  await frame.locator('#outcome').fill('待办列表中出现「准备周报」');
  await frame.locator('#browser').click();
  await frame.getByRole('option', { name: '无头' }).click();
  await frame.getByText('草稿已保存', { exact: true }).waitFor();
  await button('核对试跑').waitFor();
  assert.match(await frame.locator('#prompt').inputValue(), /准备周报/);
  await button('运行环境').click();
  const environment = frame.getByRole('dialog', { name: '运行环境' });
  await environment.getByText('Chromium', { exact: true }).waitFor();
  assert.doesNotMatch(await environment.innerText(), /ffmpeg/i);
  const source = (name) => frame.getByRole('tab', { name, exact: true });
  const pi = fixture.engine === 'chromium';
  const name = pi ? 'MiniMax-M3.1-Flash' : 'GPT-5';
  const level = pi ? '极高' : '高';
  const search = page.getByPlaceholder('搜索所有智能体和模型…');
  async function chooseWorkModel(trigger, captureMenu = false) {
    await trigger.click({ timeout: 30000 });
    await search.fill(name);
    await page.getByRole('listbox').getByText(pi ? name + ' · MiniMax (China)' : name, { exact: true }).click();
    const effort = page.getByRole('button', { name: level, exact: true });
    await effort.click();
    await page.locator('button[aria-pressed=true]').filter({ hasText: new RegExp('^' + level + '$') }).waitFor();
    if (captureMenu) {
      await search.fill('');
      if (pi) await page.getByRole('listbox').getByText('MiniMax-M4 · MiniMax (China)', { exact: true }).waitFor();
      await capture('work-models');
    }
    if (captureMenu) await page.mouse.click(760, 18);
    else await page.keyboard.press('Escape');
    await search.waitFor({ state: 'hidden' });
  }
  if (fixture.workModels) {
    // The first selection goes through the task itself, before any credentials are entered.
    await frame.locator('#work-vision:enabled').waitFor({ timeout: 30000 });
    await button('完成').click();
    const direct = button('测试模型');
    await direct.click();
    await search.waitFor();
    await page.keyboard.press('Escape');
    await search.waitFor({ state: 'hidden' });
    assert.equal(calls.includes('trial.models.select'), false);
    await chooseWorkModel(direct, true);
    await direct.getByText(new RegExp(name)).waitFor();
    await frame.getByText('推理强度 ' + level, { exact: true }).waitFor();
    assert.equal(calls.filter((method) => method === 'trial.models.select').length, 1);
    assert.equal(await frame.getByRole('dialog').count(), 0);
    await capture('work-selected');
    await button('运行环境').click();
    assert.ok((await button('智能体与模型').innerText()).includes(name));
  }
  await source('自定义').click();
  await frame.getByLabel('模型服务地址').fill(origin + '/v1');
  await frame.getByLabel('模型 ID').fill('deepseek-flash');
  await frame.getByLabel('API 密钥').fill('local-fixture-only');
  await button('应用自定义模型').click();
  assert.equal(await frame.locator('#model-key').inputValue(), '');
  await frame.getByText('deepseek-flash', { exact: true }).first().waitFor();
  if (fixture.workModels) {
    await source('Work 模型').click();
    await chooseWorkModel(button('智能体与模型'));
    await button('应用模型').click();
    await button('完成').waitFor();
    assert.ok(calls.includes('trial.models.list'));
    assert.equal(counts.model + counts.visits, 0);
  }
  const policy = frame.getByRole('combobox', { name: '连续录屏' });
  await policy.getByText('关闭', { exact: true }).first().waitFor();
  await policy.click();
  await frame.getByRole('option', { name: '全部保留' }).click();
  await policy.getByText('全部保留', { exact: true }).first().waitFor();
  assert.doesNotMatch(await environment.innerText(), /ffmpeg/i);
  await capture('recording');
  await button('完成').click();
  async function launch(yes) {
    await button('核对试跑').click();
    const panel = frame.getByRole('dialog', { name: '核对 AI 试跑' });
    await panel.getByText(/准备周报/).first().waitFor();
    assert.equal(calls.includes('trial.runs.start'), false);
    if (fixture.workModels) await panel.getByText(new RegExp(name + '.*推理强度 ' + level)).first().waitFor();
    if (yes) await capture('review');
    await panel.getByRole('button', { name: yes ? '确认试跑' : '取消' }).click();
    await panel.waitFor({ state: 'hidden' });
  }
  await launch(false);
  assert.equal(counts.visits + counts.model, 0);
  await launch(true);
  const passed = frame.getByText('AI 试跑通过，V1 待复跑', { exact: true });
  await passed.or(button('分析失败')).first().waitFor({ timeout: 45000 });
  assert.ok(await passed.isVisible());
  assert.equal(counts.added, 1);
  assert.ok(counts.model >= 4);
  if (fixture.workModels) assert.ok(counts.images > 0);
  const model = counts.model;
  async function verifyVideo(entry = '播放视频', save = false) {
    const before = calls.filter((name) => name === 'trial.video.read').length;
    await button(entry).click();
    const video = frame.getByAltText('连续录屏画面');
    await video.waitFor();
    assert.ok(await video.evaluate(async (v) => { await v.decode().catch(() => {}); return v.naturalWidth > 0 && v.naturalHeight > 0; }));
    const slider = frame.getByRole('slider', { name: '录屏进度' });
    await frame.locator('[role=slider][aria-label="录屏进度"]:not([aria-valuenow="0"])').waitFor();
    const total = Number(await slider.getAttribute('aria-valuemax'));
    assert.ok(total > 0 && calls.filter((name) => name === 'trial.video.read').length > before);
    await button('全屏播放').click();
    const dialog = frame.getByRole('dialog', { name: '连续录屏' });
    await dialog.getByAltText('连续录屏画面').waitFor();
    assert.ok(await dialog.evaluate((el) => el.clientWidth === innerWidth && el.clientHeight === innerHeight));
    if (await button('暂停录屏').isVisible()) await button('暂停录屏').click();
    await slider.press('Home');
    await frame.locator('[role=slider][aria-label="录屏进度"][aria-valuenow="0"]').waitFor();
    await capture('video');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    if (save) {
      await button('导出视频').click();
      await selectDestination();
      await button('保存 WebM').click();
      await frame.getByText(/已导出 .*webm/).waitFor();
    }
    await button('关闭录屏').click();
    console.error(fixture.engine, 'plugin playback and seek', total, 'ms');
  }
  await verifyVideo('播放视频', true);
  await frame.getByRole('tab', { name: /脚本草稿/ }).click();
  const editor = frame.locator('#scriptBody');
  assert.match(await editor.inputValue(), /准备周报/);
  if ((await editor.inputValue()).includes('请把上面的中文预期补充为 expect 断言')) {
    await frame.locator('#checkText').fill('准备周报');
    await button('补入断言').click();
  }
  assert.match(await editor.inputValue(), /await expect/);
  await button('复跑脚本').click();
  await frame.getByRole('checkbox').click();
  await button('确认复跑').click();
  await frame.getByText(/AI 试跑通过，V[12] 复跑通过/).waitFor({ timeout: 30000 });
  assert.equal(counts.added, 2);
  await verifyVideo();
  assert.equal(counts.model, model);
  await capture('done');
  await button('运行历史').click();
  await frame.getByRole('dialog').getByRole('button', { name: /AI 试跑/ }).click();
  await frame.getByText('历史记录 · 只读', { exact: true }).waitFor();
  const record = frame.getByRole('region', { name: 'AI 试跑记录' });
  if (fixture.workModels) {
    await record.getByText(new RegExp(name + '.*推理强度 ' + level)).waitFor();
    assert.doesNotMatch(await record.innerText(), /work\/(pi|codex)\//);
  } else await record.getByText('deepseek-flash', { exact: true }).waitFor();
  await frame.getByRole('list', { name: '执行步骤' }).getByRole('button', { name: /输入文字/ }).first().click();
  await button('放大截图').click();
  const enlarged = frame.getByRole('dialog', { name: /输入文字/ });
  await enlarged.getByRole('img').waitFor();
  assert.equal(await frame.locator('[data-panel-surface="drawer"]').count(), 0);
  assert.ok(await enlarged.evaluate((el) => el.clientWidth === innerWidth && el.clientHeight === innerHeight));
  await capture('screenshot-expanded');
  await page.keyboard.press('Escape');
  await enlarged.waitFor({ state: 'hidden' });
  await frame.locator('[aria-current="step"]').filter({ hasText: '输入文字' }).waitFor();
  await capture('history');
  await verifyVideo('从此步播放视频');
  await button('返回当前任务').click();
  await frame.getByRole('tab', { name: /脚本草稿/ }).click();
  const verified = await editor.inputValue();
  await button('另存用例').click();
  await frame.locator('#saveName').fill('周报回归');
  await button('确认另存').click();
  await frame.getByText('已另存为新用例「周报回归」。', { exact: true }).waitFor();
  assert.ok(calls.includes('trial.assets.save'));
  await button('导出').click();
  const exported = await frame.locator('#exportContent').inputValue();
  assert.ok(exported.includes(verified));
  assert.ok(exported.includes('await page.goto(' + JSON.stringify(origin + '/')));
  assert.match(exported, /import .* from '@playwright\/test'/);
  await selectDestination();
  await button('保存文件').click();
  await frame.getByText('已导出测试文件。').waitFor();
  await button('新建试跑').click();
  await frame.getByRole('dialog').getByRole('button', { name: '新建试跑' }).click();
  await button('我的用例').click();
  await frame.getByRole('dialog').getByRole('button', { name: /周报回归/ }).click();
  await button('打开副本').click();
  assert.equal(await editor.inputValue(), verified);
  assert.equal(counts.model, model);
  assert.equal(counts.visits, 2);
  console.error(fixture.engine, counts);
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(error.message, errors, calls.slice(-14), counts);
  console.error(
    (
      await frame
        .locator('body')
        .innerText({ timeout: 1000 })
        .catch(() => '')
    ).slice(0, 800),
  );
  await capture('error');
  throw error;
} finally {
  await browser.close();
  web.close();
  await site.close();
  lines.close();
  process.stdin.pause();
}
