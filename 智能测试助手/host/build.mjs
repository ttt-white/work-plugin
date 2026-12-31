// Local desktop companion. Only the Go compiler sees the overlay. The original
// checkout, any running Work process and the plugin's dist/ are left intact.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { workOverlay } from './overlay.mjs';

const root = dirname(import.meta.dirname);
const host = realpathSync(resolve(process.env.WORK_ROOT || join(root, '../../应用/chat')));
const artifacts = join(root, '.artifacts');
const name = 'Work Trial';
const identifier = 'com.ttjl.work.trial';
const bundle = name + '.app';
const target = join(artifacts, bundle);
const template = join(host, '.mygo/dev/darwin-arm64/Work Dev.app/Contents');
const version = JSON.parse(readFileSync(join(host, 'package.json'), 'utf8')).version;
if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('本地 Work Trial.app 需要 Apple 芯片的 macOS');
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('无法确定 Work 版本');
if (!existsSync(template)) throw Error('需要 Work Dev.app 的原生库和资源，请先准备 Work 的开发环境');
mkdirSync(artifacts, { recursive: true });
if (realpathSync(artifacts) !== artifacts) throw Error('构建目录不能是符号链接');
const stage = mkdtempSync(join(artifacts, 'work-build-'));
const app = join(stage, bundle);
const contents = join(app, 'Contents');
const plist = join(contents, 'Info.plist');
const executable = join(contents, 'MacOS', name);
const readPlist = (path, key) => execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', path], { encoding: 'utf8' }).trim();
const files = [
  'Info.plist', 'PkgInfo', 'Frameworks/libDictation.dylib', 'Frameworks/libNativeview.dylib',
  'Resources/AppIcon.icns', 'Resources/icon.png', 'Resources/bin/work', 'Resources/libSqlitecore.dylib',
  'Resources/licenses/orca.txt', 'Resources/licenses/rscode.txt', 'Resources/licenses/esbuild.txt',
];
try {
  if (existsSync(target) && (!lstatSync(target).isDirectory() ||
      readPlist(join(target, 'Contents/Info.plist'), 'CFBundleIdentifier') !== identifier)) {
    throw Error('目标不是此前生成的 Work Trial.app，已保留原文件');
  }
  for (const relative of files) {
    const source = join(template, relative);
    const dest = join(contents, relative);
    if (!lstatSync(source).isFile()) throw Error('无效的 Work 资源 ' + relative);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(source, dest);
  }
  if (readPlist(plist, 'CFBundleShortVersionString') !== version) throw Error('Work 源码和原生资源版本不一致');
  for (const [key, value] of Object.entries({
    CFBundleExecutable: name, CFBundleName: name, CFBundleDisplayName: name, CFBundleIdentifier: identifier,
  })) execFileSync('plutil', ['-replace', key, '-string', value, plist]);
  const frontend = join(contents, 'Resources/frontend.zip');
  copyFileSync(join(host, 'build/frontend.zip'), frontend);
  const digest = createHash('sha256').update(readFileSync(frontend)).digest('hex');
  const metadata = readFileSync(join(host, 'work_frontend_gen.go'), 'utf8');
  if (!metadata.includes('frontendDigest = "' + digest + '"') || !metadata.includes('transportDigest = ""')) {
    throw Error('Work 前端与已生成的资源摘要不一致，请先准备匹配的前端');
  }
  const overlay = join(stage, 'overlay.json');
  writeFileSync(overlay, JSON.stringify({ Replace: workOverlay(host, stage) }));
  mkdirSync(dirname(executable));
  const pkg = 'github.com/egoist/mygo.package';
  const ldflags = "-s -w -X '" + pkg + 'Name=' + name + "' -X " + pkg + 'Version=' + version + ' -X ' + pkg + 'Identifier=' + identifier;
  execFileSync('go', ['build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-overlay=' + overlay,
    '-ldflags=' + ldflags, '-o', executable, '.'], {
    cwd: host, stdio: 'inherit',
    env: { ...process.env, GOOS: 'darwin', GOARCH: 'arm64', CGO_ENABLED: '0', TMPDIR: stage, GOTMPDIR: stage },
  });
  for (const path of [executable, ...files.filter((f) => f.endsWith('.dylib') || f.endsWith('/work')).map((f) => join(contents, f))]) {
    if (execFileSync('lipo', ['-archs', path], { encoding: 'utf8' }).trim() !== 'arm64') throw Error('架构不匹配 ' + path);
  }
  execFileSync('codesign', ['--force', '--sign', '-', '--timestamp=none', app]);
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
  const previous = join(stage, 'previous.app');
  if (existsSync(target)) renameSync(target, previous);
  try {
    renameSync(app, target);
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, target);
    throw error;
  }
  console.log('已构建本机配套版 ' + target);
  console.log('此版本与 Work 共用本地配置，请退出原应用后再启动。');
} finally {
  rmSync(stage, { recursive: true, force: true });
}
