import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withService, serviceRoot } from './build.mjs';

test('录屏 PNG 分页、取消、隔离与真实 FFmpeg 解码', { timeout: 120000 }, () => {
  withService(({ file, temp }) => {
    const overlay = JSON.parse(readFileSync(file, 'utf8'));
    const helper = join(temp, 'work_test_paths.go');
    writeFileSync(helper, 'package main\nfunc projectRoot() string { return ' + JSON.stringify(serviceRoot) + ' }\n');
    overlay.Replace[join(serviceRoot, 'backend/work_test_paths.go')] = helper;
    overlay.Replace[join(serviceRoot, 'backend/work_video_test.go')] = join(import.meta.dirname, 'video_test.go');
    writeFileSync(file, JSON.stringify(overlay));
    execFileSync('go', ['test', '-race', '-overlay', file, '-tags', 'workrunner', './backend', '-run', '^TestWebVideo', '-count=1', '-v'], { cwd: serviceRoot, stdio: 'inherit' });
  });
});
