import { readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { emptyAssets, orderExample, matrixPreset, profileLabel } from '../../ui/web/model.ts';
import { runSamples } from '../../ui/shared/contracts/runs.ts';
const read = (path) => readFileSync(join(import.meta.dirname, '../../dist', path), 'utf8');
const themes = readFileSync(join(import.meta.dirname, 'preview/host.css'), 'utf8');
export const previewData = () => {
  const base = {
    ...emptyAssets(),
    revision: 'v1',
    projects: [
      { id: 'shop', name: '订单中心', parentID: '' },
      { id: 'user', name: '会员中心', parentID: '' },
    ],
  };
  const order = { ...orderExample('shop'), id: 'query', priority: 'P0' };
  const profiles = matrixPreset();
  const suite = {
    id: 'orders',
    name: '订单多端回归',
    caseIDs: ['query'],
    profiles,
    browser: 'headless',
    workers: 2,
    environmentID: '',
  };
  const assets = {
    ...base,
    cases: [
      order,
      ...['订单列表筛选', '取消待支付订单', '导出交易明细', '修改资料', '会员权益展示'].map((name, i) => ({
        ...order,
        name,
        id: 'case' + i,
        mode: ['ai', 'script', 'yaml', 'ai', 'script'][i],
        priority: '',
        projectID: i < 3 ? 'shop' : 'user',
      })),
    ],
    suites: [suite],
  };
  const rows = Array.from({ length: 8 }, (_, i) => ({
    ...runSamples.detail.rows[0],
    rowId: 'r' + i,
    baseId: 'query',
    name: '订单查询 · 数据 ' + (i < 4 ? '1' : '2') + ' · ' + profileLabel(profiles[i % 4]),
    category: i === 7 ? '断言' : '',
    index: i,
    status: i === 7 ? 'failed' : 'passed',
    duration: 714 + 100 * i,
    profile: profiles[i % 4],
  }));
  const run = {
    ...runSamples.detail,
    rows,
    name: suite.name,
    firstFailed: 7,
    total: 8,
    counts: { passed: 7, failed: 1 },
    duration: 5800,
  };
  const history = { total: 1, items: [run], limit: 2, used: 0 };
  const timeline = {
    items: ['打开订单查询页面', '填写订单号', '点击查询', '检查订单状态'].map((title, i) => ({
      title,
      source: 'playwright',
      seq: i + 1,
      at: run.started + i * 1000,
      status: i === 3 ? 'failed' : 'passed',
      duration: 231,
    })),
    error: '订单状态与预期不符',
    screenshot: false,
    total: 4,
  };
  const methods = {
    'testing.assets.list': () => assets,
    'testing.assets.save': ({ case: c }) => {
      assets.revision += 'x';
      const item = { ...c, id: c.id || 'new-saved' };
      assets.cases = [item, ...assets.cases.filter((x) => x.id !== item.id)];
      return item;
    },
    'testing.reports.list': () => history,
    'testing.runs.get': () => run,
    'testing.replay.list': () => timeline,
    'testing.reports.diagnose': () => [{ caseId: 'r7', change: '首次执行', failure: '断言', advice: '检查订单详情的状态文案。' }],
    'testing.runs.preview': ({ request }) => {
      const all = request.retryID && request.caseIDs ? rows.filter((x) => request.caseIDs.includes(x.rowId)) : rows;
      return {
        ...runSamples.preview.result,
        total: all.length,
        plan: {
          ...runSamples.preview.result.plan,
          suite: suite.name,
          workers: 2,
          cases: all.map((x) => ({ ...runSamples.preview.result.plan.cases[0], id: x.rowId, name: x.name, profile: x.profile })),
        },
      };
    },
    'testing.runs.start': () => ({ runId: run.runId }),
    'testing.runs.stop': () => true,
    'work.openPage': () => ({ opened: true }),
    'work.openTask': () => ({ opened: true }),
  };
  return { assets, run, history, methods };
};
function setup(methods, surface) {
  const handlers = {};
  window.emit = (name, data) => {
    if (name === 'host.methodsChanged' && data) methods = data;
    for (const cb of handlers[name] || []) cb(data);
  };
  const on = (name, fn) => {
    const set = (handlers[name] ??= new Set());
    set.add(fn);
    return { dispose: () => set.delete(fn) };
  };
  let memory = { version: 1, mode: 'web' };
  window.work = {
    pageState: { get: () => memory, set: (value) => { memory = value; } },
    api: { protocol: 0, major: 0, minor: 1, patch: 0 },
    locale: 'zh-CN',
    surface,
    on,
    plugin: { request: (m, p) => m === 'web.detach' ? Promise.resolve(true) : window.dispatchWork('testing.' + m.slice(4), p ?? {}) },
    host: { has: (m) => m === 'plugin.request' ? methods.some((name) => name.startsWith('testing.')) : methods.includes(m), call: (m, p) => window.dispatchWork(m, p ?? {}) },
    storage: {
      get: (key) => window.dispatchWork('storage.get', { key }),
      set: (key, value) => window.dispatchWork('storage.set', { key, value }),
      onDidChange: (fn) => on('storage.changed', fn),
    },
  };
}
export async function fixture(
  browser,
  { surface = 'page', width = 1280, height = 800, dark = false, methods, trace = false } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height },
    locale: 'zh-CN',
    colorScheme: dark ? 'dark' : 'light',
  });
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  const errors = [],
    calls = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    if (trace) console.log('pageerror', e);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    if (trace) console.log(m.type(), m.text().slice(0, 300));
  });
  await context.route('**/*', (route) => {
    errors.push('unexpected request ' + route.request().url().slice(0, 60));
    return route.abort();
  });
  await page.exposeFunction('dispatchWork', async (method, payload) => {
    calls.push({ method, payload });
    if (trace) console.log('host', method);
    if (!methods?.[method]) throw Error('unexpected method ' + method);
    return methods[method](payload);
  });
  const init = methods ? `(${String(setup)})(${JSON.stringify(Object.keys(methods))},'${surface}')` : '';
  const doc = read(surface + '.html')
    .replace(/<link[^>]+>/, () => '<style>' + read(surface + '.css') + themes + '</style>')
    .replace(
      /<script[^>]+><\/script>/,
      () => '<script>' + read(surface + '.js').replace(/<\/script/gi, '<\\/script') + '</script>',
    );
  const source = `<!doctype html><html class="${dark ? 'dark' : 'light'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><script>${init}</script></head>${doc}</html>`;
  await page.setContent(
    '<!doctype html><style>body{margin:0}iframe{width:100vw;height:100vh;display:block;border:0}</style><iframe sandbox="allow-scripts"></iframe>',
  );
  await page.locator('iframe').evaluate((frame, content) => {
    frame.srcdoc = content;
  }, source);
  const f = page.locator('iframe').contentFrame();
  await f.getByRole('tab', { name: '用例与回归', exact: true }).click();
  const button = (name) => f.getByRole('button', { name, exact: true });
  const click = (name) => button(name).click();
  const shot = async (name) => {
    const dir = join(import.meta.dirname, '../../.artifacts/checks');
    mkdirSync(dir, { recursive: true });
    await f.locator('html').evaluate(() => document.fonts.ready.then(() => null));
    await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
  };
  const check = async () => {
    const overflowing = await f.locator('body').evaluate((el) =>
      Array.from(
        el.querySelectorAll('main,aside,section,article,nav,header,footer,[data-slot=dialog-content],.editor-scroll,.queue-body'),
      )
        .filter((x) => x.clientWidth > 0 && x.scrollWidth > x.clientWidth + 3)
        .map((x) => [x.getAttribute('aria-label') || x.className, x.clientWidth, x.scrollWidth]),
    );
    assert.deepEqual(overflowing, []);
    assert.deepEqual(errors, []);
  };
  const emit = (name, payload) =>
    f.locator('html').evaluate((_, { name, payload }) => window.emit?.(name, payload), { name, payload });
  return {
    context,
    page,
    f,
    errors,
    calls,
    button,
    click,
    shot,
    check,
    emit,
    async close() {
      await context.close();
      assert.deepEqual(errors, []);
    },
  };
}
