import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { brotliDecompressSync } from 'node:zlib';
import { packageTarget, runtimeFiles } from '../worker/runtime-files.mjs';
import { activate } from '../worker/index.ts';

const root = join(import.meta.dirname, '..');
const source = join(root, 'src');
const { version } = JSON.parse(readFileSync(join(root, 'package.json')));
const work = JSON.parse(readFileSync(join(source, 'work-plugin.json')));
const node = (cwd, ...args) => spawnSync(process.execPath, ['build.mjs', ...args], { cwd, encoding: 'utf8' });

test('开发导出可离线重建，保留原生源码和测试权限，不覆盖本地修改', (t) => {
  const project = mkdtempSync(join(tmpdir(), 'Work 插件导出-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const create = () => node(root, '--project', project);
  const target = join(project, 'plugins/chat-dingtalk');
  const first = create();
  assert.equal(first.status, 0, first.stderr);
  const second = create();
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /内容未变/);
  for (const file of [
    '.agents/skills/work-plugin-ui/SKILL.md',
    'ui/page.tsx',
    'ui/panel.tsx',
    'ui/inbox.tsx',
    'src/sdk.ts',
    'worker/service.go',
    'worker/desk/store.go',
    'worker/index.ts',
    'worker/bundle.mjs',
    'worker/go.mod',
    'worker/go.sum',
    'pnpm-lock.yaml',
  ]) {
    assert.ok(readFileSync(join(target, file)).equals(readFileSync(join(root, file))), file);
  }
  accessSync(join(target, 'tests/fixture/dws.cjs'), constants.X_OK);
  for (const file of ['build', 'dist', 'node_modules', 'desktop', 'chat-dingtalk']) {
    assert.equal(existsSync(join(target, file)), false, file);
  }
  const edited = join(target, 'README.md');
  writeFileSync(edited, '本地修改');
  const conflict = create();
  assert.equal(conflict.status, 1, conflict.stdout);
  assert.match(conflict.stderr, /未覆盖/);
  assert.equal(readFileSync(edited, 'utf8'), '本地修改');
  const build = node(target);
  assert.equal(build.status, 0, build.stderr);
  for (const file of runtimeFiles(work, version)) {
    assert.ok(
      readFileSync(join(target, 'dist', file)).equals(readFileSync(join(root, 'src', file))),
      file,
    );
  }
  writeFileSync(join(target, 'src/desk.db'), '测试数据');
  const invalid = node(target);
  assert.equal(invalid.status, 1, invalid.stdout);
  assert.match(invalid.stderr, /未声明文件.*desk.db/);
  assert.equal(existsSync(join(target, 'dist/desk.db')), false);
});

test('只为 Apple 芯片 Mac 与 Windows x64 生成单架构安装包', () => {
  assert.equal(packageTarget('darwin', 'arm64'), 'darwin-arm64');
  assert.equal(packageTarget('win32', 'x64'), 'windows-amd64');
  for (const [platform, arch] of [['darwin', 'x64'], ['win32', 'arm64'], ['linux', 'x64'], ['linux', 'arm64']]) {
    assert.throws(() => packageTarget(platform, arch), /安装包仅支持/);
  }
});

test('协议不匹配时 Worker 在启动本机服务前退出', async () => {
  for (const api of [{ major: 0 }, { protocol: '0', major: 0 }, { protocol: 0, major: 1 }]) {
    await assert.rejects(activate({ api }), /Work 插件协议 0/);
  }
});

test('Work 插件入口、命令、权限与本机单架构服务一致', () => {
  assert.deepEqual(work.engines, { work: '>=0.1.0' });
  assert.equal(work.manifestVersion, 0);
  assert.equal(work.pluginApi, 0);
  assert.equal(work.version, version);
  for (const feature of [...work.contributes.panels, ...work.leftSidebar, ...work.commands]) {
    assert.equal(feature.defaultEnabled, true);
  }
  for (const invalid of [{ manifestVersion: 2 }, { pluginApi: undefined }, { pluginApi: '0' }, { engines: {} }]) {
    assert.throws(() => runtimeFiles({ ...work, ...invalid }, version), /标识/);
  }
  assert.throws(() => runtimeFiles({ ...work, capabilities: [] }, version), /权限/);
  assert.throws(() => runtimeFiles({ ...work, leftSidebar: [] }, version), /入口/);
  assert.throws(() => runtimeFiles({ ...work, commands: [] }, version), /命令/);
  assert.throws(() => runtimeFiles(work, '0.0.0'), /版本/);
  assert.throws(() => runtimeFiles({ ...work, cover: undefined }, version), /封面/);
  assert.throws(() => runtimeFiles({ ...work, screenshots: [] }, version), /截图/);
  assert.throws(() => runtimeFiles({ ...work, cover: { path: 'assets/../cover.png' } }, version), /路径/);
  assert.throws(() => runtimeFiles({ ...work, engines: { ...work.engines, chat: '>=1.0.0' } }, version), /标识/);
  const digest = (data) => createHash('sha256').update(data).digest('hex');
  const checksums = JSON.parse(readFileSync(join(source, 'bin/checksums.json')));
  const target = packageTarget();
  assert.deepEqual(Object.keys(checksums), [target]);
  assert.deepEqual(readdirSync(join(source, 'bin')).sort(), ['checksums.json', target + '.br'].sort());
  const bin = readFileSync(join(source, 'bin', target + '.br'));
  assert.equal(digest(brotliDecompressSync(bin, { maxOutputLength: 16 << 20 })), checksums[target]);
  for (const image of [work.cover, ...work.screenshots]) {
    assert.equal(digest(readFileSync(join(source, image.path))), image.sha256);
  }
});

test('面板和 Go 服务使用相同的请求集合', async () => {
  const { Service } = await import('../ui/service.ts');
  const service = readFileSync(join(root, 'worker/service.go'), 'utf8');
  const methods = Array.from(service.matchAll(/case "([a-zA-Z]+)":/g), (m) => m[1]);
  assert.deepEqual(Object.keys(Service).sort(), methods.sort());
});
