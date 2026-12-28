// Run the host's actual loader with an overlay in a temporary directory.
// Neither the host source nor its application data is changed.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const root = join(import.meta.dirname, '..');
const host = await realpath(process.env.WORK_SOURCE || join(root, '../../应用/chat'));
const temp = await mkdtemp(join(tmpdir(), 'build-center-work-'));
try {
  const overlay = join(temp, 'overlay.json');
  await writeFile(
    overlay,
    JSON.stringify({
      Replace: { [join(host, 'internal/plugins/local_build_center_test.go')]: join(root, 'tests/host.test.go.txt') },
    }),
  );
  execFileSync(
    'go',
    [
      'test',
      '-mod=readonly',
      '-overlay',
      overlay,
      '-count=1',
      '-run',
      '^TestLocalBuildCenterPackage$',
      '-v',
      './internal/plugins',
    ],
    {
      cwd: host,
      stdio: 'inherit',
      env: {
        ...process.env,
        GOPROXY: 'off',
        BUILD_CENTER_FOLDER: join(root, 'dist/build-center'),
        BUILD_CENTER_DEVELOPMENT: join(root, 'src'),
      },
    },
  );
  execFileSync(process.execPath, ['--test', 'tests/work-bridge.mts'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, WORK_SOURCE: host },
  });
} finally {
  await rm(temp, { recursive: true, force: true });
}
