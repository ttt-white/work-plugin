import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { goTest } from '../../host/go-test.mjs';

const root = resolve(import.meta.dirname, '../..');
const host = realpathSync(process.env.WORK_ROOT || join(root, '../../应用/chat'));
const test = realpathSync(process.env.WORK_TEST_ROOT || join(root, '../../应用/test'));
const release = JSON.parse(readFileSync(join(host, 'internal/backend/assets/data/testing-runtime.json'), 'utf8'));
const archive = realpathSync(process.env.WORK_PLUGIN_WEB_ARCHIVE || join(host, 'resources', release.target, 'work-testing', release.name));
const cache = process.platform === 'darwin'
  ? join(homedir(), 'Library/Caches')
  : process.platform === 'win32'
    ? process.env.LOCALAPPDATA || join(homedir(), 'AppData/Local')
    : process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
const shots = join(root, '.artifacts/checks');
mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(root, '.artifacts', 'window-'));
try {
  // Only the isolated home sees these local dependencies. Use Work's unmodified, pinned runtime.
  const home = join(dir, 'home');
  const config = process.platform === 'darwin' ? 'Library/Application Support' : process.platform === 'win32' ? 'AppData/Roaming' : '.config';
  const modules = join(test, 'node_modules');
  for (const component of ['base', 'midscene', 'playwright']) {
    const version = join(home, config, 'Midscene Workbench/runtime', component, '99.0.0');
    const install = join(version, 'install-local');
    mkdirSync(install, { recursive: true });
    symlinkSync(component === 'playwright' ? dirname(realpathSync(join(modules, 'playwright'))) : modules,
      join(install, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    writeFileSync(join(version, 'active'), 'install-local');
  }
  const file = join(dir, 'overlay.json');
  writeFileSync(file, JSON.stringify({
    Replace: { [join(host, 'internal/backend/plugin_web_window_test.go')]: join(root, 'host/window_test.go') },
  }));
  goTest(
    ['-overlay=' + file, './internal/backend', '-run', '^TestWebWorkWindow$', '-count=1', '-v'],
    {
      cwd: host,
      env: {
        ...process.env,
        TMPDIR: dir, TMP: dir, TEMP: dir,
        WEB_NODE: process.execPath,
        WEB_WINDOW: join(root, 'host/work-window.mjs'),
        WEB_PACKAGE: join(root, 'dist'),
        WEB_EXAMPLES: join(root, 'examples'),
        WEB_SHOTS: shots,
        WEB_TEST_HOME: home,
        WEB_TEST_CACHE: process.env.PLAYWRIGHT_BROWSERS_PATH || join(cache, 'ms-playwright'),
        WEB_ARCHIVE: archive,
      },
    },
    ['TestWebWorkWindow'],
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
