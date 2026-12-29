import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { desktopPage, desktopPanel, hostSamples, sampleRun } from '../ui/shared/contracts/host.ts';
import { sample } from '../ui/plan.ts';
const read = (name, editor) =>
  readFileSync(new URL('../dist/' + (editor ? 'editor/' : '') + 'test-desktop/' + name, import.meta.url), 'utf8');
// Work theme tokens used by the iframe, including the card and input surfaces.
const colors = {
  light: {
    background: '#fff',
    foreground: '#0a0a0a',
    card: '#fff',
    primary: '#171717',
    'primary-foreground': '#fafafa',
    muted: '#f5f5f5',
    'muted-foreground': '#696969',
    accent: '#f5f5f5',
    border: '#e5e5e5',
    input: '#e5e5e5',
    ring: '#a3a3a3',
    'status-success': '#15803d',
    'status-warning': '#f59e0b',
    'status-warning-text': '#b45309',
    destructive: '#dc2626',
  },
  dark: {
    background: '#0a0a0a',
    foreground: '#f5f5f5',
    card: '#171717',
    primary: '#e5e5e5',
    'primary-foreground': '#171717',
    muted: '#262626',
    'muted-foreground': '#a3a3a3',
    accent: '#404040',
    border: '#ffffff12',
    input: '#ffffff26',
    ring: '#737373',
    'status-success': '#4ade80',
    'status-warning': '#fbbf24',
    'status-warning-text': '#facc15',
    destructive: '#f87171',
  },
};
function install(methods, surface, theme, tokens, visible, legacy) {
  const listeners = new Map();
  globalThis.notify = (event, value) => {
    for (const listener of listeners.get(event) ?? []) listener(value);
  };
  globalThis.enable = (key, active) => {
    if (active) methods.push(key);
    else methods = methods.filter((k) => k !== key);
    globalThis.notify('host.methodsChanged');
  };
  globalThis.work = {
    api: { major: 1, minor: legacy ? 6 : 7 },
    surface,
    locale: 'zh-CN',
    visible,
    host: { has: (key) => methods.includes(key), call: (key, data) => globalThis.hostCall(key, data) },
    storage: {
      get: (key) => globalThis.hostCall('storage.get', { key }),
      set: (key, value) => globalThis.hostCall('storage.set', { key, value }),
    },
    on(event, handler) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(handler);
      return { dispose: () => set.delete(handler) };
    },
  };
  document.documentElement.className = theme;
  document.documentElement.style.colorScheme = theme;
  for (const [key, value] of Object.entries(tokens)) document.documentElement.style.setProperty('--work-' + key, value);
}
export const controls = [
  { name: '测试名称', kind: 'fill', role: '输入框' },
  { name: '提交测试', kind: 'press', role: '按钮' },
  { name: '切换窗口', kind: 'press', role: '按钮' },
  { name: '等待提交', kind: 'text', role: '文字' },
  { name: '纵向滚动条', kind: 'vertical', role: '纵向滚动条' },
  { name: '横向滚动条', kind: 'horizontal', role: '横向滚动条' },
];
export async function fixture(
  t,
  browser,
  {
    surface = 'page',
    theme = 'light',
    width = 1100,
    height = 760,
    legacy = false,
    visible = true,
    status = hostSamples.granted,
    initial = null,
  } = {},
) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width, height } });
  const page = await context.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  const methods = legacy
    ? ['workspace.readContext', 'storage.get', 'storage.set']
    : surface === 'panel'
      ? [...desktopPanel, 'work.openPage']
      : [...desktopPage];
  const calls = [];
  const plans = [];
  const storage = new Map();
  const state = {
    calls,
    plans,
    run: initial,
    status,
    view: { window: '工作台专用测试窗口', controls, truncated: false },
    respond: async (key, data) => {
      switch (key) {
        case 'workspace.readContext':
          return { workspaceId: 'test-workspace' };
        case 'storage.get':
          return storage.get(data.key) ?? null;
        case 'storage.set':
          storage.set(data.key, data.value);
          return true;
        case 'testing.desktop.status':
          return state.status;
        case 'testing.desktop.select':
          return { sessionId: 'test-session-1', app: '本机测试应用' };
        case 'testing.desktop.read':
          return state.view;
        case 'testing.desktop.close':
          return true;
        case 'testing.runs.get':
          return state.run;
        case 'testing.runs.stop':
          state.run = sampleRun('stopped', 2);
          return true;
        case 'testing.runs.preview':
          return { ...hostSamples.preview, expires: Date.now() + 120000 };
        case 'testing.runs.start':
          state.run = sampleRun();
          return hostSamples.approved;
        case 'testing.assets.list':
          return { items: plans };
        case 'testing.assets.save': {
          const plan = {
            id: 'saved-scheme-1',
            name: data.name,
            revision: data.revision + 1,
            updated: 1798462800000,
            steps: data.steps,
          };
          plans.push(plan);
          return plan;
        }
        case 'testing.assets.delete':
          plans.splice(0, 1);
          return true;
        case 'testing.reports.list':
          return { items: state.run ? [state.run] : [], total: state.run ? 1 : 0 };
        case 'testing.drafts.importSelection':
          return { text: sample };
        case 'work.openPage':
          return { opened: true };
        default:
          throw Error('unexpected method ' + key);
      }
    },
  };
  await context.exposeBinding('hostCall', async (_source, key, data) => {
    calls.push({ key, data });
    return state.respond(key, data);
  });
  const attrs = JSON.stringify([methods, surface, theme, colors[theme], visible, legacy]);
  const html =
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; font-src data:; img-src data: blob:"><script>(' +
    install.toString() +
    ')(...' +
    attrs +
    ')</script>' +
    read(surface + '.html', legacy)
      .replace(/<link [^>]+>/, () => '<style>' + read(surface + '.css', legacy) + '</style>')
      .replace(
        /<script [^>]+><\/script>/,
        () => '<script>' + read(surface + '.js', legacy).replace(/<\/script/gi, '<\\/script') + '</script>',
      );
  await page.setContent(
    '<style>*{margin:0;border:0}iframe{display:block;width:100vw;height:100vh}</style><iframe sandbox="allow-scripts"></iframe>',
  );
  await page.locator('iframe').evaluate((node, doc) => {
    node.srcdoc = doc;
  }, html);
  await page.frameLocator('iframe').getByRole('main').waitFor();
  const frame = page.frames()[1];
  const brand = await frame
    .locator('header img[alt=""]')
    .first()
    .evaluate(async (image) => {
      await image.decode();
      return [image.src.startsWith('data:image/svg+xml'), image.naturalWidth, image.clientWidth];
    });
  assert.deepEqual(brand, [true, 32, surface === 'panel' ? 16 : 20]);
  const button = (name) => frame.getByRole('button', { name, exact: true });
  const click = (name) => button(name).click();
  const field = frame.getByRole('textbox', { name: '中文步骤' });
  const bind = async () => {
    await click('选择应用');
    await click('读取窗口');
    await frame.getByText('工作台专用测试窗口', { exact: true }).waitFor();
  };
  // The page and navigation scroll independently. Checking only the outer
  // document misses content cut off by an overflowing workspace or dialog.
  const check = async () => {
    const overflow = await frame.evaluate(() =>
      [...document.querySelectorAll('html, main, nav, aside, header, section, [role="dialog"], ul, ol')]
        .filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 1)
        .map((node) => [node.tagName, node.getAttribute('aria-label'), node.clientWidth, node.scrollWidth]),
    );
    assert.deepEqual(overflow, [], 'horizontal overflow');
  };
  const capture = async (name) => {
    if (!process.env.DESKTOP_PREVIEWS) return;
    mkdirSync(process.env.DESKTOP_PREVIEWS, { recursive: true });
    await frame.evaluate(async () => {
      await document.fonts.ready;
    });
    await page.screenshot({ path: process.env.DESKTOP_PREVIEWS + '/' + name + '.png', animations: 'disabled' });
  };
  return { page, frame, button, click, field, bind, check, capture, state, calls };
}
