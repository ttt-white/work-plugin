// Build archives in a fresh directory, then verify their extracted contents.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';

if (process.platform !== 'darwin') throw Error('完整体验套件需要 macOS 的 ditto 和 codesign');
const root = resolve(import.meta.dirname, '..');
const dist = join(root, 'dist');
const plugin = join(dist, 'test-desktop');
const editor = join(dist, 'editor/test-desktop');
const manifest = JSON.parse(readFileSync(join(plugin, 'work-plugin.json')));
const version = manifest.version;
const work = join(dist, 'host/darwin-arm64/Work 本机测试版.app');
const demo = join(dist, 'examples/本机测试示例.app');
const assets = join(dist, 'icons');
const stage = realpathSync(mkdtempSync(join(dist, '.package-')));
const output = join(dist, 'release');
const checksums = [];
const binary = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim();
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
function files(dir, parent = '') {
  const results = [];
  for (const name of readdirSync(join(dir, parent)).sort()) {
    const file = join(parent, name);
    const stat = lstatSync(join(dir, file));
    if (stat.isDirectory()) results.push(...files(dir, file));
    else {
      assert(stat.isFile() && name !== '.DS_Store', '请先清理打包目录中的额外文件 ' + file);
      results.push([file, hash(join(dir, file)), stat.mode & 0o111]);
    }
  }
  return results;
}
function validateApp(app, id, appVersion) {
  const plist = join(app, 'Contents/Info.plist');
  const field = (key) => binary('plutil', ['-extract', key, 'raw', '-o', '-', plist]);
  assert.equal(field('CFBundleIdentifier'), id);
  assert.equal(field('CFBundleShortVersionString'), appVersion);
  assert.equal(field('LSMinimumSystemVersion'), '13.0');
  const executable = join(app, 'Contents/MacOS', field('CFBundleExecutable'));
  assert.equal(binary('lipo', ['-archs', executable]), 'arm64');
  assert(lstatSync(executable).mode & 0o111);
  binary('codesign', ['--verify', '--strict', '--deep', app]);
  assert(existsSync(join(app, 'Contents/Resources', field('CFBundleIconFile'))));
}
function archive(name, dir) {
  const file = name + '.zip';
  const zip = join(stage, file);
  binary('ditto', ['-c', '-k', '--keepParent', '--noextattr', '--noqtn', dir, zip]);
  const extract = join(stage, 'check', name);
  binary('ditto', ['-x', '-k', zip, extract]);
  assert.deepEqual(readdirSync(extract), [basename(dir)]);
  const copy = join(extract, basename(dir));
  assert.deepEqual(files(copy), files(dir));
  checksums.push(hash(zip) + '  ' + file);
  console.log('解压内容与执行权限一致', file);
  return copy;
}
function copy(from, to) {
  binary('ditto', ['--noextattr', '--noqtn', from, to]);
}
try {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(version, JSON.parse(readFileSync(join(root, 'package.json'))).version);
  assert.equal(manifest.contributes.panels[0].icon, 'test-desktop');
  for (const dir of [plugin, editor, assets]) {
    assert.equal(hash(join(dir, 'test-desktop.svg')), hash(join(root, 'src/test-desktop.svg')));
  }
  const name = 'test-desktop-' + version;
  archive(name, plugin);
  archive(name + '-editor', editor);
  const icons = join(stage, 'test-desktop-icons');
  copy(assets, icons);
  copyFileSync(join(root, 'host/work-desktop-icon.patch'), join(icons, 'work-desktop-icon.patch'));
  copyFileSync(join(dist, 'previews/icon-webkit.png'), join(icons, 'work-preview.png'));
  archive(name + '-icons', icons);

  binary(process.execPath, ['build.mjs', '--project', stage]);
  const source = archive(name + '-source', join(stage, 'plugins/test-desktop'));
  assert(!existsSync(join(source, 'node_modules')));
  binary(process.execPath, ['build.mjs'], source);
  binary(process.execPath, ['build.mjs', '--editor'], source);
  assert.deepEqual(files(join(source, 'dist/test-desktop')), files(plugin));
  assert.deepEqual(files(join(source, 'dist/editor/test-desktop')), files(editor));
  console.log('源码无依赖离线重建通过，两个安装目录逐字节一致');

  const workId = 'com.ttjl.work.desktoptest';
  const demoId = 'local.work.desktop-example';
  validateApp(archive('work-desktop-preview-0.2.2-darwin-arm64', work), workId, '0.2.2');
  validateApp(archive(name + '-demo-darwin-arm64', demo), demoId, version);
  const kit = join(stage, '本机应用测试体验套件');
  mkdirSync(kit);
  for (const part of [plugin, work, demo]) copy(part, join(kit, basename(part)));
  for (const sample of ['five-steps.txt', 'window-change.txt']) {
    copyFileSync(join(root, 'examples', sample), join(kit, sample));
  }
  copyFileSync(join(root, 'docs/体验说明.txt'), join(kit, '体验说明.txt'));
  const bundle = archive(name + '-macos-arm64', kit);
  validateApp(join(bundle, basename(work)), workId, '0.2.2');
  validateApp(join(bundle, basename(demo)), demoId, version);
  assert.deepEqual(files(join(bundle, 'test-desktop')), files(plugin));
  const list = checksums.join('\n') + '\n';
  writeFileSync(join(stage, 'SHA256SUMS'), list);
  binary('shasum', ['-a', '256', '-c', 'SHA256SUMS'], stage);
  mkdirSync(output, { recursive: true });
  for (const line of checksums) {
    const file = line.split('  ')[1];
    renameSync(join(stage, file), join(output, file));
  }
  renameSync(join(stage, 'SHA256SUMS'), join(output, 'SHA256SUMS'));
  console.log(binary('shasum', ['-a', '256', '-c', 'SHA256SUMS'], output));
} finally {
  rmSync(stage, { recursive: true, force: true });
}
