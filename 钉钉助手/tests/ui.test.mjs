import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { checkSource, checkUI, fingerprint, uiEntries } from '../check-ui.mjs';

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
  assert.ok(names.length > 0, '至少需要一个离线入口');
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
      version: '0.1.0',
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
  const output = join(dir, 'dist', 'work-plugin.json');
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
    { contributes: { panels: [{ ...manifest.contributes.panels[0], defaultEnabled: 'true' }] } },
    { leftSidebar: [{ panel: 'mini', title: '菜单', defaultEnabled: 0 }] },
    { commands: [{ id: 'task', title: '任务', template: '{{input}}', defaultEnabled: null }] },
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
  const artifact = join(dir, 'dist', 'mini.js');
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
  for (const links of [[], [link], [{ ...link, entry: 'mini.html', defaultEnabled: false }]]) {
    set(links);
    const result = build();
    assert.equal(result.status, 0, result.stderr);
  }
  const publish = join(dir, 'dist', 'work-plugin.json');
  const previous = readFileSync(publish);
  for (const links of [
    [{ ...link, frame: 'react' }],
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
  const page = join(dir, 'dist/views/wide');
  assert.match(readFileSync(page + '.js', 'utf8'), /wide-ready/);
  assert.match(readFileSync(page + '.css', 'utf8'), /--work-background/);
  assert.doesNotMatch(readFileSync(panel, 'utf8'), /wide-ready/);
});
