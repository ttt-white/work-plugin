import { realpathSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
const root = resolve(import.meta.dirname, '../..');
const host = realpathSync(resolve(process.env.WORK_ROOT || join(root, '../../应用/chat')));
const dir = mkdtempSync(join(tmpdir(), 'trial-window-'));
const shots = join(root, 'dist/checks');
mkdirSync(shots, { recursive: true });
try {
  const file = join(dir, 'overlay.json');
  writeFileSync(
    file,
    JSON.stringify({
      Replace: {
        [join(host, 'internal/backend/trial_window_test.go')]: join(import.meta.dirname, 'trial_window_test.go'),
      },
    }),
  );
  for (const engine of process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'webkit']) {
    execFileSync(
      'go',
      ['test', '-overlay=' + file, './internal/backend', '-run', '^TestTrialWorkWindow$', '-count=1', '-v'],
      {
        cwd: host,
        stdio: 'inherit',
        env: {
          ...process.env,
          TRIAL_PACKAGE: join(root, 'dist/test-trial'),
          TRIAL_ENGINE: engine,
          TRIAL_NODE: process.execPath,
          TRIAL_WINDOW: join(import.meta.dirname, 'trial-window.mjs'),
          TRIAL_SHOTS: shots,
          TRIAL_ARCHIVE:
            process.env.TRIAL_ARCHIVE ||
            join(host, 'resources/darwin-arm64/work-testing/work-testing-darwin-arm64-fd67b7cbc2fd.zip'),
          TRIAL_CACHE: process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), 'Library/Caches/ms-playwright'),
        },
      },
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
