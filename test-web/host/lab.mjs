// Build an isolated, locally signed host. All generation and compilation happen
// in a disposable checkout; no Work installation, profile or project is touched.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { prepareHost, workRoot } from './prepare.mjs';
import { goTest } from './go-test.mjs';
import { buildIcons } from './icons.mjs';
import { runtimeArchive, digestOf } from '../runner/archive.mjs';
import { target, outDir } from '../runner/package.mjs';

const root = resolve(import.meta.dirname, '..'),
  dist = join(root, 'dist');
const name = 'Work Web Lab',
  slug = 'work-web-lab',
  profile = 'local.work.web-lab';
const read = (path) => readFileSync(path, 'utf8');
function copy(src, to) {
  if (process.platform === 'darwin') execFileSync('/bin/cp', ['-cR', src, to]);
  else cpSync(src, to, { recursive: true, verbatimSymlinks: true });
}
function stage(dir) {
  for (const file of [
    'main.go',
    'go.mod',
    'go.sum',
    'mygo.config.ts',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'vite.config.ts',
    'vite.mobile.config.ts',
    'tsconfig.json',
    'tsconfig.app.json',
    'tsconfig.node.json',
    'index.html',
    'CHANGELOG.md',
  ])
    copyFileSync(join(workRoot, file), join(dir, file));
  for (const folder of ['src', 'public', 'cmd', 'scripts', 'packages', 'internal', 'resources'])
    copy(join(workRoot, folder), join(dir, folder));
  const support = 'tests/browser/support';
  mkdirSync(join(dir, support), { recursive: true });
  for (const file of ['desktop.mjs']) copyFileSync(join(workRoot, support, file), join(dir, support, file));
  // Use the plugin mark for the disposable app only. No change to Work.app.
  copyFileSync(join(dist, 'icons/test-web-1024.png'), join(dir, 'resources/icon.png'));
  const brand = join(dir, 'src/chat/plugins/brand-icon.tsx');
  const file = join(dir, 'src/chat/icons/test-web.svg');
  const mark = read(join(root, 'src/test-web.svg'));
  let index = read(brand);
  if (!index.includes("'test-web':")) {
    assert.ok(
      !index.includes('testWeb') && index.includes("  tapd: brandIcon('tapd', tapd),"),
      '请先在 Work 品牌图标表注册 test-web',
    );
    index =
      "import testWeb from '../icons/test-web.svg';\n" +
      index.replace(
        "  tapd: brandIcon('tapd', tapd),",
        "  tapd: brandIcon('tapd', tapd),\n  'test-web': brandIcon('test-web', testWeb),",
      );
    writeFileSync(brand, index);
  }
  if (existsSync(file)) assert.equal(read(file), mark, 'Work 的 test-web 图标版本不一致');
  else writeFileSync(file, mark);
  const config = join(dir, 'mygo.config.ts'),
    info = join(dir, 'internal/appinfo/profile.go');
  const app = read(config)
    .replace(/^import updates from .*$/m, '')
    .replace(/^\s*updates,\s*$/m, '')
    .replaceAll("'Work'", JSON.stringify(name))
    .replaceAll("'work'", JSON.stringify(slug))
    .replaceAll("'com.ttjl.work'", JSON.stringify(profile));
  const go = read(info)
    .replaceAll('"Work"', JSON.stringify(name))
    .replaceAll('"work"', JSON.stringify(slug))
    .replaceAll(/"com\.ttjl\.(work|chat)"/g, JSON.stringify(profile));
  assert.ok(app.includes('identifier: ' + JSON.stringify(profile)));
  assert.equal(go.split(profile).length, 3);
  assert.doesNotMatch(app.replace(/^\s*\/\/.*$/gm, '') + go, /\bupdates\b|com\.ttjl\.(work|chat)/);
  writeFileSync(config, app);
  writeFileSync(info, go);
  const patches = ['work-web.patch'];
  if (process.argv.includes('--desktop-slot')) patches.push('work-desktop-slot.patch');
  for (const file of patches) {
    const path = join(dist, 'integration', file);
    if (read(path).trim()) execFileSync('git', ['apply', '--whitespace=nowarn', path], { cwd: dir, stdio: 'inherit' });
  }
}
function publish(src, dest, check) {
  mkdirSync(dirname(dest), { recursive: true });
  const stage = mkdtempSync(join(dirname(dest), '.build-')),
    old = join(stage, 'previous'),
    next = join(stage, 'next');
  try {
    copy(src, next);
    check(next);
    if (existsSync(dest)) renameSync(dest, old);
    try {
      renameSync(next, dest);
    } catch (error) {
      if (existsSync(old)) renameSync(old, dest);
      throw error;
    }
  } finally {
    if (existsSync(dest) || !existsSync(old)) rmSync(stage, { recursive: true, force: true });
  }
}
export async function buildLab(testOnly = false) {
  assert.equal(target, 'darwin-arm64', '本机 Work 测试版支持 macOS Apple 芯片');
  await buildIcons();
  prepareHost({ check: false });
  const archive = runtimeArchive();
  const dir = mkdtempSync(join(tmpdir(), 'work-web-lab-'));
  try {
    stage(dir);
    const resources = join(dir, 'resources', target, 'work-testing');
    mkdirSync(resources, { recursive: true });
    copyFileSync(archive.file, join(resources, archive.name));
    const env = {
      ...process.env,
      WORK_NATIVE_BUILD: '1',
      WORK_MACOS_SIGN: '0',
      WORK_EMBED_FRONTEND: '',
      WEB_PACKAGE: join(dist, 'integration/test-web'),
      WEB_EXAMPLES: join(root, 'examples'),
      WEB_BINS: dirname(outDir),
      WEB_TEST_CACHE: process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), 'Library/Caches/ms-playwright'),
      WEB_SHOTS: join(dist, 'checks'),
      WEB_WINDOW: '1',
    };
    for (const k of Object.keys(env)) if (k.startsWith('MYGO_UPDATER_') || k.startsWith('WORK_MACOS_KEYCHAIN')) delete env[k];
    const run = (tool, args) => execFileSync(tool, args, { cwd: dir, stdio: 'inherit', env });
    run('pnpm', ['install', '--offline', '--frozen-lockfile', '--ignore-scripts']);
    run('pnpm', ['generate']);
    run('pnpm', ['typecheck']);
    run('pnpm', ['exec', 'vite', 'build', '--logLevel', 'error']);
    copyFileSync(join(import.meta.dirname, 'window_test.go'), join(dir, 'internal/backend/plugin_web_window_test.go'));
    copyFileSync(join(import.meta.dirname, 'work-window.mjs'), join(dir, 'tests/browser/support/web-window.mjs'));
    goTest(['-count=1', '-run', '^TestWebWorkWindow$', '-v', './internal/backend'], { cwd: dir, env }, ['TestWebWorkWindow']);
    if (testOnly) return;
    run('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', 'resources/darwin-arm64/bin/work', './cmd/work']);
    run('go', ['run', './scripts/pack-frontend']);
    run('node_modules/.bin/mygo', ['build', '-skip-build-command', '-sign', '-', '-skip-notarize', '-skip-dmg', '-o', 'lab']);
    const verify = (app) => {
      run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
      const id = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(app, 'Contents/Info.plist')], {
        encoding: 'utf8',
      }).trim();
      assert.equal(id, profile);
      assert.equal(digestOf(join(app, 'Contents/Resources/icon.png')), digestOf(join(dist, 'icons/test-web-1024.png')));
      assert.equal(digestOf(join(app, 'Contents/Resources/work-testing', archive.name)), archive.sha256);
    };
    const built = join(dir, 'lab', target, name + '.app'),
      destination = join(dist, 'lab', name + '.app');
    verify(built);
    publish(built, destination, verify);
    console.log('已验证 Work 网页测试独立开发版', destination);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (import.meta.main) await buildLab(process.argv.includes('--test-only'));
