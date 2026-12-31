import { readFileSync, realpathSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
if (process.argv[2] === '--work-models') {
  process.env.TRIAL_WORK_MODELS = '1';
  process.argv.splice(2, 1);
}
const root = resolve(import.meta.dirname, '../..');
const host = realpathSync(resolve(process.env.WORK_ROOT || join(root, '../../应用/chat')));
const shots = join(root, '.artifacts/checks');
mkdirSync(shots, { recursive: true });
const dir = mkdtempSync(join(root, '.artifacts', 'win-'));
const cache = process.platform === 'darwin'
  ? join(homedir(), 'Library', 'Caches')
  : process.platform === 'win32'
    ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    : process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
try {
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  for (const agent of ['pi', 'codex']) {
    const fixture = join(import.meta.dirname, agent + '-fixture.mjs');
    if (process.platform === 'win32') {
      const entry = join(bin, 'node_modules', agent === 'codex' ? '@openai/codex/bin' : '@mariozechner/pi-coding-agent/dist');
      mkdirSync(entry, { recursive: true });
      writeFileSync(join(entry, 'package.json'), JSON.stringify({ type: 'module' }));
      writeFileSync(join(entry, agent === 'pi' ? 'cli.js' : 'codex.js'), readFileSync(fixture));
    } else {
      writeFileSync(join(bin, agent), '#!/usr/bin/env node\n' + readFileSync(fixture, 'utf8'), { mode: 0o700 });
    }
  }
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
          TMPDIR: dir,
          TMP: dir,
          TEMP: dir,
          TRIAL_PACKAGE: join(root, 'dist'),
          TRIAL_ENGINE: engine,
          TRIAL_NODE: process.execPath,
          TRIAL_BIN: bin,
          TRIAL_WINDOW: join(import.meta.dirname, 'trial-window.mjs'),
          TRIAL_SHOTS: shots,
          TRIAL_CACHE: process.env.PLAYWRIGHT_BROWSERS_PATH || join(cache, 'ms-playwright'),
        },
      },
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
