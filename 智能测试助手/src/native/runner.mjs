// Each confirmed run owns its browser, model client, working directory and IPC channel.
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { engine } from './runtime.mjs';
import { modelOptions } from './models.mjs';
import { finishVideo } from './video.mjs';

const labels = { Input:'输入文字', ClearInput:'清空输入框', Tap:'点击', Click:'点击', DoubleClick:'双击', RightClick:'右键点击',
  KeyboardPress:'按键', Scroll:'滚动页面', Hover:'悬停', SelectOption:'选择选项', Sleep:'等待', DragAndDrop:'拖放',
  Navigate:'打开页面', GoBack:'返回上一页', WaitFor:'等待条件' };
const emit = (message) => { if (process.connected) process.send(message); };
const abort = new AbortController();
let browser, context, agent, page, timedOut = false;
function cancel() {
  abort.abort();
  // Interrupt even user-authored code that does not observe an AbortSignal.
  void context?.close().catch(() => {});
}
process.on('disconnect', cancel);
process.on('SIGTERM', cancel);
const quote = JSON.stringify;
const unfinished = (label) => 'throw new Error(' + quote('请补充' + label + '步骤') + ')';
async function draftAction(page, action, param) {
  if (action === 'KeyboardPress' && param.keyName) return 'await page.keyboard.press(' + quote(param.keyName) + ')';
  if (action === 'GoBack') return 'await page.goBack()';
  if (action === 'Sleep' && Number.isFinite(param.timeMs)) return 'await page.waitForTimeout(' + param.timeMs + ')';
  if (action === 'Scroll') {
    const delta = Number(param.distance) || 480;
    const x = param.direction === 'left' ? -delta : param.direction === 'right' ? delta : 0;
    return 'await page.mouse.wheel(' + x + ', ' + (x ? 0 : param.direction === 'up' ? -delta : delta) + ')';
  }
  const point = param.locate?.center;
  const input = ['Input','ClearInput'].includes(action);
  const locator = await page.evaluate(({ point, input }) => {
    const el = input ? document.activeElement : point && document.elementFromPoint(...point);
    if (!el || el === document.body || el === document.documentElement) return;
    if (input && (/password|secret|token|otp|one-time-code|credit.card|密码|验证码|密钥/i.test(
      ['type','name','id','autocomplete','placeholder','aria-label'].map((key) => el.getAttribute(key)).join(' ')))) return;
    const test = el.getAttribute('data-testid');
    if (test) return ['getByTestId', test];
    if (el.id) return ['locator', '#' + CSS.escape(el.id)];
    const placeholder = el.getAttribute('placeholder');
    if (placeholder) return ['getByPlaceholder', placeholder];
    const label = el.getAttribute('aria-label');
    if (label) return ['getByLabel', label];
    if (!input && el.textContent?.trim() && el.textContent.length < 100) return ['getByText', el.textContent.trim()];
    if (input && el.matches('input,textarea,[contenteditable=true]') && document.querySelectorAll(el.localName).length === 1)
      return ['locator', el.localName];
  }, { point, input }).catch(() => null);
  const target = locator && ['getByTestId','locator','getByPlaceholder','getByLabel','getByText'].includes(locator[0]) && typeof locator[1] === 'string'
    ? 'page.' + locator[0] + '(' + quote(locator[1].slice(0, 500)) + ').first()' : '';
  if (input) {
    if (!target || (action === 'Input' && param.value == null)) return unfinished('输入');
    return 'await ' + target + '.fill(' + quote(action === 'ClearInput' ? '' : String(param.value)) + ')';
  }
  const method = { Tap:'click', Click:'click', DoubleClick:'dblclick', RightClick:'click', Hover:'hover' }[action];
  if (method && target) return 'await ' + target + '.' + method + '(' + (action === 'RightClick' ? '{ button: "right" }' : '') + ')';
  if (method && Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))
    return 'await page.mouse.' + (method === 'hover' ? 'move' : method) + '(' + point.join(', ') + (action === 'RightClick' ? ', { button: "right" }' : '') + ')';
  return unfinished(labels[action] || '网页操作');
}

async function execute({ runtime:configuration, dir, request, choice, video }) {
  const runtime = engine(configuration);
  const { trial, browser: mode, screenshotPolicy = 'all' } = request;
  const script = !!trial.script;
  const capture = join(dir, 'capture');
  let recording, videoStarted, videoMs = 0, videoError, stage = '浏览器', seq = 0, tokens = 0, replans = 0;
  let status = 'failed', error, category, generated;
  const steps = [];
  const signal = abort.signal;
  async function step(title, at, failed = false, point) {
    const frame = { seq: ++seq, source: script ? 'playwright' : 'midscene', title, at, duration: Date.now() - at,
      status: failed ? 'failed' : 'passed', tokens, category: failed ? stage : undefined };
    if (Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)) {
      frame.x = point[0] / 1920;
      frame.y = point[1] / 1080;
    }
    if ((screenshotPolicy === 'all' || failed) && page && !page.isClosed() && !signal.aborted) {
      try {
        const bytes = await page.screenshot({ type:'jpeg', quality:72, timeout:4000 });
        await writeFile(join(dir, frame.seq + '.jpg'), bytes, { mode:0o600 });
        frame.image = true;
      } catch { /* A missing step image must not invalidate the run or its recording. */ }
    }
    emit({ frame, last:title, tokens, replans });
  }
  try {
    const executablePath = runtime.executable(mode, video);
    const { chromium } = runtime.require('playwright-core');
    browser = await chromium.launch({ executablePath, headless:mode === 'headless', timeout:30000 });
    signal.throwIfAborted();
    context = await browser.newContext({ viewport:{ width:1920, height:1080 }, deviceScaleFactor:1, locale:'zh-CN',
      ...(video === 'off' ? {} : { recordVideo:{ dir:capture, size:{ width:1280, height:720 } } }) });
    context.setDefaultTimeout(15000);
    videoStarted = Date.now();
    page = await context.newPage();
    recording = page.video();
    emit({ last:'正在打开网页', videoStarted: recording ? videoStarted : undefined });
    stage = '页面加载';
    const start = Date.now();
    await page.goto(trial.url, { waitUntil:'domcontentloaded', timeout:45000 });
    await step('打开页面', start);
    signal.throwIfAborted();
    if (script) {
      stage = '脚本';
      // Only an explicitly reviewed body tied to a passed AI task reaches this
      // child. The parent worker never imports or evaluates user scripts.
      const { expect } = runtime.require('playwright/test');
      const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
      const run = new AsyncFunction('page','context','expect', '"use strict";\n' + trial.script);
      const at = Date.now();
      emit({ last:'执行已审阅的 Playwright 脚本' });
      await run(page, context, expect);
      await step('脚本复跑与断言', at);
    } else {
      stage = '模型';
      const { PlaywrightAgent } = runtime.require('@midscene/web/playwright/agent');
      const limit = trial.replanningLimit ?? 16;
      agent = new PlaywrightAgent(page, { ...modelOptions(choice, signal), cache:false, generateReport:false, autoPrintReportMsg:false,
        replanningCycleLimit:limit || Infinity, onLLMUsage: (usage) => { tokens += Number(usage.total_tokens || usage.totalTokens || 0); } });
      const processed = new Set();
      const captureActions = async () => {
        for (const execution of agent.dump?.executions || []) for (const task of execution.tasks || []) {
          const key = task.id || task;
          const action = task.subType || task.type;
          if (processed.has(key) || !Object.hasOwn(labels, action) || !['finished','passed','completed','success'].includes(task.status)) continue;
          processed.add(key);
          const param = task.param || {};
          steps.push(await draftAction(page, action, param));
          await step(labels[action], task.timing?.callActionStart || task.timing?.start || Date.now(), false, param.locate?.center);
        }
      };
      agent.addProgressListener(async ({ scope, phase, data }) => {
        if (scope !== 'aiAct' || phase !== 'plan_thinking') return;
        replans = Math.max(0, (data.planIndex || 1) - 1);
        await captureActions();
        emit({ last:replans ? 'AI 重新规划 · 第 ' + replans + ' 轮' : 'AI 规划操作', replans, tokens });
      });
      await agent.aiAct(trial.steps, { abortSignal:signal });
      await captureActions();
      signal.throwIfAborted();
      stage = '断言';
      emit({ last:'验证通过条件', tokens, replans });
      const at = Date.now();
      await agent.aiAssert(trial.expected, undefined, { abortSignal:signal });
      await step('验证结果', at);
      generated = [...(steps.length ? steps : [unfinished('网页操作')]), '// 预期 ' + trial.expected.replace(/[\r\n\u2028\u2029]/g,' ').slice(0,500),
        "throw new Error('请把上面的中文预期补充为 expect 断言')"].join('\n');
    }
    signal.throwIfAborted();
    status = 'passed';
  } catch (cause) {
    if (signal.aborted) status = timedOut ? 'failed' : 'canceled';
    else {
      category = /Timeout|timed out/i.test(cause.message) ? '超时' : /replanning|planning limit/i.test(cause.message) ? '规划上限' : stage;
      error = { '模型':'模型执行未完成，请检查模型登录状态、图片输入能力和网络。', '浏览器':'浏览器启动失败，请在运行环境中检查 Chromium。',
        '脚本':'脚本执行或断言失败，请核对定位器与页面结果。', '断言':'未能验证通过条件。', '页面加载':'网页加载失败，请检查网址和网络。',
        '超时':'执行超时，请核对网页和定位器。', '规划上限':'达到重规划上限，请细化步骤或调整轮数。' }[category];
      await step(category + '失败', Date.now(), true);
    }
  } finally {
    await agent?.destroy().catch(() => {});
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    if (signal.aborted) status = timedOut ? 'failed' : 'canceled';
    const keep = video === 'all' || (video === 'failed' && status === 'failed');
    try {
      videoMs = await finishVideo({ video:recording, dir, keep, decoder:runtime.decoder() });
      if (keep && !videoMs && page) videoError = '录屏未保存，请检查 Chromium 组件和磁盘空间。';
    } catch { videoError = '录屏保存失败，请检查 Chromium 组件和磁盘空间。'; }
  }
  return { status, error, category, tokens, replans, generated, videoMs, videoStarted, videoError };
}
process.once('message', async (params) => {
  process.on('message', (msg) => {
    if (msg === 'timeout') timedOut = true;
    if (timedOut || msg === 'cancel') cancel();
  });
  let result;
  try { result = await execute(params); }
  catch { result = { status:'failed', category:'执行失败', error:'运行组件异常，请刷新运行环境。' }; }
  if (process.connected) process.send({ result }, () => process.exit(0));
  else process.exit(0);
});
