import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { whilePanelVisible } from '../src/sdk.ts';
import { checkSource, checkUI, fingerprint, hasDeclarativeView, reactEntries, uiEntries } from '../check-ui.mjs';

test('只在菜单可见时启动工作，重复通知和清理不会重复注册', () => {
  const calls = [];
  const listeners = new Set();
  const panel = {
    visible: false,
    on(name, listener) {
      assert.equal(name, 'visibility.changed');
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
  };
  const show = (visible) => {
    for (const listener of listeners) listener({ visible });
  };
  const task = whilePanelVisible(panel, () => {
    calls.push('start');
    return () => calls.push('stop');
  });
  assert.deepEqual(calls, []);
  show(true);
  show(true);
  show(false);
  show(false);
  show(true);
  task.dispose();
  task.dispose();
  show(true);
  assert.deepEqual(calls, ['start', 'stop', 'start', 'stop']);
  assert.equal(listeners.size, 0);
});

test('业务控件必须使用 shadcn，定位到具体文件和行号', async () => {
  for (const [source, suggestion] of [
    ['<button>保存</button>', 'Button'],
    ['<input />', 'Input'],
    ['<textarea />', 'Textarea'],
    ['<select><option>今天</option></select>', 'Select'],
    ['<dialog />', 'Dialog'],
    ['<div role="button" />', 'shadcn'],
    ['<span onClick={onClick} />', 'shadcn'],
    ['document.createElement("button")', 'Button'],
    ['React.createElement("input")', 'Input'],
    ['import { createElement as h } from "react"; h("button")', 'Button'],
    ['document.createElement(`BUTTON`)', 'Button'],
    ['<div onPointerDown={submit} />', 'shadcn'],
    ['<span role={`button`} />', 'shadcn'],
    ['require("@radix-ui/react-checkbox")', '@/components/ui'],
    ['export * from "antd"', '@/components/ui'],
    ['window.confirm("删除？")', 'AlertDialog'],
    ['globalThis.prompt("名字")', 'Input'],
    ['alert("请重试")', 'Alert'],
    ['<p className="text-red-500">消息</p>', '语义色'],
    ['<p style={{ color: "#171717" }}>消息</p>', '语义色'],
    ['<main dangerouslySetInnerHTML={{__html: html}} />', 'shadcn'],
    ['element.innerHTML = html', 'shadcn'],
    ['import { Select } from "radix-ui"', '@/components/ui'],
  ]) {
    const [error] = await checkSource('ui/example.tsx', '// 业务代码\n' + source);
    assert.match(error, /^ui\/example\.tsx:2:\d+ /, source);
    assert.ok(error.includes(suggestion), error);
  }
  assert.match((await checkSource('src/panel.html', '<body><BUTTON>确认</BUTTON></body>'))[0], /Button/);
  assert.match((await checkSource('src/second.html', '<script>confirm(1)</script>'))[0], /内联脚本/);
  assert.match((await checkSource('ui/test.css', '.title { color: #369; }'))[0], /语义色/);
  assert.match((await checkSource('ui/test.css', '.title{background:rgb(240 240 240)}'))[0], /语义色/);
  assert.match((await checkSource('ui/test.css', '.title { @apply bg-blue-500; }'))[0], /语义色/);
});

test('语义标签、说明文字、组件实现和宿主方法不会被误报', async () => {
  assert.deepEqual(await checkSource('ui/components/ui/textarea.tsx', 'const T = () => <textarea />'), []);
  assert.deepEqual(
    await checkSource(
      'ui/panel.tsx',
      `
    import { Button } from '@/components/ui/button';
    // <input />
    const help = '<textarea>';
    const ok = <main><p className="text-muted-foreground">{help}</p><Button onClick={() => api.confirm()}>保存</Button></main>;
  `,
    ),
    [],
  );
  assert.deepEqual(
    await checkSource('src/panel.html', '<!-- <dialog> --><div id="root"></div><script src="./panel.js"></script>'),
    [],
  );
  assert.deepEqual(await checkSource('ui/test.css', '.title { @apply bg-card text-muted-foreground; }'), []);
});

test('离线面板与当前源码匹配，未引入外部样式或脚本', async () => {
  await checkUI();
  const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
  assert.equal(JSON.parse(read('ui-build.json')).fingerprint, fingerprint(), '请先运行 pnpm styles');
  const names = uiEntries();
  const modules = reactEntries();
  assert.ok(names.length + modules.length > 0 || hasDeclarativeView(), '至少需要一个离线入口');
  for (const path of modules) {
    const source = read('src/' + path);
    assert.ok(source.startsWith('export default function({React,ReactDOM,jsxRuntime})'), path);
    assert.doesNotMatch(source, /react-dom-client\.production|ReactCurrentDispatcher/);
  }
  for (const name of names) {
    const file = name.split('/').at(-1);
    const html = read('src/' + name + '.html');
    assert.doesNotMatch(html, /(?:href|src)=["'](?:https?:|\/\/)/i);
    assert.ok(html.includes('./' + file + '.js') && html.includes('./' + file + '.css'), '请检查 ' + name + '.html 的资源引用');
    const css = read('src/' + name + '.css');
    assert.doesNotMatch(css, /@import|url\(["']?(?:https?:|\/\/)/i);
    assert.match(css, /--work-background/);
    assert.match(css, /--work-ring/);
    assert.match(css, /font-family:-apple-system,BlinkMacSystemFont/);
    assert.doesNotMatch(css, /@font-face/);
    assert.ok(read('src/' + name + '.js').length > 0);
  }
});

function sandbox(t) {
  const root = join(import.meta.dirname, '..');
  const dir = mkdtempSync(join(root, '.work-ui-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Plugin authors may rename or remove both sample views. Exercise the
  // tooling with a separate fixture, independent of the actual plugin ID.
  for (const folder of ['ui/views', 'src/views']) mkdirSync(join(dir, folder), { recursive: true });
  const snapshot = JSON.parse(readFileSync(join(root, 'work-ui.json'), 'utf8'));
  for (const name of ['check-work-ui.mjs', 'work-ui.json', ...Object.keys(snapshot.files)]) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    copyFileSync(join(root, name), join(dir, name));
  }
  for (const name of ['ui/theme.css', 'build.mjs', 'styles.mjs', 'check-ui.mjs', 'tsconfig.json', 'pnpm-lock.yaml']) {
    copyFileSync(join(root, name), join(dir, name));
  }
  writeFileSync(
    join(dir, 'src/work-plugin.json'),
    JSON.stringify({
      manifestVersion: 0,
      pluginApi: 0,
      id: 'test-plugin',
      name: '构建示例',
      version: '1.0.0',
      engines: { work: '>=0.1.0' },
      execution: 'sandboxed-ui',
      contributes: { panels: [{ id: 'mini', title: '侧栏', entry: 'mini.html' }] },
    }),
  );
  writeFileSync(join(dir, 'src/mini.html'), '<link rel="stylesheet" href="./mini.css"><script src="./mini.js"></script>');
  writeFileSync(join(dir, 'ui/mini.tsx'), "import './theme.css';console.info('mini');");
  const build = () => spawnSync(process.execPath, ['build.mjs'], { cwd: dir, encoding: 'utf8' });
  return { dir, build };
}

test('只发布 Work v0 单清单，拒绝混用旧清单和旧权限格式', (t) => {
  const { dir, build } = sandbox(t);
  const file = join(dir, 'src/work-plugin.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const first = build();
  assert.equal(first.status, 0, first.stderr);
  const output = join(dir, 'dist', manifest.id, 'work-plugin.json');
  const before = readFileSync(output);
  for (const legacy of ['orca-plugin.json', 'chat-plugin.json']) {
    const path = join(dir, 'src', legacy);
    writeFileSync(path, '{}');
    const result = build();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /仅支持 work-plugin.json/);
    rmSync(path);
  }
  for (const invalid of [
    { manifestVersion: undefined },
    { manifestVersion: 2 },
    { pluginApi: undefined },
    { pluginApi: null },
    { pluginApi: 1 },
    { engines: { work: '>=1.14.0' } },
    { engines: {} },
    { capabilities: [{ kind: 'storage:own' }] },
  ]) {
    writeFileSync(file, JSON.stringify({ ...manifest, ...invalid }));
    const result = build();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /work-plugin.json/);
  }
  assert.deepEqual(readFileSync(output), before);
});

test('改回原生控件时构建报错，保留已验证的成品', (t) => {
  const { dir, build } = sandbox(t);
  const first = build();
  assert.equal(first.status, 0, first.stderr);
  const { id } = JSON.parse(readFileSync(join(dir, 'src/work-plugin.json'), 'utf8'));
  const artifact = join(dir, 'dist', id, 'mini.js');
  const before = readFileSync(artifact);
  writeFileSync(join(dir, 'ui/mini.tsx'), 'export function Panel() { return <button>保存</button> }');
  const rejected = build();
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /ui\/mini\.tsx:1:\d+ .*shadcn Button/);
  assert.deepEqual(readFileSync(artifact), before);
  assert.deepEqual(readFileSync(join(dir, 'src/mini.js')), before);
});

test('菜单可以共享面板，也可以指向独立页面，缺失或重复声明会阻止发布', (t) => {
  const { dir, build } = sandbox(t);
  const file = join(dir, 'src/work-plugin.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const panel = manifest.contributes.panels[0].id;
  const link = { panel, title: '完整页面' };
  const set = (links) => writeFileSync(file, JSON.stringify({ ...manifest, leftSidebar: links }));
  for (const links of [[], [link], [{ ...link, entry: 'mini.html' }]]) {
    set(links);
    const result = build();
    assert.equal(result.status, 0, result.stderr);
  }
  const publish = join(dir, 'dist', manifest.id, 'work-plugin.json');
  const previous = readFileSync(publish);
  for (const links of [
    [{ ...link, entry: 'missing.html' }],
    [{ ...link, entry: null }],
    [{ ...link, entry: 'mini.js' }],
    [{ ...link, entry: '../mini.html' }],
    [{ ...link, panel: 'not-a-panel' }],
    [link, link],
  ]) {
    set(links);
    const result = build();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /左侧菜单/);
    assert.deepEqual(readFileSync(publish), previous);
  }
});

test('侧栏、菜单和聊天任务可分别设置初始开关，错误值不会覆盖已发布的版本', (t) => {
  const { dir, build } = sandbox(t);
  const file = join(dir, 'src/work-plugin.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  manifest.engines.work = '>=0.1.0';
  manifest.contributes.panels[0].defaultEnabled = false;
  manifest.leftSidebar = [{ panel: 'mini', title: '完整页面', defaultEnabled: true }];
  manifest.commands = [{ id: 'mini', title: '起草', slash: 'mini', template: '{{input}}', defaultEnabled: false }];
  writeFileSync(file, JSON.stringify(manifest));
  const result = build();
  assert.equal(result.status, 0, result.stderr);
  const published = join(dir, 'dist', manifest.id, 'work-plugin.json');
  assert.deepEqual(JSON.parse(readFileSync(published, 'utf8')), manifest);
  for (const invalid of [
    { commands: [{ ...manifest.commands[0], defaultEnabled: 'false' }] },
    { leftSidebar: [{ ...manifest.leftSidebar[0], defaultEnabled: null }] },
    { contributes: { panels: [{ ...manifest.contributes.panels[0], defaultEnabled: 1 }] } },
    { settings: [{ key: 'note', defaultEnabled: true }] },
    { contributes: { ...manifest.contributes, keybindings: [{ defaultEnabled: false }] } },
    { automationActions: [{ defaultEnabled: {} }] },
  ]) {
    writeFileSync(file, JSON.stringify({ ...manifest, ...invalid }));
    const rejected = build();
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /defaultEnabled/);
    assert.deepEqual(JSON.parse(readFileSync(published, 'utf8')), manifest);
  }
});

test('只读预览独立构建，拒绝无效格式、普通编辑器字段和非沙箱入口', (t) => {
  const { dir, build } = sandbox(t);
  const file = join(dir, 'src/work-plugin.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const preview = { id: 'archive', entry: 'mini.html', extensions: ['.tar.gz', '.TGZ'] };
  const write = (providers, overrides = {}) =>
    writeFileSync(file, JSON.stringify({ ...manifest, contributes: { previewProviders: providers }, ...overrides }));
  write([preview, { ...preview, id: 'documents', title: '文档', frame: 'iframe', extensions: ['.docx'], defaultEnabled: false }]);
  const first = build();
  assert.equal(first.status, 0, first.stderr);
  const output = join(dir, 'dist', manifest.id);
  const before = readFileSync(join(output, 'work-plugin.json'));
  assert.deepEqual(JSON.parse(before).contributes.previewProviders[0], preview);
  assert.equal(JSON.parse(before).contributes.panels, undefined);
  assert.ok(readFileSync(join(output, 'mini.js')).length > 0);
  for (const [providers, overrides] of [
    [[preview], { execution: 'trusted-worker', main: 'mini.js' }],
    [[preview], { execution: 'trusted-ui' }],
    [[preview, preview]],
    [[{ ...preview, contentKind: 'bytes' }]],
    [[{ ...preview, frame: 'react', entry: 'mini.js' }]],
    [[{ ...preview, entry: '../mini.html' }]],
    [[{ ...preview, entry: 'missing.html' }]],
    [[{ ...preview, entry: 'mini.js' }]],
    [[{ ...preview, extensions: ['.zip', '.ZIP'] }]],
    [[{ ...preview, extensions: [] }]],
    [[{ ...preview, extensions: ['*'] }]],
  ]) {
    write(providers, overrides);
    const rejected = build();
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /文件预览/);
    assert.deepEqual(readFileSync(join(output, 'work-plugin.json')), before);
  }
});

test('多入口构建传递相对路径，任一界面出错都不发布半成品', (t) => {
  const { dir, build } = sandbox(t);
  const first = build();
  assert.equal(first.status, 0, first.stderr);
  const panel = join(dir, 'src/mini.js');
  const prior = readFileSync(panel);
  const newView = join(dir, 'ui/views/wide.tsx');
  writeFileSync(
    join(dir, 'src/work-plugin.json'),
    JSON.stringify({
      ...JSON.parse(readFileSync(join(dir, 'src/work-plugin.json'), 'utf8')),
      leftSidebar: [{ panel: 'mini', title: '整页', entry: 'views/wide.html' }],
    }),
  );
  writeFileSync(newView, 'export const App=()=> <input />');
  writeFileSync(
    join(dir, 'src/views/wide.html'),
    '<div id="root"></div><link rel="stylesheet" href="./wide.css"><script src="./wide.js"></script>',
  );
  let result = build();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /wide\.tsx.*shadcn Input/);
  writeFileSync(newView, "import '../theme.css';import './missing-module';");
  writeFileSync(join(dir, 'ui/mini.tsx'), "import './theme.css';console.info('panel-changed');");
  result = build();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing-module/);
  assert.deepEqual(readFileSync(panel), prior);
  writeFileSync(newView, "import '../theme.css'; console.info('wide-ready');");
  result = build();
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(panel, 'utf8'), /panel-changed/);
  const page = join(dir, 'dist/test-plugin/views/wide');
  assert.match(readFileSync(page + '.js', 'utf8'), /wide-ready/);
  assert.match(readFileSync(page + '.css', 'utf8'), /--work-background/);
  assert.doesNotMatch(readFileSync(panel, 'utf8'), /wide-ready/);
});

test('React 入口复用注入的 hooks 与 JSX，支持双入口和独立菜单，拒绝未声明信任的构建', async (t) => {
  const { dir, build } = sandbox(t);
  const file = join(dir, 'src/work-plugin.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const menu = { panel: 'mini', title: '菜单', frame: 'react', entry: 'views/note.mjs' };
  const entry = join(dir, 'ui/views/note.tsx');
  writeFileSync(
    entry,
    `import {useState} from 'react'; import '../theme.css';
    export default function Page({work,visible}) { const [v]=useState('draft'); return <p>{work.surface} {String(visible)} {v}</p> }`,
  );
  const write = (m) => writeFileSync(file, JSON.stringify(m));
  const mixed = { ...manifest, execution: 'trusted-ui', engines: { work: '>=0.1.0' }, leftSidebar: [menu] };
  write(mixed);
  const first = build();
  assert.equal(first.status, 0, first.stderr);
  const artifact = join(dir, 'dist/test-plugin/views/note.mjs');
  const before = readFileSync(artifact, 'utf8');
  assert.doesNotMatch(before, /react-dom-client\.production|ReactCurrentDispatcher|createRoot\(/);
  const { default: create } = await import(artifact);
  const jsx = (tag, props) => ({ tag, props });
  const { Component, css } = create({ React: { useState: (v) => ['host-' + v] }, ReactDOM: {}, jsxRuntime: { jsx, jsxs: jsx } });
  assert.match(css, /--work-background/);
  const view = Component({ work: { surface: 'page' }, visible: true });
  assert.equal(view.props.children.join(''), 'page true host-draft');
  const panel = { id: 'mini', title: '侧栏', entry: menu.entry, frame: 'react' };
  for (const link of [
    { panel: 'mini', title: '菜单' },
    { panel: 'mini', title: '菜单', entry: 'mini.html', frame: 'iframe' },
  ]) {
    write({ ...mixed, contributes: { panels: [panel] }, leftSidebar: [link] });
    const result = build();
    assert.equal(result.status, 0, result.stderr);
  }
  for (const bad of [
    { ...mixed, execution: 'sandboxed-ui' },
    { ...mixed, leftSidebar: [{ ...menu, entry: 'mini.html' }] },
    { ...mixed, leftSidebar: [{ ...menu, entry: 'mini.js' }] },
    { ...mixed, leftSidebar: [{ ...menu, frame: 'unsupported' }] },
    { ...mixed, capabilities: ['worklog:manage'] },
    { ...mixed, contributes: { panels: [{ ...panel, entry: 'missing.mjs' }] } },
  ]) {
    write(bad);
    const result = build();
    assert.equal(result.status, 1, JSON.stringify(bad));
    assert.equal(readFileSync(artifact, 'utf8'), before);
  }
  write(mixed);
  writeFileSync(entry, `import {createRoot} from 'react-dom/client'; createRoot(document.body);`);
  const invalid = build();
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /createRoot/);
});

test('声明式入口支持独立 JSON、共享面板和纯数据项目，错误配置保留上一版', (t) => {
  const { dir, build } = sandbox(t);
  const path = join(dir, 'src/work-plugin.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const entry = 'views/note.json';
  const file = join(dir, 'src', entry);
  const write = (m, view) => {
    writeFileSync(path, JSON.stringify(m));
    writeFileSync(file, JSON.stringify(view));
  };
  const note = { view: 'note', title: '我的笔记', field: 'note' };
  const mixed = {
    ...manifest,
    engines: { work: '>=0.1.0' },
    capabilities: ['storage:own'],
    leftSidebar: [{ panel: 'mini', title: '菜单', entry, frame: 'declarative' }],
  };
  for (const view of [
    note,
    { ...note, view: 'list' },
    { ...note, view: 'form', fields: [{ id: 'name', type: 'text', label: '名字' }] },
    { ...note, view: 'dashboard', fields: [{ id: 'count', label: '总数' }] },
  ]) {
    write(mixed, view);
    const result = build();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'dist/test-plugin', entry), 'utf8')), view);
  }
  const pure = {
    ...mixed,
    execution: 'declarative',
    contributes: { panels: [{ id: 'mini', title: '模板', frame: 'declarative', entry }] },
    leftSidebar: [{ panel: 'mini', title: '菜单' }],
  };
  for (const path of ['ui/mini.tsx', 'src/mini.html', 'src/mini.css', 'src/mini.js']) rmSync(join(dir, path));
  write(pure, note);
  const result = build();
  assert.equal(result.status, 0, result.stderr);
  for (const [m, v] of [
    [pure, { ...note, script: 'unexpected' }],
    [pure, { ...note, view: 'form', fields: [] }],
    [pure, { ...note, field: 'constructor' }],
    [
      pure,
      {
        ...note,
        view: 'dashboard',
        fields: [
          { id: 'a', label: 'A' },
          { id: 'a', label: 'B' },
        ],
      },
    ],
    [{ ...pure, main: 'mini.js' }, note],
    [{ ...pure, capabilities: [] }, note],
    [{ ...pure, engines: { work: '>=0.2.0' } }, note],
  ]) {
    write(m, v);
    const result = build();
    assert.equal(result.status, 1, JSON.stringify(v));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'dist/test-plugin', entry), 'utf8')), note);
  }
});

test('聊天模板离线构建验证接口、Worker、固定 provider 和管理面板', (t) => {
  const { dir, build } = sandbox(t);
  const file = join(dir, 'src/work-plugin.json');
  const previous = JSON.parse(readFileSync(file, 'utf8'));
  const entry = 'chat.json';
  writeFileSync(
    join(dir, 'src/worker.mjs'),
    "export function activate(work){work.panels.handle('work.chat.business',()=>({state:{revision:'one'}}));}",
  );
  const view = { view: 'chat', extends: 'work.workspace.chat@0', title: '业务问答', provider: 'business', tools: 'mini' };
  const manifest = {
    ...previous,
    execution: 'trusted-worker',
    main: 'worker.mjs',
    capabilities: ['storage:own', 'agent:launch'],
    engines: { work: '>=0.1.0' },
    leftSidebar: [{ panel: 'mini', title: '业务问答', entry, frame: 'declarative' }],
  };
  const write = (m, v) => {
    writeFileSync(file, JSON.stringify(m));
    writeFileSync(join(dir, 'src', entry), JSON.stringify(v));
  };
  write(manifest, view);
  let result = build();
  assert.equal(result.status, 0, result.stderr);
  const artifact = join(dir, 'dist/test-plugin', entry);
  for (const [m, v] of [
    [{ ...manifest, engines: { work: '>=0.2.0' } }, view],
    [{ ...manifest, execution: 'sandboxed-ui' }, view],
    [{ ...manifest, capabilities: ['storage:own'] }, view],
    [manifest, { ...view, extends: 'work.workspace.chat@2' }],
    [manifest, { ...view, field: 'private' }],
    [manifest, { ...view, provider: 'arbitrary.method' }],
    [manifest, { ...view, tools: 'missing' }],
  ]) {
    write(m, v);
    result = build();
    assert.equal(result.status, 1, JSON.stringify(v));
    assert.deepEqual(JSON.parse(readFileSync(artifact, 'utf8')), view);
  }
});

test('React 入口与宿主共用焦点和 Esc 栈', async (t) => {
  const { dir, build } = sandbox(t);
  const file = join(dir, 'src/work-plugin.json');
  const m = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(
    file,
    JSON.stringify({
      ...m,
      engines: { work: '>=0.1.0' },
      execution: 'trusted-ui',
      contributes: { panels: [{ id: 'mini', title: '层', entry: 'layer.react.js', frame: 'react' }] },
    }),
  );
  mkdirSync(join(dir, 'ui/components/ui'), { recursive: true });
  writeFileSync(
    join(dir, 'ui/components/ui/layer.tsx'),
    "import {FocusScope} from '@radix-ui/react-focus-scope';import {DismissableLayer} from '@radix-ui/react-dismissable-layer';export function Layer(){return <FocusScope><DismissableLayer>共享弹层</DismissableLayer></FocusScope>}",
  );
  writeFileSync(join(dir, 'ui/layer.react.tsx'), "export {Layer as default} from '@/components/ui/layer';import './theme.css';");
  const result = build();
  assert.equal(result.status, 0, result.stderr);
  const { default: create } = await import(join(dir, 'dist/test-plugin/layer.react.js'));
  const jsx = (tag, props) => ({ tag, props });
  const { Component } = create({
    React: {},
    ReactDOM: { WorkFocusScope: { FocusScope: 'host-scope' }, WorkDismissableLayer: { DismissableLayer: 'host-layer' } },
    jsxRuntime: { jsx, jsxs: jsx },
  });
  const view = Component();
  assert.equal(view.tag, 'host-scope');
  assert.equal(view.props.children.tag, 'host-layer');
});

test('应用服务校验版本、执行模式、握手协议和迁移声明', (t) => {
  const { dir, build } = sandbox(t);
  const file = join(dir, 'src/work-plugin.json');
  const m = JSON.parse(readFileSync(file, 'utf8'));
  const base = {
    ...m,
    engines: { work: '>=0.1.0' },
    execution: 'trusted-worker',
    main: 'worker.mjs',
    service: { scope: 'application', protocol: 0 },
  };
  writeFileSync(join(dir, 'src/worker.mjs'), 'export function activate(){}');
  for (const bad of [
    { ...base, execution: 'trusted-ui' },
    { ...base, main: undefined },
    { ...base, service: { scope: 'window', protocol: 0 } },
    { ...base, service: { scope: 'application' } },
    { ...base, service: { scope: 'application', protocol: 1 } },
    { ...base, service: { ...base.service, migrations: ['work.messages.v1'] } },
    { ...base, service: { ...base.service, unknown: true } },
  ]) {
    writeFileSync(file, JSON.stringify(bad));
    const r = build();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /应用级服务/);
  }
  writeFileSync(file, JSON.stringify(base));
  const r = build();
  assert.equal(r.status, 0, r.stderr);
});

test('MCP 构建校验显式可信应用服务、面板引用与输入声明', (t) => {
  const { dir, build } = sandbox(t);
  const file = join(dir, 'src/work-plugin.json');
  const m = JSON.parse(readFileSync(file, 'utf8'));
  const panel = m.contributes.panels[0].id;
  const server = {
    id: 'docs',
    title: '资料查询',
    panel,
    defaultEnabled: false,
    tools: [{ name: 'search', description: '查询资料', inputSchema: { type: 'object' } }],
  };
  const base = {
    ...m,
    engines: { work: '>=0.1.0' },
    execution: 'trusted-worker',
    main: 'worker.mjs',
    service: { scope: 'application', protocol: 0 },
    mcpServers: [server],
  };
  writeFileSync(join(dir, 'src/worker.mjs'), 'export function activate(){}');
  for (const bad of [
    { ...base, service: undefined },
    { ...base, mcpServers: [{ ...server, panel: 'missing' }] },
    { ...base, mcpServers: [server, server] },
    { ...base, mcpServers: [{ ...server, defaultEnabled: null }] },
    { ...base, mcpServers: [{ ...server, tools: [{ ...server.tools[0], inputSchema: { type: 'string' } }] }] },
  ]) {
    writeFileSync(file, JSON.stringify(bad));
    const r = build();
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /MCP/);
  }
  writeFileSync(file, JSON.stringify(base));
  const r = build();
  assert.equal(r.status, 0, r.stderr);
});
