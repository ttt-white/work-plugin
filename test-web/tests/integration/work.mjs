import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { goTest } from '../../host/go-test.mjs';
const root = resolve(import.meta.dirname, '../..');
const host = realpathSync(process.env.WORK_ROOT || join(root, '../../应用/chat'));
const dir = mkdtempSync(join(tmpdir(), 'web-work-'));
try {
  const file = join(dir, 'overlay.json');
  writeFileSync(
    file,
    JSON.stringify({
      Replace: { [join(host, 'internal/backend/test_web_package_test.go')]: join(import.meta.dirname, 'work_test.go') },
    }),
  );
  goTest(
    ['-overlay=' + file, './internal/backend', '-run', '^TestWebPluginInstall$', '-count=1', '-v'],
    {
      cwd: host,
      env: { ...process.env, WEB_PACKAGE: join(root, 'dist/test-web') },
    },
    ['TestWebPluginInstall'],
  );
} finally {
  rmSync(dir, { recursive: true });
}
