import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { serviceRoot, withService } from '../../runner/build.mjs';

test('共享测试服务在本地保存凭据，重启保留并隔离各测试入口', () => {
  withService(({ file }) => {
    const spec = JSON.parse(readFileSync(file, 'utf8'));
    spec.Replace[join(serviceRoot, 'backend/work_local_credentials_test.go')] =
      join(import.meta.dirname, '../../runner/local_credentials_test.go');
    const helper = join(file, '..', 'work_test_paths.go');
    writeFileSync(helper, 'package main\nfunc projectRoot() string {return ' + JSON.stringify(serviceRoot) + '}\n');
    spec.Replace[join(serviceRoot, 'backend/work_test_paths.go')] = helper;
    writeFileSync(file, JSON.stringify(spec));
    execFileSync('go', ['test', '-overlay', file, '-tags', 'workrunner', '-run', '^TestWorkLocalCredentials', '-count=1', './backend'], {
      cwd: serviceRoot, stdio: 'inherit',
    });
  });
});
