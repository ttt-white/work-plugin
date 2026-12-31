import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { runtimeFiles } from '../worker/runtime-files.mjs';
import { activate } from '../worker/index.ts';

const root = resolve(import.meta.dirname, '..');
const read = (dir, path) => readFileSync(join(dir, path), 'utf8');
const json = (dir, path) => JSON.parse(read(dir, path));
const { version } = json(root, 'package.json');
const source = join(root, 'src');
const work = json(source, 'work-plugin.json');

function checkRuntime(dir) {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(dir.length + 1)
        .replaceAll('\\', '/'),
    );
  assert.deepEqual(files.sort(), [...runtimeFiles(work, version)].sort());
  for (const file of files) {
    assert.deepEqual(readFileSync(join(dir, file)), readFileSync(join(source, file)), file);
  }
}

test('TAPD 的两个 SDK 入口沿用同一标识、权限与任务，清单中的图片随包提供', () => {
  assert.equal(work.publisher + '.' + work.id, 'local.tapd');
  assert.equal(work.manifestVersion, 0);
  assert.equal(work.pluginApi, 0);
  assert.equal(work.version, version);
  assert.deepEqual(work.engines, { work: '>=0.1.0' });
  assert.deepEqual(work.capabilities, ['storage:own', 'agent:launch', 'automation:write']);
  assert.deepEqual(work.contributes.panels, [
    { id: 'tapd', title: 'TAPD', icon: 'tapd', entry: 'panel.html', frame: 'iframe', defaultEnabled: true },
  ]);
  assert.equal(work.execution, 'trusted-worker');
  assert.equal(work.main, 'worker.mjs');
  assert.ok(!Object.hasOwn(work, 'icon'));
  assert.deepEqual(
    readdirSync(source).filter((name) => name.endsWith('-plugin.json')),
    ['work-plugin.json'],
  );
  assert.deepEqual(work.commands, [
    { id: 'tapd-story-doc', title: '一键修复', slash: 'tapd-story-doc', template: '{{input}}', defaultEnabled: true },
  ]);
  assert.deepEqual(work.leftSidebar, [{ panel: 'tapd', title: 'TAPD', entry: 'page.html', defaultEnabled: true }]);
  assert.deepEqual(work.queries, [
    { id: 'related', title: '与我相关的工单', panel: 'tapd', methods: ['tapd.connect', 'tapd.list'] },
  ]);
  for (const surface of ['panel', 'page']) {
    const bundle = read(source, surface + '.js');
    assert.match(bundle, /globalThis\.work\b/);
    assert.doesNotMatch(bundle, /(?:globalThis|window)\.orca\b/);
    assert.doesNotMatch(read(source, surface + '.css'), /--orca-/);
  }
  assert.match(read(source, 'panel.js'), /work\.openPage/);
  assert.doesNotMatch(read(source, 'page.js'), /work\.openPage/);
  const readme = read(root, 'README.md').replaceAll('](src/assets/', '](assets/');
  const images = [...readme.matchAll(/^!\[.*?\]\(([^)]+)\)/gm)].map((match) => match[1]);
  assert.deepEqual(images.sort(), work.screenshots.map(({ path }) => path).sort());
  const output = join(root, 'dist');
  checkRuntime(resolve(process.env.TAPD_TEST_PACKAGE || (existsSync(output) ? output : source)));
});

test('拒绝丢失入口、越界资源、错误版本和非预期 Worker', () => {
  assert.throws(() => runtimeFiles({ ...work, leftSidebar: [] }, version), /入口/);
  assert.throws(() => runtimeFiles({ ...work, cover: { path: 'assets/../other.png' } }, version), /路径/);
  assert.throws(() => runtimeFiles(work, '0.0.0'), /版本/);
  assert.throws(() => runtimeFiles({ ...work, cover: undefined }, version), /封面/);
  assert.throws(() => runtimeFiles({ ...work, screenshots: [] }, version), /截图/);
  assert.throws(() => runtimeFiles({ ...work, main: 'other.mjs' }, version), /Worker/);
});

test('协议不匹配时 Worker 不注册 TAPD 接口', () => {
  for (const api of [{ major: 0 }, { protocol: '0', major: 0 }, { protocol: 0, major: 1 }]) {
    assert.throws(() => activate({ api }), /Work 插件协议 0/);
  }
});

test('TAPD 发布检查拒绝不兼容的清单、权限和任务声明', () => {
  for (const invalid of [
    { manifestVersion: 2 }, { pluginApi: undefined }, { pluginApi: '0' }, { engines: {} }, { icon: 'assets/icon.png' },
  ]) {
    assert.throws(() => runtimeFiles({ ...work, ...invalid }, version), /work-plugin.json v0/);
  }
  for (const queries of [[], [{ ...work.queries[0], methods: ['tapd.connect', 'tapd.save'] }]]) {
    assert.throws(() => runtimeFiles({ ...work, queries }, version), /只读查询/);
  }
  for (const capabilities of [
    [],
    ['storage:own', 'storage:own', 'agent:launch'],
    [...work.capabilities, 'chat:read'],
    [{ kind: 'storage:own' }, ...work.capabilities.slice(1)],
  ]) {
    assert.throws(() => runtimeFiles({ ...work, capabilities }, version), /权限/);
  }
  for (const commands of [[], [{ ...work.commands[0], slash: 'test' }], [{ ...work.commands[0], template: 'test' }]]) {
    assert.throws(() => runtimeFiles({ ...work, commands }, version), /tapd-story-doc/);
  }
});

test('导出独立开发项目可离线构建，相同内容跳过且已有修改不会被覆盖', (t) => {
  const project = mkdtempSync(join(tmpdir(), 'tapd-sdk-'));
  t.after(() => rmSync(project, { force: true, recursive: true }));
  const exported = join(project, 'plugins', 'tapd');
  const build = (cwd, ...args) => spawnSync(process.execPath, ['build.mjs', ...args], { cwd, encoding: 'utf8' });
  const first = build(root, '--project', project);
  assert.equal(first.status, 0, first.stderr);
  for (const file of [
    '.agents/skills/work-plugin-ui/SKILL.md',
    'worker/index.ts',
    'shared/protocol.ts',
    'src/skills/tapd-story-doc/SKILL.md',
    'src/skills/tapd-story-doc/scripts/download-images.mjs',
    'ui/panel.tsx',
    'ui/page.tsx',
    'pnpm-lock.yaml',
    'tests/panel.browser.mts',
  ]) {
    assert.equal(read(exported, file), read(root, file));
  }
  for (const dir of ['.backup', 'node_modules', 'desktop', 'dist', '.build'])
    assert.equal(existsSync(join(exported, dir)), false);
  const repeat = build(root, '--project', project);
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.match(repeat.stdout, /内容未变/);
  const file = join(exported, 'tests', 'fixture.mts');
  const edited = readFileSync(file, 'utf8') + '\n// local edit\n';
  writeFileSync(file, edited);
  const conflict = build(root, '--project', project);
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /未覆盖/);
  assert.equal(readFileSync(file, 'utf8'), edited);
  const offline = build(exported);
  assert.equal(offline.status, 0, offline.stderr);
  const output = join(exported, 'dist');
  checkRuntime(output);
  writeFileSync(join(exported, 'src', 'config.toml'), '本地配置');
  const invalid = build(exported);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /未声明文件.*config.toml/);
  checkRuntime(output);
});
