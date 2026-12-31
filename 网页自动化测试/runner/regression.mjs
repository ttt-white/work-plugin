import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { testRoot, withService } from './build.mjs';
import { goTest } from '../host/go-test.mjs';
import { outDir, verify } from './package.mjs';
const env = { ...process.env, WORKBENCH_INTEGRATION: '1', WORKBENCH_EGO_INTEGRATION: '0' };
const current = join(outDir, 'current.json');
if (existsSync(current)) {
  const { active } = JSON.parse(readFileSync(current, 'utf8'));
  const base = join(outDir, active);
  verify(base, active);
  env.WEB_RUNNER_ROOT = join(base, 'runner');
}
const settings = { cwd: testRoot, stdio: 'inherit', env };
execFileSync(process.execPath, ['--test', 'e2e/regression.test.ts', 'e2e/concurrency.test.ts'], settings);
withService(({ file, temp }) => {
  const spec = JSON.parse(readFileSync(file, 'utf8'));
  // The original Test regression tests need its GUI projectRoot helper. Expose
  // just the transport helpers to this test build and keep main.go untouched.
  for (const name of ['work_transport.go', 'work_web_review.go']) {
    const target = join(testRoot, 'backend', name),
      src = spec.Replace[target] || target;
    if (!existsSync(src)) continue;
    const source = readFileSync(src, 'utf8');
    if (!source.startsWith('//go:build workrunner')) continue;
    spec.Replace[target] = join(temp, 'test_' + name);
    writeFileSync(spec.Replace[target], source.slice(source.indexOf('\n') + 1));
  }
  const test = join(import.meta.dirname, 'web_service_test.go');
  if (existsSync(test)) spec.Replace[join(testRoot, 'backend/work_web_service_test.go')] = test;
  writeFileSync(file, JSON.stringify(spec));
  goTest(
    [
      '-overlay',
      file,
      '-count=1',
      '-run',
      '^Test(MatrixIdentityAndRetry|PageRulesValidation|CheckpointRecovery|TimedSlotsAndConditions|TimedDuplicateWindowsAndStalePreview|TimedLocalDispatch|EgoSpaceLifecycle|LoginPersistence|LoginPipeCancellation|LoginScriptIntegration|SharedDataAndVersions|YAMLValidation|QualityMetrics|QualityLatestDurationAndEnvironment|QualitySkippedLatestKeepsMeasuredDuration|SchedulerTurns|InstallCancelRetryAndRollback|ReplayMedia|NoNodeAPIAndHistory|APISlotsStopAndCancellation|APICrossBatchLimit|RecoverInterrupted|WebRunner.*)$',
      '-v',
      './backend',
    ],
    settings,
    [
      'TestMatrixIdentityAndRetry',
      'TestPageRulesValidation',
      'TestCheckpointRecovery',
      'TestWebRunnerMixedReplay',
      'TestWebRunnerFourKinds',
      'TestWebRunnerAccountReview',
      'TestWebRunnerAssetRevision',
    ],
  );
});
