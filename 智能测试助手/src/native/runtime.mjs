import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

export const digest = (value) => createHash('sha256').update(value).digest('hex');
export function installEngine(data) {
  const archive = readFileSync(new URL('./engine.gz', import.meta.url));
  const root = join(data, 'engines');
  const target = join(root, digest(archive));
  const modules = join(target, 'node_modules');
  if (!existsSync(target)) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const stage = mkdtempSync(join(root, 'prepare-'));
    try {
      for (const [name, source] of Object.entries(JSON.parse(gunzipSync(archive)))) {
        if (!/^[a-zA-Z0-9._/-]+$/.test(name) || name.split('/').some((n) => !n || n === '.' || n === '..')) throw Error('运行组件路径无效');
        const file = join(stage, 'node_modules', name);
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        writeFileSync(file, source, { mode: 0o600, flag: 'wx' });
      }
      try { renameSync(stage, target); } catch (error) { if (!existsSync(target)) throw error; }
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }
  return modules;
}
export function engine(modules) {
  const require = createRequire(join(modules, 'midscene.cjs'));
  const { registry } = require('playwright-core/lib/coreBundle').registry;
  const versions = require('./versions.json');
  const path = (name) => registry.findExecutable(name)?.executablePath();
  const present = (name) => {
    try {
      const file = path(name);
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch { return false; }
  };
  function status() {
    const browsers = Object.fromEntries(['chromium', 'chromium-headless-shell', 'chrome', 'msedge'].map((key) => [key, present(key)]));
    browsers.recording = present('ffmpeg');
    return { tools: true, ...versions, nodeVersion: process.versions.node, browsers };
  }
  function executable(browser, video) {
    const { browsers } = status();
    const choices = browser === 'headed' ? ['chromium'] : ['chromium-headless-shell', 'chromium'];
    const found = [...choices, 'chrome', 'msedge'].find((name) => browsers[name]);
    if (!found || (video !== 'off' && !browsers.recording)) throw Error('请先在「运行环境」中准备 Chromium，再重新核对。');
    return path(found);
  }
  return {
    modules, status, executable, require,
    decoder: () => path('ffmpeg'),
    async prepare(component, job, signal) {
      if (!['chromium', 'chromium-headless-shell'].includes(component)) throw Error('请选择 Chromium');
      const cli = join(modules, 'playwright-core', 'cli.js');
      // A normal Chromium install also downloads the matching recorder. When
      // only that file is missing, avoid reinstalling a healthy shared browser.
      const recorderOnly = present(component) && !present('ffmpeg');
      const args = [cli, 'install', recorderOnly ? 'ffmpeg' : 'chromium'];
      if (!recorderOnly && component === 'chromium-headless-shell') args.push('--only-shell');
      // Playwright skips a broken cache entry if its marker is still present.
      if ([component, 'ffmpeg'].some((name) => !present(name) &&
          existsSync(join(registry.findExecutable(name).directory, 'INSTALLATION_COMPLETE')))) args.push('--force');
      const child = spawn(process.execPath, args, {
        env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: '1' }, cwd: dirname(modules), windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'], signal, timeout: 900000,
      });
      child.stderr.resume();
      child.stdout.on('data', (chunk) => {
        const percent = chunk.toString().match(/(\d{1,3})%/);
        if (percent) job.progress = Math.min(99, Number(percent[1]));
      });
      const code = await new Promise((resolve, reject) => child.once('error', reject).once('close', resolve));
      if (code !== 0 || !present(component) || !present('ffmpeg')) throw Error('Chromium 准备未完成，请检查网络和磁盘空间后重试。');
      job.progress = 100;
    },
  };
}
export function startInstall(runtime, component, done) {
  const control = new AbortController();
  const job = { id: randomUUID(), component, stage: '准备 Chromium', status: 'running', progress: 0 };
  const finished = runtime.prepare(component, job, control.signal).then(() => { job.status = 'done'; }, (err) => {
    job.status = control.signal.aborted ? 'canceled' : 'failed';
    if (!control.signal.aborted) job.error = err.message;
  }).finally(done);
  return { job, cancel: () => control.abort(), finished };
}
