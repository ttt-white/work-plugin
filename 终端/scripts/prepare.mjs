import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, verify } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('终端仅构建 macOS arm64 原生运行时');
const root = resolve(import.meta.dirname, '..');
const cache = join(root, '.cache');
const upstream = join(root, 'upstream');
const lock = JSON.parse(readFileSync(join(upstream, 'ghostty.lock'), 'utf8'));
const source = join(cache, 'ghostty-' + lock.version);
const toolchain = join(cache, 'zig-aarch64-macos-' + lock.zig.version);
const prefix = join(cache, 'prefix');
const packages = join(cache, 'zig-global', 'p');
const env = {
  ...process.env,
  DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer',
  ZIG_GLOBAL_CACHE_DIR: join(cache, 'zig-global'),
  PATH: toolchain + ':' + process.env.PATH,
};
const run = (file, args, cwd = cache) => execFileSync(file, args, { cwd, env, stdio: 'inherit' });
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
mkdirSync(packages, { recursive: true });

// The Swift bridge and the patched renderer are one ABI. A stale archive can
// link cleanly even when it calls a selector the new bridge no longer has.
const offlineMetal = spawnSync('xcrun', ['-sdk', 'macosx', 'metal', '--version'], { env }).status === 0;
const stamp = join(prefix, 'core-build.sha256');
const inputs = [import.meta.filename, join(upstream, 'ghostty.lock'), join(upstream, basename(lock.source.url) + '.minisig'),
  ...['metal-present.patch', 'runtime-metal.patch'].map((file) => join(upstream, 'patches', file))];
const fingerprint = createHash('sha256').update(JSON.stringify([offlineMetal, ...inputs.map(sha256)])).digest('hex');
if (process.argv.includes('--if-needed') && existsSync(stamp) && readFileSync(stamp, 'utf8') === fingerprint &&
    ['lib/libghostty.a', 'include/ghostty.h', 'include/module.modulemap', 'share/ghostty/themes',
      'share/ghostty/shell-integration/zsh/.zshenv', 'share/terminfo/78/xterm-ghostty'].every((file) => existsSync(join(prefix, file))) &&
    existsSync(join(source, 'LICENSE'))) process.exit(0);
rmSync(stamp, { force: true });

// Keep interrupted downloads out of the cache. Check the digest before extracting anything.
function download({ url, sha256: expected }, output = join(cache, basename(url))) {
  if (existsSync(output) && sha256(output) === expected) return output;
  const tmp = output + '.part';
  run('curl', ['-fSL', '--retry', '4', '--retry-all-errors', '--connect-timeout', '15', '--max-time', '900', '-o', tmp, url]);
  assert.equal(sha256(tmp), expected, '下载摘要不匹配：' + url);
  renameSync(tmp, output);
  return output;
}

// Verify the pinned release's detached minisign signature (ED: BLAKE2b-512 + Ed25519).
function verifyRelease(path) {
  const publicKey = Buffer.from(lock.source.minisignKey, 'base64');
  const key = {
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), publicKey.subarray(10)]),
    format: 'der',
    type: 'spki',
  };
  const lines = readFileSync(join(upstream, basename(path) + '.minisig'), 'utf8').trim().split(/\r?\n/);
  const signature = Buffer.from(lines[1], 'base64');
  assert.equal(signature.subarray(0, 2).toString(), 'ED');
  assert.deepEqual(signature.subarray(2, 10), publicKey.subarray(2, 10));
  assert(verify(null, createHash('blake2b512').update(readFileSync(path)).digest(), key, signature.subarray(10)));
  const comment = lines[2].slice('trusted comment: '.length);
  assert(verify(null, Buffer.concat([signature.subarray(10), Buffer.from(comment)]), key, Buffer.from(lines[3], 'base64')));
}

const tarball = download(lock.source);
verifyRelease(tarball);
const zigBundle = download(lock.zig);
if (!existsSync(join(toolchain, 'zig'))) run('tar', ['-xf', zigBundle]);
const zig = join(toolchain, 'zig');
assert.equal(execFileSync(zig, ['version'], { env, encoding: 'utf8' }).trim(), lock.zig.version);

// Restore unmodified upstream sources each time before applying local patches. Retain the compiler cache.
run('tar', ['-xf', tarball]);
assert.equal(readFileSync(join(source, 'VERSION'), 'utf8').trim(), lock.version);
const patch = (name) => run('patch', ['-Np1', '-i', join(upstream, 'patches', name)], source);
patch('metal-present.patch');
if (!offlineMetal) {
  console.log('未安装离线 Metal 编译器，使用 MTLDevice 编译同一份官方着色器。');
  patch('runtime-metal.patch');
}

// Zig 0.17's Git client can fail during capability discovery. Seed its download cache
// with the same commits from Codeberg/GitHub. Zig verifies each unpacked tree against its manifest.
const dependencies = JSON.parse(readFileSync(join(source, 'build.zig.zon.json'), 'utf8'));
for (const [key, dep] of Object.entries(dependencies)) {
  if (!dep.url.startsWith('git+')) continue;
  const archive = lock.gitArchives[dep.name];
  assert(archive.url.includes(dep.url.split('#')[1]), 'Git 依赖提交不匹配：' + dep.name);
  download(archive, join(packages, key + '.tar.gz'));
}

run(zig, [
  'build', '-Doptimize=ReleaseFast', '-Dcpu=baseline', '-Demit-exe=false', '-Demit-macos-app=false',
  '-Demit-xcframework=true', '-Dxcframework-target=native', '-Demit-docs=false', '--prefix', '../prefix',
  '-Dsentry=false', '-Dstrip=true', '-Demit-terminfo=true', '-Demit-themes=true',
], source);
const framework = join(source, 'macos/GhosttyKit.xcframework/macos-arm64');
const library = join(framework, 'libghostty-internal.a');
assert.equal(execFileSync('lipo', ['-archs', library], { env, encoding: 'utf8' }).trim(), 'arm64');
for (const dir of ['include', 'lib']) mkdirSync(join(prefix, dir), { recursive: true });
for (const file of ['ghostty.h', 'module.modulemap']) copyFileSync(join(framework, 'Headers', file), join(prefix, 'include', file));
for (const dir of ['ghostty/shell-integration', 'ghostty/themes', 'terminfo/78/xterm-ghostty']) {
  assert(existsSync(join(prefix, 'share', dir)), '缺少终端内核资源：' + dir);
}
copyFileSync(library, join(prefix, 'lib/libghostty.a'));
writeFileSync(stamp, fingerprint);
console.log('已准备终端内核 ' + lock.version + ' arm64：' + prefix);
