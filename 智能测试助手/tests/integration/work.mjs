import { realpathSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
const root = resolve(import.meta.dirname, '../..');
const host = realpathSync(resolve(process.env.WORK_ROOT || join(root, '../../应用/chat')));
mkdirSync(join(root, '.artifacts'), { recursive: true });
const dir = mkdtempSync(join(root, '.artifacts', 'work-'));
try {
  const file = join(dir, 'overlay.json');
  writeFileSync(
    file,
    JSON.stringify({
      Replace: {
        [join(host, 'internal/backend/test_trial_package_test.go')]: join(import.meta.dirname, 'work_test.go'),
      },
    }),
  );
  execFileSync(
    'go',
    ['test', '-overlay=' + file, './internal/backend', '-run', '^TestTrialPluginInstall$', '-count=1', '-v'],
    {
      cwd: host,
      stdio: 'inherit',
      env: {
        ...process.env,
        TMPDIR: dir,
        TMP: dir,
        TEMP: dir,
        TRIAL_PACKAGE: join(root, 'dist'),
        TRIAL_FRAME: join(import.meta.dirname, 'frames.mjs'),
        WORK_ROOT: host,
        TRIAL_NODE: process.execPath,
      },
    },
  );
} finally {
  rmSync(dir, { recursive: true });
}
