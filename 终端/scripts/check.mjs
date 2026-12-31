import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { checkPackage } from '../../scripts/build.mjs';

const root = resolve(import.meta.dirname, '../dist');
const pkg = checkPackage('终端');
const manifest = JSON.parse(readFileSync(join(root, 'work-plugin.json')));
const panel = manifest.contributes.panels[0];
assert.equal(pkg.id, 'terminal');
assert.equal(manifest.name, '终端');
assert.equal(panel.title, manifest.name);
assert.equal(manifest.leftSidebar[0].title, manifest.name);
assert.equal(manifest.leftSidebar[0].panel, panel.id);
assert.equal(panel.icon, 'icon.png');
const icon = readFileSync(join(root, panel.icon));
assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
assert.equal(icon.readUInt32BE(16), 256);
assert.equal(icon.readUInt32BE(20), 256);
const native = JSON.parse(readFileSync(join(root, 'native.json')));
const bin = join(root, native.executable);
assert.equal(native.executable, 'runtime/darwin-arm64/WorkTerminal');
assert.equal(native.protocolVersion, 0);
assert.equal(native.platform, 'darwin');
assert.equal(native.arch, 'arm64');
assert.equal(native.resources, 'resources');
assert.equal(execFileSync('lipo', ['-archs', bin], { encoding: 'utf8' }).trim(), 'arm64');
execFileSync('codesign', ['--verify', '--strict', '-R', '=identifier "com.ttjl.work.plugins.terminal"', bin]);
assert(!readFileSync(bin).includes('.work-frame-proof'), '不可交付探针程序');
const dependencies = execFileSync('otool', ['-L', bin], { encoding: 'utf8' }).trim().split('\n').slice(1);
for (const dep of dependencies) assert.match(dep.trim(), /^(\/System\/Library\/|\/usr\/lib\/|@rpath\/libswift)/);
const files = readdirSync(root, { recursive: true });
assert(files.length <= 2000);
let bytes = 0;
for (const file of files) {
  const stat = statSync(join(root, file));
  if (stat.isDirectory()) continue;
  assert(['work-plugin.json', 'native.json', 'icon.png', native.executable, 'licenses/Ghostty.txt', 'licenses/ThirdParty.txt'].includes(file) ||
    /^resources\/(ghostty\/(themes|shell-integration)|terminfo)\//.test(file), '未批准的安装文件：' + file);
  bytes += stat.size;
}
assert(bytes <= 50 * 1024 * 1024);
for (const file of ['licenses/Ghostty.txt', 'licenses/ThirdParty.txt', 'resources/ghostty/shell-integration/zsh/.zshenv',
  'resources/terminfo/78/xterm-ghostty', 'resources/ghostty/themes', 'icon.png']) assert(files.includes(file), file);
console.log({ ...pkg, bytes, entries: files.length });
