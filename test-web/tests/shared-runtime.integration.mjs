import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withService, testRoot } from '../runner/build.mjs';
import { prepare, makeScope } from './service.mjs';

test('最低版本、本机优先、跨项目组件与安装任务共用', () => {
  withService(({ file }) => {
    const overlay = JSON.parse(readFileSync(file, 'utf8'));
    const helper = join(file, '..', 'work_test_paths.go');
    writeFileSync(helper, 'package main\nfunc projectRoot() string {return ' + JSON.stringify(testRoot) + '}\n');
    overlay.Replace[join(testRoot, 'backend/work_test_paths.go')] = helper;
    overlay.Replace[join(testRoot, 'backend/work_shared_runtime_test.go')] = join(
      import.meta.dirname,
      '../runner/shared_runtime_test.go',
    );
    writeFileSync(file, JSON.stringify(overlay));
    execFileSync(
      'go',
      ['test', '-race', '-overlay', file, '-tags', 'workrunner', './backend', '-run', '^TestShared', '-count=1', '-v'],
      { cwd: testRoot, stdio: 'inherit' },
    );
  });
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
