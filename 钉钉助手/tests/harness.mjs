// The packaged HTML, Worker and Go service run unchanged. Only the panel API and dws are fixtures.
import { before, after } from 'node:test';
import { strict as assert } from 'node:assert';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium, webkit } from 'playwright';

const shots = process.env.DINGTALK_SCREENSHOTS;
let browser;
before(async () => {
  const engine = process.env.DINGTALK_BROWSER === 'chromium' ? chromium : webkit;
  browser = await engine.launch();
});
after(async () => {
  await browser?.close();
});
const themes = {
  light: {
    colorScheme: 'light',
    tokens: {
      '--work-background': '#fff',
      '--work-foreground': '#0a0a0a',
      '--work-primary': '#171717',
      '--work-primary-foreground': '#fafafa',
      '--work-muted': '#f5f5f5',
      '--work-muted-foreground': '#696969',
      '--work-accent': '#f5f5f5',
      '--work-accent-foreground': '#171717',
      '--work-border': '#e5e5e5',
      '--work-input': '#e5e5e5',
      '--work-destructive': '#e40014',
    },
  },
  dark: {
    colorScheme: 'dark',
    tokens: {
      '--work-background': '#0a0a0a',
      '--work-foreground': '#f0f0f0',
      '--work-primary': '#e5e5e5',
      '--work-primary-foreground': '#171717',
      '--work-muted': '#262626',
      '--work-muted-foreground': '#acacac',
      '--work-accent': '#404040',
      '--work-accent-foreground': '#f0f0f0',
      '--work-border': '#282828',
      '--work-input': '#333',
      '--work-destructive': '#ff6568',
    },
  },
};

function installWork(surface, methods, theme) {
  const listeners = new Map();
  function on(event, listener) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    const group = listeners.get(event);
    group.add(listener);
    return { dispose: () => group.delete(listener) };
  }
  window.applyTheme = ({ colorScheme, tokens }) => {
    const root = document.documentElement;
    root.className = colorScheme;
    root.style.colorScheme = colorScheme;
    for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
  };
  window.applyTheme(theme);
  window.postToPanel = ({ event, payload }) => {
    if (event === 'visibility.changed') window.work.visible = payload.visible;
    for (const listener of listeners.get(event) ?? []) listener(payload);
  };
  window.setWorkMethod = (name, enabled) => {
    methods = methods.filter((method) => method !== name);
    if (enabled) methods.push(name);
    window.postToPanel({ event: 'host.methodsChanged' });
  };
  window.work = {
    api: { protocol: 0, major: 0, minor: 1, patch: 0 },
    visible: true,
    on,
    surface,
    locale: 'zh-CN',
    host: {
      has: (method) => methods.includes(method),
      call: (method, params) => window.callWork(method, params ?? {}),
    },
    plugin: {
      request: (name, input) => window.request({ name, input }),
      on,
    },
  };
}

function frameHTML(entry, surface, methods, theme) {
  const read = (ext) => readFileSync('dist/' + entry + '.' + ext, 'utf8');
  const init = '(' + installWork + ')(...' + JSON.stringify([surface, methods, theme]) + ');';
  const html = read('html')
    .replace('<link rel="stylesheet" href="./' + entry + '.css" />', () => '<style>' + read('css') + '</style>')
    .replace(
      '<script src="./' + entry + '.js"></script>',
      () => '<script>' + read('js').replaceAll('</script', '<' + String.fromCharCode(92) + '/script') + '</script>',
    );
  assert.doesNotMatch(html, /<script src=|<link rel="stylesheet"/);
  return '<!doctype html><html><head><meta charset="utf-8"><script>' + init + '</script></head>' + html + '</html>';
}

export async function launch(t, mode = 'card') {
  const home = mkdtempSync(join(tmpdir(), 'chat-ding-ui-'));
  writeFileSync(
    join(home, 'dws'),
    readFileSync('tests/fixture/dws.cjs', 'utf8').replace('#!/usr/bin/env node', '#!' + process.execPath),
    { mode: 0o700 },
  );
  writeFileSync(join(home, 'mode'), mode);
  if (mode.startsWith('sheets'))
    for (const name of ['issues', 'drive', 'empty'])
      writeFileSync(join(home, name + '.xlsx'), readFileSync('tests/fixture/' + name + '.xlsx'));
  const child = fork('tests/fixture/worker.mjs', [], {
    env: {
      HOME: home,
      TMPDIR: home,
      XDG_CONFIG_HOME: home,
      PATH: home + ':' + dirname(process.execPath),
      DING_FIXTURE: home,
    },
  });
  let seq = 0;
  const contexts = [],
    ports = new Set(),
    pending = new Map(),
    errors = [],
    notifications = [],
    methods = [];
  const ready = Promise.withResolvers();
  const exit = new Promise((resolve) =>
    child.once('exit', (code) => {
      const error = Error('Worker ended with status ' + code);
      ready.reject(error);
      for (const call of pending.values()) call.reject(error);
      resolve(code);
    }),
  );
  child.on('message', (m) => {
    if (m.type === 'ready') ready.resolve();
    if (m.type === 'notification') notifications.push(m.params);
    if (m.type === 'post') for (const notify of ports) notify(m);
    if (m.type === 'log') errors.push(m.message);
    if (m.type !== 'reply') return;
    const call = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) call.reject(Error(m.error));
    else call.resolve(m.result);
  });
  const request = (panel, { name, input }) => {
    methods.push(name === 'desk.call' ? input.method : name);
    const id = ++seq;
    const call = Promise.withResolvers();
    pending.set(id, call);
    child.send({ id, panel: { id: panel, surface: 'panels' }, name, input });
    return call.promise;
  };
  const call = async (method, ...args) =>
    (await request('tasks', { name: 'desk.call', input: { method, args, token: randomUUID().replaceAll('-', '') } }))
      .value;
  const snapshot = () => call('snapshot', 350);
  const ledger = () =>
    readFileSync(join(home, 'ledger.ndjson'), 'utf8')
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s));
  t.after(async () => {
    ports.clear();
    for (const { page, shot } of contexts) {
      if (!t.passed) {
        await shot('fail-' + t.name).catch(() => {});
        t.diagnostic(
          (
            await page
              .locator('iframe')
              .contentFrame()
              .locator('body')
              .innerText({ timeout: 800 })
              .catch(() => '')
          ).slice(0, 390),
        );
      }
      await page.context().close();
    }
    // Let the Worker close its end after queued replies and change events.
    if (child.connected) child.send({ type: 'shutdown' });
    const status = await exit;
    rmSync(home, { force: true, recursive: true });
    assert.equal(status, 0);
    assert.deepEqual(errors, []);
  });
  await ready.promise;
  assert.ok(!existsSync(join(home, 'ledger.ndjson')));
  async function open({
    id = 'tasks',
    surface = id === 'tasks' ? 'page' : 'panel',
    openPage,
    openTask,
    width = 1100,
    height = 710,
    scheme = 'light',
    push = true,
    deviceScaleFactor = 1,
  } = {}) {
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width, height },
      colorScheme: scheme,
      deviceScaleFactor,
    });
    await context.route('**/*', (r) => {
      errors.push('Unexpected network request ' + r.request().url().slice(0, 90));
      return r.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 128));
    });
    await page.exposeFunction('request', (p) => request(id, p));
    const actions = { 'work.openPage': openPage, 'work.openTask': openTask };
    const methods = ['plugin.request', ...Object.keys(actions).filter((name) => actions[name])];
    await page.exposeFunction('callWork', (name, input) => {
      if (!actions[name]) throw Error('Unexpected Work call ' + name);
      return actions[name](input);
    });
    const entry = surface === 'page' ? 'page' : id === 'inbox' ? 'inbox' : 'panel';
    const html = frameHTML(entry, surface, methods, themes[scheme]);
    await page.setContent(
      '<!doctype html><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" allow="clipboard-read \'none\'; clipboard-write \'none\'"></iframe>',
    );
    await page.locator('iframe').evaluate((frame, html) => {
      frame.srcdoc = html;
    }, html);
    const f = page.locator('iframe').contentFrame();
    if (push)
      ports.add((post) => {
        if (!post.panel || post.panel === id) {
          void f
            .locator('html')
            .evaluate((_, post) => window.postToPanel?.(post), post)
            .catch(() => {});
        }
      });
    const btn = (name) => f.getByRole('button', { name, exact: true });
    const click = async (name) => btn(name).click();
    const shot = async (name) => {
      if (!shots) return;
      await f.locator('body').evaluate(async (b) => {
        await b.ownerDocument.fonts.ready;
      });
      await page.screenshot({
        path: join(shots, 'plugin-' + name + '.png'),
        animations: 'disabled',
        style: name.startsWith('fail-') ? '' : '.notice {visibility:hidden}',
      });
    };
    contexts.push({ page, shot });
    await f.locator('.panel-nav').waitFor();
    const resize = (width, height = 710) => page.setViewportSize({ width, height });
    const theme = async (scheme) => {
      await f.locator('html').evaluate((_, theme) => window.applyTheme(theme), themes[scheme]);
      await f.locator('html.' + scheme).waitFor({ state: 'attached' });
    };
    return { page, f, btn, click, shot, theme, resize };
  }
  return { home, open, snapshot, call, ledger, notifications, methods, request, browser };
}
