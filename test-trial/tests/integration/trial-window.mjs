import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { preview } from 'vite';
import { webkit, chromium } from 'playwright';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
const { desktop } = await import(pathToFileURL(join(process.cwd(), 'tests/browser/support/desktop.mjs')));
const root = join(import.meta.dirname, '../..');
const html = readFileSync(join(root, 'tests/preview/todo.html'), 'utf8').replace(
  "entry.value='';",
  "if(title==='准备周报')fetch('/added');entry.value='';",
);
const counts = { visits: 0, added: 0, model: 0, plans: 0 };

const web = createServer(async (req, res) => {
  if (req.url === '/') {
    counts.visits++;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(html);
    return;
  }
  if (req.url === '/added') {
    counts.added++;
    res.end('ok');
    return;
  }
  if (req.url !== '/v1/chat/completions' || req.method !== 'POST') {
    res.writeHead(404).end();
    return;
  }
  counts.model++;
  let body = '';
  for await (const part of req) body += part;
  let content = '';
  if (body.includes('GUI click grounding')) content = '<|point|>[600,450]<|/point|>';
  else if (body.includes('<action-type>')) {
    counts.plans++;
    if (counts.plans === 1)
      content =
        '<planning>输入待办</planning><log>输入准备周报</log><action-type>Input</action-type><action-param-json>{"locate":{"prompt":"新增待办","point":[600,450]},"value":"准备周报"}</action-param-json>';
    else if (counts.plans === 2)
      content =
        '<planning>提交</planning><log>回车</log><action-type>KeyboardPress</action-type><action-param-json>{"keyName":"Enter"}</action-param-json>';
    else content = '<planning>Done</planning><complete success="true">Done</complete>';
  } else if (body.includes('StatementIsTruthy'))
    content = '<data-json>{"StatementIsTruthy":' + (counts.added === 1) + '}</data-json>';
  else {
    res.writeHead(400).end();
    return;
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(
    JSON.stringify({
      id: 'local',
      object: 'chat.completion',
      model: 'deepseek-flash',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }),
  );
});
web.listen(0, '127.0.0.1');
await once(web, 'listening');
const origin = 'http://127.0.0.1:' + web.address().port;

// Only the trusted main frame can translate Work calls to the test process.
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity }),
  messages = lines[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await messages.next()).value);
const fixture = await receive();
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
  // WebKit labels the native player's byte-range requests as 'other'.
  const media =
    target.hostname === '127.0.0.1' &&
    /\/video\/\d+$/.test(target.pathname) &&
    ['media', 'other'].includes(route.request().resourceType());
  return target.origin === new URL(url).origin || media ? route.continue() : route.abort();
});
await page.exposeBinding('webTestHost', ({ frame }, data) => {
  if (frame !== page.mainFrame()) throw Error('trusted parent required');
  calls.push(data.method || data.op);
  const next = queue.then(async () => {
    process.stdout.write(JSON.stringify(data) + '\n');
    const reply = await receive();
    if (reply.error) throw Error(reply.error);
    return reply.result;
  });
  queue = next.catch(() => {});
  return next;
});
function setup({ release, html }) {
  const api = window.mygo.callWith;
  const grants = [];
  const data = {
    project: '/alpha',
    identity: 'alpha',
    epoch: '1',
    installed: [{ current: release, enabled: true, grants, settings: {} }],
    bundles: [],
    logs: [],
    catalogs: [],
    selected: {},
    checked: 0,
    checking: false,
    autoCheck: false,
  };
  window.mygo.callWith = async (name, args, options) => {
    if (name === 'PluginService.Grant') {
      if (!['workspace:read', 'testing:trial'].includes(args[1]) || !args[3]) throw new Error('Unexpected grant');
      await window.webTestHost({ op: 'grant', method: args[1] });
      grants.push({ capability: args[1], project: '/alpha', identity: 'alpha' });
      return;
    }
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
const review = page.locator('[data-plugin-review="web"]');
async function approve(yes) {
  await review.waitFor();
  await review.getByRole('button', { name: yes ? /^确认/ : /^取消$/ }).click();
  await review.waitFor({ state: 'hidden' });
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
  const allow = (name) => page.getByRole('button', { name, exact: true }).click();
  await allow('允许读取当前项目');
  await frame
    .getByText(/请点击页面顶部的/)
    .first()
    .waitFor();
  await frame.locator('#address').fill(origin + '/');
  await frame.locator('#prompt').fill('在待办事项中添加「准备周报」，按回车提交。');
  await frame.locator('#outcome').fill('待办列表中出现「准备周报」');
  await frame.locator('#browser').click();
  await frame.getByRole('option', { name: '无头' }).click();
  await frame.getByText('草稿已保存', { exact: true }).waitFor();
  await capture('grant');
  assert.equal(calls.includes('testing.runtime.status'), false);
  await allow('允许网页试跑');
  await button('核对试跑').waitFor();
  assert.match(await frame.locator('#prompt').inputValue(), /准备周报/);
  await button('运行环境').click();
  await button('准备运行组件').click();
  await approve(false);
  await button('准备运行组件').click();
  await approve(true);
  await button('配置模型').click({ timeout: 30000 });
  await review.getByLabel('模型服务地址').fill(origin + '/v1');
  await review.getByLabel('模型 ID').fill('deepseek-flash');
  await review.getByLabel('API 密钥').fill('local-fixture-only');
  await approve(true);
  await frame.getByText('deepseek-flash', { exact: true }).first().waitFor();
  const policy = frame.getByRole('combobox', { name: '连续录屏' });
  if (fixture.recording) {
    for (const consent of [false, true]) {
      await policy.getByText('关闭', { exact: true }).first().waitFor();
      await policy.click();
      await frame.getByRole('option', { name: '全部保留' }).click();
      await review.getByRole('heading', { name: '连续录屏 · 全部保留' }).waitFor();
      await approve(consent);
    }
    await policy.getByText('全部保留', { exact: true }).first().waitFor();
    await capture('recording');
  }
  await button('完成').click();
  const hostReview = await frame.locator('html').evaluate(() => window.work.host.reviewsTestRuns);
  async function launch(yes) {
    await button('核对试跑').click();
    if (!hostReview) await button('确认试跑').click();
    await review
      .getByText(/准备周报/)
      .first()
      .waitFor();
    if (yes) await capture('review');
    await approve(yes);
  }
  await launch(false);
  assert.equal(counts.visits + counts.model, 0);
  await launch(true);
  await frame.getByText('AI 试跑通过，V1 待复跑', { exact: true }).waitFor({ timeout: 45000 });
  assert.equal(counts.added, 1);
  assert.ok(counts.model >= 4);
  const model = counts.model;
  async function verifyVideo(entry = '播放视频') {
    await button(entry).click();
    const video = review.locator('video');
    await video.waitFor();
    assert.equal(await frame.locator('video').count(), 0);
    await page.waitForFunction(() => {
      const v = document.querySelector('[data-plugin-review="web"] video');
      return v?.error || (v?.readyState >= 1 && v.duration > 0);
    });
    const info = await video.evaluate((v) => {
      if (v.error) throw Error('视频解码失败 ' + v.error.code);
      return [v.videoWidth, v.videoHeight, v.duration];
    });
    assert.ok(info.every((n) => n > 0 && Number.isFinite(n)));
    await page.waitForFunction(() => document.querySelector('[data-plugin-review="web"] video').currentTime > 0.1);
    await video.evaluate((v) => {
      v.pause();
      v.currentTime = v.duration / 2;
    });
    await page.waitForFunction(() => {
      const v = document.querySelector('[data-plugin-review="web"] video');
      return !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - v.duration / 2) < 0.1;
    });
    console.error(fixture.engine, 'video playback and seek', info);
    await capture('video');
    await page.keyboard.press('Escape');
    await review.waitFor({ state: 'hidden' });
  }
  if (fixture.recording) await verifyVideo();
  await frame.getByRole('tab', { name: /脚本草稿/ }).click();
  const editor = frame.locator('#scriptBody');
  assert.match(await editor.inputValue(), /准备周报/);
  if ((await editor.inputValue()).includes('请把上面的中文预期补充为 expect 断言')) {
    await frame.locator('#checkText').fill('准备周报');
    await button('补入断言').click();
  }
  assert.match(await editor.inputValue(), /await expect/);
  await button('复跑脚本').click();
  if (!hostReview) {
    await frame.getByRole('checkbox').click();
    await button('确认复跑').click();
  }
  await approve(true);
  await frame.getByText(/AI 试跑通过，V[12] 复跑通过/).waitFor({ timeout: 30000 });
  assert.equal(counts.added, 2);
  if (fixture.recording) await verifyVideo();
  assert.equal(counts.model, model);
  await capture('done');
  if (fixture.recording) {
    await button('运行历史').click();
    await frame.getByRole('dialog').getByRole('button', { name: /AI 试跑/ }).click();
    await frame.getByText('历史记录 · 只读', { exact: true }).waitFor();
    await frame.getByRole('slider').press('ArrowRight');
    await capture('history');
    await verifyVideo('从此步播放视频');
    assert.equal(counts.model, model);
    assert.equal(counts.visits, 2);
  }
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
