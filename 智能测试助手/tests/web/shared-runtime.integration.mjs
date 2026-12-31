import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withService, serviceRoot } from '../../runner/build.mjs';
import { prepare, makeScope } from './service.mjs';

test('最低版本、本机优先、跨项目组件与安装任务共用', () => {
  withService(({ file }) => {
    const overlay = JSON.parse(readFileSync(file, 'utf8'));
    const helper = join(file, '..', 'work_test_paths.go');
    writeFileSync(helper, 'package main\nfunc projectRoot() string {return ' + JSON.stringify(serviceRoot) + '}\n');
    overlay.Replace[join(serviceRoot, 'backend/work_test_paths.go')] = helper;
    overlay.Replace[join(serviceRoot, 'backend/work_shared_runtime_test.go')] = join(
      import.meta.dirname,
      '../../runner/shared_runtime_test.go',
    );
    writeFileSync(file, JSON.stringify(overlay));
    execFileSync(
      'go',
      ['test', '-race', '-overlay', file, '-tags', 'workrunner', './backend', '-run', '^TestShared', '-count=1', '-v'],
      { cwd: serviceRoot, stdio: 'inherit' },
    );
  });
});
test('桌面系统 PATH 下复用本机和 Workbench 依赖，无随包组件', { timeout: 90000 }, async (t) => {
  if (process.platform !== 'darwin') return t.skip('macOS Finder environment');
  const env = await prepare(t);
  const modules = Object.fromEntries(['playwright', 'base', 'midscene'].map((id) => [id, realpathSync(join(env.root, 'tools', ...(id === 'playwright' ? [] : [id]), 'node_modules'))]));
  rmSync(join(env.root, 'tools'), { recursive: true });
  const prefix = join(env.home, '.nvm/versions/node/v26.0.0');
  mkdirSync(join(prefix, 'bin'), { recursive: true });
  symlinkSync(process.execPath, join(prefix, 'bin/node'));
  mkdirSync(join(prefix, 'lib'), { recursive: true });
  symlinkSync(modules.playwright, join(prefix, 'lib/node_modules'));
  const config = join(env.home, 'Library/Application Support/Midscene Workbench');
  for (const component of ['base', 'midscene']) {
    const dir = join(config, 'runtime', component, '99.0.0');
    const install = join(dir, 'install-local');
    mkdirSync(install, { recursive: true });
    symlinkSync(modules[component], join(install, 'node_modules'));
    writeFileSync(join(dir, 'active'), 'install-local');
  }
  const { call } = await env.start({ PATH: '/usr/bin:/bin' });
  const runtime = await call('testing.runtime.status');
  assert.equal(runtime.tools, true);
  assert.equal(runtime.components.length, 4);
  assert.ok(runtime.components.every((c) => c.status === 'ready' && c.source === 'local'));
  assert.ok(!runtime.components.find((c) => c.id === 'node').path.startsWith(env.root));
  assert.ok(!runtime.components.find((c) => c.id === 'playwright').path.startsWith(env.root));
  for (const id of ['base', 'midscene'])
    assert.ok(runtime.components.find((c) => c.id === id).path.startsWith(config));
  assert.equal((await call('testing.runtime.ensure', { component: 'tools' })).id, undefined);
});
test('网页测试与 AI 测试助手复用组件，重复准备不触发安装', { timeout: 90000 }, async (t) => {
  const env = await prepare(t);
  const { call } = await env.start();
  const web = await call('testing.runtime.status');
  const trial = await call('testing.runtime.status', {}, { Kind: 'trial', Scope: makeScope() });
  assert.equal(web.tools, true);
  assert.equal(web.shared, true);
  assert.deepEqual(web.components, trial.components);
  const repeated = await call('testing.runtime.ensure', { component: 'tools' }, { Approved: true });
  assert.equal(repeated.tools, true);
  assert.equal(repeated.id, undefined);
  assert.deepEqual(repeated.components, web.components);
});
