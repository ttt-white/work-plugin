import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Only package a prepared source tree. The build never launches the plugin.
export function buildNative(project, { hiddenFiles = [] } = {}) {
  const root = resolve(project);
  const src = join(root, 'src');
  const target = join(root, 'dist');
  const files = new Map();
  let bytes = 0;
  let count = 0;
  const walk = (dir) => {
    assert(lstatSync(join(src, dir)).isDirectory(), '需要普通目录 ' + dir);
    const seen = new Set();
    for (const name of readdirSync(join(src, dir))) {
      const path = dir + name;
      assert(!seen.has(name.toLowerCase()) && !/[\\<>:"|?*\p{Cc}]|[. ]$/u.test(name) && Buffer.byteLength(path) <= 1024, path);
      assert(!/^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(name), path);
      assert(!['node_modules', '.git'].includes(name) && (!name.startsWith('.') || hiddenFiles.includes(path)), path);
      seen.add(name.toLowerCase());
      assert(++count <= 2000, '超过 2,000 项');
      const file = join(src, path);
      const info = lstatSync(file);
      if (info.isDirectory()) {
        walk(path + '/');
        continue;
      }
      assert(info.isFile() && (bytes += info.size) <= 50 * 1024 * 1024, '非普通文件或超过 50 MiB: ' + path);
      const data = readFileSync(file);
      assert.equal(data.length, info.size);
      files.set(path, data);
    }
  };
  walk('');
  const manifest = JSON.parse(files.get('work-plugin.json'));
  const native = JSON.parse(files.get('native.json'));
  assert.equal(manifest.manifestVersion, 0);
  assert.equal(manifest.pluginApi, 0);
  assert.equal(manifest.engines.work, '>=0.1.0');
  assert.equal(manifest.execution, 'trusted-native');
  assert(!manifest.main && !manifest.service && manifest.capabilities.includes('native:view'));
  assert(manifest.capabilities.every((c) => ['native:view', 'workspace:read', 'notifications:show'].includes(c)));
  assert.deepEqual(Object.keys(manifest.contributes), ['panels']);
  assert.equal(manifest.contributes.panels.length, 1);
  assert.equal(manifest.leftSidebar.length, 1);
  const [pane] = manifest.contributes.panels;
  const [page] = manifest.leftSidebar;
  assert(pane.id && pane.id === page.panel && pane.defaultEnabled === false);
  assert(pane.frame === 'native' && (page.frame ?? pane.frame) === 'native');
  if (pane.icon === 'icon.png') {
    const icon = files.get(pane.icon);
    assert(icon && icon.length >= 33 && icon.length <= 128 * 1024, '需要不超过 128 KiB 的 icon.png');
    assert.equal(icon.subarray(0, 16).toString('hex'), '89504e470d0a1a0a0000000d49484452', 'icon.png 必须为 PNG');
    const width = icon.readUInt32BE(16);
    assert(width === icon.readUInt32BE(20) && width >= 16 && width <= 512, 'icon.png 须为 16 至 512 像素的正方形');
  }
  assert(pane.entry === 'native.json' && (page.entry ?? pane.entry) === 'native.json');
  const exe = native.executable;
  assert.deepEqual(native, { protocolVersion: 0, platform: 'darwin', arch: 'arm64', executable: exe, resources: 'resources' });
  assert.match(exe, /^runtime\/darwin-arm64\/[^/]+$/);
  assert.deepEqual([...files.keys()].filter((f) => f.startsWith('runtime/')), [exe]);
  assert([...files.keys()].some((f) => f.startsWith('resources/')));
  const stage = mkdtempSync(join(root, '.native-build-'));
  try {
    for (const [path, data] of files) {
      const dest = join(stage, path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, data, { flag: 'wx', mode: path === exe ? 0o755 : 0o644 });
    }
    const binary = join(stage, exe);
    assert.equal(execFileSync('lipo', ['-archs', binary], { encoding: 'utf8' }).trim(), 'arm64');
    execFileSync('codesign', ['--verify', '--strict', binary]);
    const old = lstatSync(target, { throwIfNoEntry: false });
    if (old) {
      assert(old.isDirectory());
      rmSync(target, { recursive: true });
    }
    renameSync(stage, target);
  } finally {
    rmSync(stage, { force: true, recursive: true });
  }
  const largest = [...files].map(([name, data]) => [name, data.length]).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (bytes > 20_000_000) console.warn('原生插件超过 20 MB：', bytes, largest);
  return { target, bytes, files: files.size, entries: count, largest };
}
