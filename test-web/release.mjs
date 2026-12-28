// Stage every deliverable, read it back, and publish only validated archives.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { digestOf, runtimeArchive, zipTree } from './runner/archive.mjs';
import { outDir, target, verify } from './runner/package.mjs';

const root = import.meta.dirname,
  dist = join(root, 'dist'),
  out = join(dist, 'release');
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const info = read(join(root, 'package.json'));
assert.equal(info.name, 'test-web');
assert.match(info.version, /^\d+\.\d+\.\d+$/);
const prefix = info.name + '-' + info.version;
const editor = join(dist, info.name),
  connected = join(dist, 'integration', info.name);
const onlyPlugins = process.argv.includes('--plugins-only');
const files = new Map();
mkdirSync(out, { recursive: true });
const stage = mkdtempSync(join(dist, '.release-'));
// Rebuild outside this project to avoid resolving any of its dependencies.
const temp = mkdtempSync(join(tmpdir(), 'test-web-release-'));
const exec = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, encoding: 'utf8' }).trim();
function track(path) {
  const name = basename(path);
  assert(!files.has(name) && lstatSync(path).isFile());
  files.set(name, { path, hash: digestOf(path) });
}
function include(src) {
  const dest = join(stage, basename(src));
  copyFileSync(src, dest);
  track(dest);
  return dest;
}
function inventory(dir) {
  const result = {};
  for (const file of readdirSync(dir, { recursive: true }).sort()) {
    const path = join(dir, file),
      stat = lstatSync(path);
    if (stat.isDirectory()) continue;
    assert(stat.isFile() && basename(file) !== '.DS_Store' && !basename(file).startsWith('._'), '请检查打包目录 ' + file);
    result[file] = [digestOf(path), stat.size, !!(stat.mode & 0o111)];
  }
  return result;
}
function bundle(dir, name) {
  const file = join(stage, name + '.zip'),
    expanded = join(temp, 'check', name);
  // Use explicit UTF-8 filenames for all archives, including the app. Finder's
  // ditto writer can emit AppleDouble sidecars and ambiguous filename encodings.
  const from = join(temp, 'pack', name);
  mkdirSync(from, { recursive: true });
  cpSync(dir, join(from, basename(dir)), { recursive: true });
  zipTree(from, file);
  if (process.platform === 'darwin') exec('/usr/bin/ditto', ['-x', '-k', file, expanded]);
  else
    exec(process.env.PYTHON || 'python3', [
      '-c',
      String.raw`import sys, zipfile, os
with zipfile.ZipFile(sys.argv[1]) as z:
    for f in z.infolist():
        path = z.extract(f, sys.argv[2])
        if f.external_attr >> 16 & 0o111: os.chmod(path, 0o755)`,
      file,
      expanded,
    ]);
  assert.deepEqual(readdirSync(expanded), [basename(dir)]);
  const unpacked = join(expanded, basename(dir));
  assert.deepEqual(inventory(unpacked), inventory(dir));
  track(file);
  console.log('解压内容与执行权限一致', basename(file));
  return unpacked;
}
function pluginArchive(folder, mode) {
  const manifest = read(join(folder, 'work-plugin.json'));
  assert.equal(manifest.id, info.name);
  assert.equal(manifest.version, info.version);
  assert.equal(manifest.execution, 'sandboxed-ui');
  assert.equal(manifest.contributes.panels[0].icon, info.name);
  assert.equal(manifest.capabilities.includes('testing:web'), mode === 'connected');
  assert.equal(manifest.engines.work, mode === 'connected' ? '>=1.7.0' : '>=1.6.0');
  const all = inventory(folder);
  for (const name of [
    'page.html',
    'panel.html',
    'page.js',
    'panel.js',
    'page.css',
    'panel.css',
    'test-web.svg',
    manifest.cover.path,
    ...manifest.screenshots.map((item) => item.path),
  ])
    assert(all[name], '安装包缺少 ' + name);
  assert(Object.values(all).reduce((sum, [, size]) => sum + size, 0) <= 50 * 1024 * 1024);
  const expected = inventory(join(root, 'src'));
  delete expected['work-plugin.json'];
  delete all['work-plugin.json'];
  assert.deepEqual(all, expected);
  bundle(folder, prefix + '-' + mode);
}
function sourceArchive() {
  exec(process.execPath, ['build.mjs', '--project', temp]);
  const folder = bundle(join(temp, 'plugins', info.name), prefix + '-source');
  assert(!existsSync(join(folder, 'node_modules')) && !existsSync(join(folder, 'dist')));
  assert(existsSync(join(folder, '.agents/skills/work-plugin-ui/SKILL.md')));
  exec(process.execPath, ['build.mjs'], folder);
  for (const path of ['test-web', 'integration/test-web']) {
    assert.deepEqual(inventory(join(folder, 'dist', path)), inventory(join(dist, path)));
  }
  console.log('源码包离线重建通过，两个插件与原安装目录逐字节一致');
}
function iconArchive() {
  const icons = join(temp, 'test-web-icons');
  mkdirSync(icons);
  const art = readFileSync(join(root, 'src/test-web.svg'), 'utf8');
  assert.equal(readFileSync(join(dist, 'icons/test-web.svg'), 'utf8'), art);
  writeFileSync(join(icons, 'test-web.svg'), art);
  const patch = include(join(root, 'host/work-web-icon.patch'));
  assert(
    readFileSync(patch, 'utf8').includes(
      art
        .trimEnd()
        .split('\n')
        .map((line) => '+' + line)
        .join('\n'),
    ),
  );
  copyFileSync(patch, join(icons, basename(patch)));
  for (const size of [16, 20, 24, 32, 36, 48, 64, 80, 128, 256, 512, 1024]) {
    const name = 'test-web-' + size + '.png';
    const data = readFileSync(join(dist, 'icons', name));
    assert.equal(data.subarray(1, 4).toString(), 'PNG');
    assert.equal(data.readUInt32BE(16), size);
    assert.equal(data.readUInt32BE(20), size);
    assert.equal(data[25], 6, '需要带透明通道的 PNG');
    writeFileSync(join(icons, name), data);
  }
  const macIcon = join(dist, 'icons/test-web.icns');
  assert.equal(readFileSync(macIcon).subarray(0, 4).toString(), 'icns');
  copyFileSync(macIcon, join(icons, basename(macIcon)));
  for (const engine of ['chromium', 'webkit'])
    copyFileSync(join(dist, 'checks/icon-' + engine + '.png'), join(icons, 'work-preview-' + engine + '.png'));
  bundle(icons, 'test-web-icons');
}
function hostArtifacts() {
  const archive = runtimeArchive();
  const patch = include(join(dist, 'integration/work-web.patch'));
  const content = readFileSync(patch, 'utf8');
  for (const value of [archive.name, archive.pin, archive.sha256])
    assert(content.includes(value), '运行包已更新，请先重新生成 Work 接入补丁');
  track(archive.file);
  track(join(out, 'runtime.json'));
  const desktop = join(dist, 'integration/work-desktop-slot.patch');
  if (existsSync(desktop)) include(desktop);
  const base = join(dist, 'base', target),
    marker = join(base, 'current.json');
  if (existsSync(marker)) {
    const pin = read(marker).active;
    assert.match(pin, /^[0-9a-f]{64}$/);
    const folder = join(base, pin);
    assert.equal(verify(folder, pin).web, false);
    const zip = join(stage, 'work-testing-base-' + target + '-' + pin.slice(0, 12) + '.zip');
    zipTree(folder, zip);
    track(zip);
  }
  return archive;
}
function macKit(archive) {
  assert.equal(target, 'darwin-arm64', '完整体验包仅支持 Apple 芯片 Mac。仅打包插件可使用 pnpm release:plugins');
  const name = 'Work Web Lab.app',
    kit = join(temp, '网页自动化测试体验套件');
  mkdirSync(join(kit, 'examples'), { recursive: true });
  exec('/usr/bin/ditto', ['--noextattr', '--noqtn', join(dist, 'lab', name), join(kit, name)]);
  cpSync(connected, join(kit, info.name), { recursive: true });
  for (const sample of ['orders.json', 'orders.csv', 'orders.mjs', 'orders.html'])
    copyFileSync(join(root, 'examples', sample), join(kit, 'examples', sample));
  copyFileSync(join(root, 'docs/体验说明.txt'), join(kit, '体验说明.txt'));
  const command = '启动订单示例.command';
  const nodeSha = digestOf(join(outDir, archive.pin, 'runner/tools/node'));
  const script = readFileSync(join(root, 'examples', command), 'utf8')
    .replace('@WEB_RUNTIME@', archive.pin)
    .replace('@WEB_NODE_SHA256@', nodeSha);
  assert(script.includes(archive.pin) && script.includes(nodeSha));
  writeFileSync(join(kit, command), script, { mode: 0o755 });
  const copy = bundle(kit, prefix + '-macos-arm64');
  exec('/bin/zsh', ['-n', join(copy, command)]);
  assert(lstatSync(join(copy, command)).mode & 0o111);
  assert.deepEqual(inventory(join(copy, info.name)), inventory(connected));
  const app = join(copy, name),
    contents = join(app, 'Contents');
  const field = (key) => exec('/usr/bin/plutil', ['-extract', key, 'raw', join(contents, 'Info.plist')]);
  assert.equal(field('CFBundleIdentifier'), 'local.work.web-lab');
  assert.equal(field('LSMinimumSystemVersion'), '13.0');
  const executable = join(contents, 'MacOS', field('CFBundleExecutable'));
  assert.equal(exec('/usr/bin/lipo', ['-archs', executable]), 'arm64');
  assert(lstatSync(executable).mode & 0o111);
  exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const resources = join(contents, 'Resources');
  assert(existsSync(join(resources, field('CFBundleIconFile'))));
  assert.equal(digestOf(join(resources, 'work-testing', archive.name)), archive.sha256);
  assert.equal(digestOf(join(resources, 'icon.png')), digestOf(join(dist, 'icons/test-web-1024.png')));
  console.log('体验包签名、图标、运行包、插件及启动器通过检查', field('CFBundleShortVersionString'), target);
}
try {
  pluginArchive(editor, 'editor');
  pluginArchive(connected, 'connected');
  if (!onlyPlugins) {
    sourceArchive();
    iconArchive();
    macKit(hostArtifacts());
  }
  const checks =
    [...files]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, f]) => f.hash + '  ' + name)
      .join('\n') + '\n';
  const sums = onlyPlugins ? 'SHA256SUMS.plugins' : 'SHA256SUMS';
  writeFileSync(join(stage, sums), checks);
  for (const [name, { path, hash }] of files) {
    const to = join(out, name);
    if (path !== to) renameSync(path, to);
    assert.equal(digestOf(to), hash);
  }
  renameSync(join(stage, sums), join(out, sums));
  console.log(checks);
} finally {
  rmSync(temp, { recursive: true, force: true });
  rmSync(stage, { recursive: true, force: true });
}
