// Use Go's non-mutating overlay while the Test workspace and the Work API are
// being integrated. If a service already has a fix, prefer its implementation.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { sharedRuntime } from './shared-runtime.mjs';

const origin = resolve(process.env.WORK_TEST_ROOT || join(import.meta.dirname, '../../../应用/test'));
export const testRoot = existsSync(origin) ? realpathSync(origin) : origin;
const backend = join(testRoot, 'backend');
const read = (p) => readFileSync(join(backend, p), 'utf8');
export function withService(fn) {
  if (!existsSync(join(backend, 'work_service.go'))) throw Error('请用 WORK_TEST_ROOT 指向含 workrunner 服务的 Test 源码');
  const temp = mkdtempSync(join(tmpdir(), 'test-web-build-'));
  try {
    const Replace = {};
    const overlay = (name, content) => {
      const target = join(temp, name);
      writeFileSync(target, content);
      Replace[join(backend, name)] = target;
    };
    const source = readdirSync(backend)
      .filter((p) => p.endsWith('.go') && !p.endsWith('_test.go') && p !== 'main.go')
      .map(read)
      .join('\n');
    if (!/func\s*\(\w+\s+\*workSession\)\s*importAssets\s*\(/.test(source)) {
      Replace[join(backend, 'work_web_assets.go')] = join(import.meta.dirname, 'work_assets.go');
    }
    if (!/func\s+packagedRuntime\s*\(/.test(source) && source.includes('packagedRuntime(exe)')) {
      const helper = read('main.go').match(/func packagedRuntime\(exe string\) string \{[\s\S]*?\n\}/)?.[0];
      if (!helper) throw Error('Test 的运行目录接口已变更，请核对');
      overlay(
        'work_web_paths.go',
        '//go:build workrunner\n\npackage main\nimport ("path/filepath"; "runtime")\n' + helper + '\n',
      );
    }
    const runs = read('work_runs.go'),
      patched = runs.replace(/w\.MediaURL\(r\.ID,\s*i\)/g, 'w.MediaURL(r.ID,"video",i)');
    const actions = read('work_actions.go');
    let methods = patched;
    let commands = actions;
    // Test's general revision includes completed runs. Use the workspace write
    // generation for web editor conflicts and bind the preview to its snapshot.
    const legacyVersion = 'func (v *workSession)version() string {return digest([]any{v.w.boardEpoch,v.w.revision.Load()})[:24]}';
    if (runs.includes(legacyVersion)) {
      const version = readFileSync(join(import.meta.dirname, 'revision.go'), 'utf8').split('package main')[1];
      if (!version || !Replace[join(backend, 'work_web_assets.go')]) throw Error('请核对 Test 网页资产的版本锁');
      methods = methods
        .replace(legacyVersion, version)
        .replace(
          'state:=w.Library();opts,err:=w.requestOptions(in)',
          'state,revision:=v.libraryVersion();opts,err:=w.requestOptions(in)',
        )
        .replace('workPreview{p.Frame,v.version(),', 'workPreview{p.Frame,revision,');
      commands = commands.replace(
        's:=w.Library();return workMap{"revision":v.version(),',
        's,revision:=v.libraryVersion();return workMap{"revision":revision,',
      );
      if (commands === actions || !methods.includes('workPreview{p.Frame,revision,')) throw Error('请核对 Test 的资产快照接口');
    }
    if (methods !== runs) overlay('work_runs.go', methods);
    const writes = commands
      .replace('w.saveDataset(a.Dataset,nil)', 'v.editShared(p,a,true)')
      .replace('w.saveShared(a.Shared,nil)', 'v.editShared(p,a,false)')
      .replace('"monthlyTokens":s.MonthlyTokens,', '"monthlyTokens":s.MonthlyTokens,"replanningLimit":s.ReplanningLimit,');
    if (writes !== actions) {
      overlay('work_actions.go', writes);
      if (writes.includes('v.editShared(')) Replace[join(backend, 'work_web_review.go')] = join(import.meta.dirname, 'review.go');
    }
    const installer = read('runtime_install.go');
    const fixed = installer.replace('if p.npm == \"\" {', 'if p.npm == \"\" && w.work == nil {');
    if (fixed !== installer) overlay('runtime_install.go', fixed);
    sharedRuntime((name) => name === 'work_actions.go' ? writes : read(name), overlay);
    const service = read('work_service.go');
    const local = service
      .replace(/mygo\.Secrets\.Service\("com\.ttjl\.work\.testing\."\s*\+\s*id\)/, 'newWorkLocalKeys(home,id)')
      .replace(/^\s*"github\.com\/egoist\/mygo"\s*$/m, '');
    if (local === service || local.includes('mygo.Secrets')) throw Error('请核对测试服务的本地凭据接口');
    overlay('work_service.go', local);
    overlay('work_local_credentials.go', readFileSync(join(import.meta.dirname, 'local_credentials.go'), 'utf8'));
    const file = join(temp, 'overlay.json');
    writeFileSync(file, JSON.stringify({ Replace }));
    const changes = Object.keys(Replace).map((p) => p.slice(backend.length + 1));
    if (changes.length) console.log('临时编译补充文件', changes.join('、'));
    return fn({ file, temp, changes });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
export function buildRunner(path) {
  mkdirSync(dirname(path), { recursive: true });
  return withService(({ file, changes }) => {
    execFileSync(
      'go',
      ['build', '-trimpath', '-buildvcs=false', '-overlay', file, '-tags', 'workrunner', '-o', path, './backend'],
      { cwd: testRoot, stdio: 'inherit' },
    );
    return changes;
  });
}
if (import.meta.main) buildRunner(resolve(import.meta.dirname, '../.artifacts/checks/workrunner'));
