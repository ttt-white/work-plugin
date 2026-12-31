// This process talks only to the disposable Work Go test service over stdio.
// The installed plugin runs in the host's production opaque-origin iframe shell.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { resolve, join } from 'node:path';
import { createInterface } from 'node:readline';
import { webkit } from 'playwright';

const root = resolve(process.env.WORK_ROOT);
const source = (name) => readFileSync(join(root, name), 'utf8');
const bridge = source('internal/pluginwindow/bridge/document.js.txt');
const folder = 'src/chat/plugins/panels/';
const shell = source(folder + 'frame-shell.ts').replace(/^import .*$/gm, '');
const version = JSON.parse(source('internal/plugins/protocol/version.json'));
assert.equal(version.protocol, 0);
const memory = source(folder + 'page-memory.ts').match(/maxPageState = (\d+) \* (\d+)/);
assert.ok(version && memory, 'Check the Work iframe configuration');
const bindings =
  'const PLUGIN_FRAME_DOCUMENT_SCRIPT=' +
  JSON.stringify(bridge) +
  ',panelAPIVersion=' +
  JSON.stringify(version) + ',hostScript=' + JSON.stringify(source('internal/plugins/protocol/host.js')) +
  ',maxPageState=' +
  memory[1] * memory[2] +
  ';\n';
const js = bindings + stripTypeScriptTypes(shell);
const { frameHTML } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const input = createInterface({ input: process.stdin });
const ready = Promise.withResolvers(),
  pending = new Map();
let serial = 0;
input.on('line', (line) => {
  const value = JSON.parse(line);
  if (value.frames) {
    ready.resolve(value.frames);
    return;
  }
  const task = pending.get(value.id);
  pending.delete(value.id);
  task.resolve(value);
});
input.on('close', () => {
  for (const task of pending.values()) task.reject(Error('Work test host closed'));
});
const frames = await ready.promise;
const browser = await webkit.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1460, height: 860 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(6000);
  const network = [],
    errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.route('**/*', (route) => {
    network.push(route.request().url());
    return route.abort();
  });
  const methods = [];
  await page.exposeBinding('sendToHost', ({ frame }, surface, method, params) => {
    assert.equal(frame, page.mainFrame());
    assert.ok(Object.hasOwn(frames, surface));
    assert.ok(frames[surface].methods.includes(method));
    methods.push(method);
    const id = ++serial;
    const deferred = Promise.withResolvers();
    pending.set(id, deferred);
    process.stdout.write(JSON.stringify({ id, surface, method, params }) + '\n');
    return deferred.promise;
  });
  await page.setContent(
    '<!doctype html><style>body{margin:0;display:grid;grid-template-columns:minmax(0,1fr) 320px}iframe{width:100%;height:100vh;border:none}#panel{box-shadow:inset 1px 0 #ddd}</style>',
  );
  await page.evaluate(() => {
    const ports = new Map();
    window.addEventListener('message', (event) => {
      const { protocol, nonce } = event.data ?? {};
      if (protocol !== 0 || event.ports.length !== 1) return;
      const el = Array.from(document.querySelectorAll('iframe')).find(
        (e) => e.contentWindow === event.source && e.dataset.nonce === nonce,
      );
      if (!el) return;
      const [port] = event.ports;
      ports.set(el.id, port);
      port.onmessage = async ({ data }) => {
        if (data.kind !== 'req') return;
        const { result, error } = await window.sendToHost(el.id, data.method, data.params ?? {});
        port.postMessage({ kind: 'res', id: data.id, result, error });
        if (!error && data.method === 'storage.set')
          for (const channel of ports.values())
            channel.postMessage({ kind: 'evt', event: 'storage.changed', payload: { key: data.params.key } });
      };
      port.postMessage({
        kind: 'evt',
        event: 'hello',
        payload: {
          theme: {
            colorScheme: 'light',
            tokens: { '--work-muted-foreground': '#5c616b', '--work-status-success': '#16745a' },
          },
        },
      });
    });
  });
  for (const id of ['page', 'panel']) {
    const { body, methods, nonce } = frames[id];
    const memory = id === 'page' ? { getSerialized: () => 'null', getScroll: () => 0 } : undefined;
    const doc = frameHTML(body, methods, nonce, id, [], memory);
    await page.evaluate(
      ({ id, nonce, doc }) => {
        const frame = document.createElement('iframe');
        frame.id = id;
        frame.dataset.nonce = nonce;
        frame.sandbox = 'allow-scripts';
        frame.srcdoc = doc;
        document.body.append(frame);
      },
      { id, nonce, doc },
    );
  }
  const main = page.frameLocator('#page');
  const panel = page.frameLocator('#panel');
  for (const [surface, size] of [
    [main, 20],
    [panel, 16],
  ]) {
    const mark = surface.locator('header img[aria-hidden="true"][alt=""]').first();
    await mark.waitFor({ state: 'attached' }).catch(async (error) => {
      process.stderr.write(JSON.stringify({ errors, body: await surface.locator('body').innerText() }) + '\n');
      throw error;
    });
    const dimensions = await mark.evaluate(async (image) => {
      await image.decode();
      return [image.src.startsWith('data:image/svg+xml'), image.width, image.height];
    });
    assert.deepEqual(dimensions, [true, size, size]);
  }
  const press = (name) => main.getByRole('button', { name, exact: true }).click();
  await main.locator('#prompt').fill('打开 http://127.0.0.1:4173/，添加「准备周报」，验证列表显示「准备周报」');
  await main.getByText('草稿已保存', { exact: true }).waitFor();
  await panel.getByText('添加「准备周报」', { exact: true }).waitFor();
  await main.getByRole('tab', { name: /脚本草稿/ }).click();
  await main.getByRole('tab', { name: 'Midscene YAML' }).click();
  assert.match(await main.locator('#scriptBody').inputValue(), /aiAssert:.*列表显示/);
  if (frames.page.methods.includes('plugin.request')) {
    await press('另存用例');
    await main.locator('#saveName').fill('本机待办');
    await press('确认另存');
    await main.getByText('已另存为新用例「本机待办」。', { exact: true }).waitFor();
    await press('导出');
    assert.match(await main.locator('#exportContent').inputValue(), /aiAct:.*准备周报/);
    await press('取消');
    await press('新建试跑');
    await press('新建试跑');
    await press('我的用例');
    await main.getByRole('button', { name: /本机待办/ }).click();
    await press('打开副本');
    assert.match(await main.locator('#scriptBody').inputValue(), /aiAssert:.*列表显示/);
  }
  await main.getByText('草稿已保存', { exact: true }).waitFor();
  await panel.getByText('添加「准备周报」', { exact: true }).waitFor();
  assert.deepEqual(network, []);
  assert.deepEqual(errors, []);
  assert.ok(
    methods.includes('workspace.readContext') && methods.includes('storage.get') && methods.includes('storage.set'),
  );
  assert.ok(!methods.includes('testing.runs.start'));
  const checks = new URL('../../.artifacts/checks/', import.meta.url);
  mkdirSync(checks, { recursive: true });
  await page.screenshot({
    path: join(resolve(import.meta.dirname, '../../.artifacts/checks'), 'work-frames.png'),
    animations: 'disabled',
  });
  console.error('Verified WebKit, Work iframe shell, backend host calls, shared draft, local save and text export');
} finally {
  await browser.close();
  input.close();
  process.stdin.destroy();
}
