import { execFileSync } from 'node:child_process';
import { buildNative } from '../../work-plugin/native/build.mjs';
import { installNotices } from './licenses.mjs';
import { mkdirSync, globSync, cpSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const sdk = resolve(root, '../work-plugin/native');
const prefix = join(root, '.cache/prefix');
const test = process.argv.includes('--workspace-test');
const probe = test || process.argv.includes('--probe');
if (process.arch !== 'arm64' || process.platform !== 'darwin') throw Error('仅支持 macOS arm64 原生构建');
const target = join(root, probe ? '.cache/probe' : 'src');
const bin = test ? join(root, '.cache/workspace-tests') : join(target, 'runtime/darwin-arm64/WorkTerminal');
const env = { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer' };
const run = (file, args) => execFileSync(file, args, { cwd: root, env, stdio: 'inherit' });
run(process.execPath, ['scripts/prepare.mjs', '--if-needed']);
if (!test) for (const dir of ['runtime', 'resources', 'licenses']) rmSync(join(target, dir), { recursive: true, force: true });
if (!test) mkdirSync(join(target, 'runtime/darwin-arm64'), { recursive: true });
const flags = ['-target', 'arm64-apple-macosx13.0', '-I', join(sdk, 'include')];
const object = join(root, test ? '.cache/workspace-transport.o' : probe ? '.cache/probe-transport.o' : '.cache/transport.o');
run('xcrun', ['clang', ...flags, '-O2', '-c', join(sdk, 'transport.c'), '-o', object]);
run('xcrun', ['swiftc', ...flags, '-swift-version', '5', '-O', '-Xcc', '-Wno-incomplete-umbrella', ...(probe ? ['-DWORK_NATIVE_PROBE'] : []),
  '-import-objc-header', 'native/macos/IPC/Bridge.h', '-I', join(prefix, 'include'),
  join(sdk, 'Wire.swift'), ...globSync('native/macos/*/*.swift', { cwd: root }).sort().filter(file => !test || file !== 'native/macos/Runtime/main.swift'),
  ...(test ? ['native/macos/Workspace/Tests/main.swift'] : []),
  object, join(prefix, 'lib/libghostty.a'), '-lc++', '-lbsm', '-Xlinker', '-dead_strip',
  ...['Metal', 'QuartzCore', 'Carbon', 'CoreText', 'CoreGraphics', 'AppKit', 'IOSurface', 'CoreVideo', 'CoreFoundation'].flatMap(f => ['-framework', f]),
  '-o', bin]);
if (test) {
  run(bin, []);
  process.exit(0);
}
for (const name of ['ghostty', 'terminfo']) cpSync(join(prefix, 'share', name), join(target, 'resources', name), { recursive: true });
run('codesign', ['--force', '--sign', probe ? '-' : process.env.WORK_TERMINAL_SIGN_IDENTITY || '-', '--identifier', probe ? 'com.ttjl.work.plugins.terminal.probe' : 'com.ttjl.work.plugins.terminal', bin]);
run('codesign', ['--verify', '--strict', bin]);
if (probe) console.log(bin);
else {
  installNotices(root, join(target, 'licenses'));
  console.log(buildNative(root, { hiddenFiles: ['resources/ghostty/shell-integration/zsh/.zshenv'] }));
  run(process.execPath, ['scripts/check.mjs']);
}
