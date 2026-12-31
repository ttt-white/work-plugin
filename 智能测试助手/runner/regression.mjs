// Validate only this plugin's local executor, without a Test or Work source overlay.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { withService, serviceRoot } from './build.mjs';
import { goTest } from '../host/go-test.mjs';
withService(({ file }) => {
  const overlay = JSON.parse(readFileSync(file, 'utf8'));
  for (const name of ['local_credentials_test.go'])
    overlay.Replace[join(serviceRoot, 'backend/work_' + name)] = join(import.meta.dirname, name);
  writeFileSync(file, JSON.stringify(overlay));
  goTest(['-race', '-overlay', file, '-tags', 'workrunner', './backend', '-count=1', '-v'],
    { cwd: serviceRoot, env: process.env },
    ['TestScreenshotPolicyReduction', 'TestScreenshotPolicyNoReportStillKeepsSteps', 'TestWorkLocalCredentialsPersistAndStayIsolated']);
});
execFileSync(process.execPath, ['--test', 'runner/video.test.mjs', 'tests/web/shared-runtime.integration.mjs'], { stdio: 'inherit' });
