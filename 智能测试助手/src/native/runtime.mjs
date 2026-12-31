import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { accessSync, constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const minimumVersions = Object.freeze({ node:'24.0.0', playwright:'1.66.1', midscene:'1.21.2' });
const packages = { playwright:['playwright'], midscene:['@midscene/core','@midscene/shared','@midscene/web'] };
const version = (value) => /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[a-zA-Z0-9.-]+)?$/.exec(String(value || ''))?.slice(1, 4).map(Number);
const compare = (a, b) => { const x = version(a), y = version(b); if (!x || !y) return x ? 1 : y ? -1 : 0; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
const json = (file) => { try { const value = JSON.parse(readFileSync(file, 'utf8')); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; } };
const packageVersion = (root, name) => root ? json(join(root, 'node_modules', name, 'package.json')).version || '' : '';
const executableFile = (file) => { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } };
const directories = (dir) => { try { return readdirSync(dir, { withFileTypes:true }).filter((item) => item.isDirectory()).map((item) => item.name); } catch { return []; } };
const within = (root, file) => { const path = relative(root, file); return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path); };
const sourceRoot = fileURLToPath(new URL('./components/', import.meta.url));

export function sharedRuntimeHome() {
  const config = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') :
    process.platform === 'win32' ? process.env.APPDATA || join(homedir(), 'AppData', 'Roaming') : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(config, 'Work', 'testing-runtime');
}
export function moduleRoots(node = process.execPath, home = homedir(), env = process.env) {
  const prefixes = [dirname(dirname(node)), dirname(node)];
  for (const base of [join(home, '.nvm', 'versions', 'node'), join(home, '.local', 'share', 'fnm', 'node-versions')])
    for (const name of directories(base)) prefixes.push(join(base, name), join(base, name, 'installation'));
  const roots = prefixes.flatMap((prefix) => [join(prefix, 'lib'), prefix]);
  if (env.APPDATA) roots.push(join(env.APPDATA, 'npm'));
  return [...new Set(roots)].filter(isAbsolute);
}
function activeShared(home, component) {
  const root = join(home, 'runtime', component);
  return directories(root).filter((name) => /^\d+\.\d+\.\d+$/.test(name)).sort((a, b) => compare(b, a)).flatMap((name) => {
    try {
      const pointer = readFileSync(join(root, name, 'active'), 'utf8');
      return /^install-[a-zA-Z0-9-]+$/.test(pointer) && basename(pointer) === pointer ? [join(root, name, pointer)] : [];
    } catch { return []; }
  });
}
function validComponent(root, component) {
  if (!root || !isAbsolute(root) || !packages[component].every((name) => compare(packageVersion(root, name), minimumVersions[component]) >= 0)) return false;
  try {
    const require = createRequire(realpathSync(join(root,'node_modules',packages[component][0],'package.json')));
    return component === 'playwright' ? existsSync(join(root,'node_modules','playwright','cli.js')) &&
      !!require('playwright-core/lib/coreBundle').registry.registry && typeof require('playwright/test').expect === 'function' :
      typeof createRequire(join(root,'package.json'))('@midscene/web/playwright/agent').PlaywrightAgent === 'function';
  } catch { return false; }
}
function cleanEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(MIDSCENE_|OPENAI_|NODE_OPTIONS$|NODE_PATH$|PWDEBUG$|DEBUG$|WORK_PLUGIN_)/i.test(key)));
}
function npmCLI() {
  for (const candidate of [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(dirname(dirname(process.execPath)), 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')])
    if (existsSync(candidate)) return candidate;
  for (const dir of [dirname(process.execPath),...(process.env.PATH || '').split(delimiter)]) {
    try { const file = realpathSync(join(dir,'npm')); if (basename(file) === 'npm-cli.js') return file; } catch {}
  }
  throw Error('未找到 npm，请为当前 Node.js 安装 npm 后重试。');
}
export async function runRuntimeCommand(args, cwd, signal, job) {
  signal?.throwIfAborted();
  const child = spawn(process.execPath, args, { cwd, windowsHide:true, detached:process.platform !== 'win32',
    env:{ ...cleanEnvironment(), PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD:'1', PLAYWRIGHT_SKIP_BROWSER_GC:'1' }, stdio:['ignore','pipe','pipe'] });
  let stopped = false, force, termination, spawnError;
  const kill = (hard = false) => {
    if (!child.pid) return;
    if (process.platform === 'win32') {
      termination ??= new Promise((done) => {
        const task = spawn('taskkill.exe', ['/pid',String(child.pid),'/T','/F'], { windowsHide:true,stdio:'ignore' });
        task.once('error', () => { child.kill(); done(); }).once('close', done);
      });
    } else {
      try { process.kill(-child.pid, hard ? 'SIGKILL' : 'SIGTERM'); } catch {}
    }
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    kill();
    force = setTimeout(() => kill(true), 5000).unref();
  };
  const onExit = () => kill(true);
  process.once('exit', onExit);
  signal?.addEventListener('abort', stop, { once:true });
  const timeout = setTimeout(stop, 900000).unref();
  let detail = '';
  const output = (chunk) => {
    const text = chunk.toString();
    detail = (detail + text).slice(-4096);
    const percent = text.match(/(\d{1,3})%/);
    if (job && percent) job.progress = Math.min(99, Number(percent[1]));
  };
  child.stdout.on('data', output);
  child.stderr.on('data', output);
  // Abort errors can arrive before npm and its download workers have exited.
  // Keep the stage and shared lock until every owned process has been stopped.
  const code = await new Promise((done) => child.once('error', (error) => { spawnError = error; }).once('close', done));
  clearTimeout(timeout);
  clearTimeout(force);
  signal?.removeEventListener('abort', stop);
  process.removeListener('exit', onExit);
  if (stopped) kill(true);
  await termination;
  signal?.throwIfAborted();
  if (spawnError) throw spawnError;
  if (stopped) throw Error('运行组件准备超时，请检查网络后重试。');
  if (code !== 0) throw Error('运行组件准备失败，请检查网络、Node.js 和磁盘空间后重试。' + (/ENOSPC/.test(detail) ? ' 磁盘空间不足。' : ''));
}

// Only dependency metadata is distributed. Opening the plugin never installs,
// extracts or writes dependency files in either the plugin or shared runtime.
export function engine(options = {}) {
  const home = options.home || sharedRuntimeHome();
  const runCommand = options.command || runRuntimeCommand;
  const explicit = options.paths || {};
  let paths = {};
  const discover = (component) => {
    if (Object.hasOwn(explicit, component)) return validComponent(explicit[component], component) ? explicit[component] : '';
    const own = activeShared(home, component);
    if (options.discover === false) return own.find((root) => validComponent(root, component)) || '';
    const localHome = join(dirname(dirname(sharedRuntimeHome())), 'Midscene Workbench');
    const candidates = [...moduleRoots(), ...activeShared(localHome, component), ...own];
    return candidates.find((root) => validComponent(root, component)) || '';
  };
  const refresh = () => { paths = Object.fromEntries(Object.keys(packages).map((id) => [id, discover(id)])); };
  refresh();
  let loaded;
  function playwright() {
    if (!paths.playwright) throw Error('请先在「运行环境」中准备 Playwright。');
    if (!loaded || loaded.root !== paths.playwright) {
      const require = createRequire(realpathSync(join(paths.playwright,'node_modules','playwright','package.json')));
      loaded = { root:paths.playwright, require, registry:require('playwright-core/lib/coreBundle').registry.registry };
    }
    return loaded;
  }
  const path = (name) => playwright().registry.findExecutable(name)?.executablePath();
  const present = (name) => { try { return executableFile(path(name)); } catch { return false; } };
  function status() {
    refresh();
    const browsers = Object.fromEntries(['chromium','chromium-headless-shell','chrome','msedge'].map((name) => [name, present(name)]));
    browsers.recording = present('ffmpeg');
    const components = [{ id:'node', name:'Node.js', minimumVersion:minimumVersions.node, version:process.versions.node,
      path:process.execPath, source:'local', status:compare(process.versions.node, minimumVersions.node) >= 0 ? 'ready' : 'update' }];
    for (const id of Object.keys(packages)) components.push({ id, name:id === 'playwright' ? 'Playwright' : 'Midscene', minimumVersion:minimumVersions[id],
      version:packageVersion(paths[id], packages[id][0]), path:paths[id], source:paths[id] && within(home, paths[id]) ? 'shared' : 'local', status:paths[id] ? 'ready' : 'missing' });
    return { tools:components.every((item) => item.status === 'ready'), shared:true, nodeVersion:process.versions.node,
      playwright:components[1].version, midscene:components[2].version, browsers, components };
  }
  function requireModule(name) {
    if (name.startsWith('@midscene/')) {
      if (!paths.midscene) throw Error('请先在「运行环境」中准备 Midscene。');
      return createRequire(join(paths.midscene, 'package.json'))(name);
    }
    return playwright().require(name);
  }
  async function install(component, job, signal) {
    const dir = join(home, 'runtime', component, minimumVersions[component]);
    mkdirSync(dir, { recursive:true, mode:0o700 });
    const stage = mkdtempSync(join(dir, 'install-'));
    let committed = false;
    try {
      for (const name of ['package.json','package-lock.json']) copyFileSync(join(sourceRoot, component, name), join(stage, name));
      job.stage = '准备 ' + (component === 'playwright' ? 'Playwright' : 'Midscene');
      await runCommand([npmCLI(),'ci','--ignore-scripts','--legacy-peer-deps','--no-audit','--no-fund'], stage, signal, job);
      if (!validComponent(stage, component)) throw Error('运行组件版本验证失败，请重新准备。');
      job.stage = '验证运行组件';
      const entry = component === 'playwright' ? 'playwright/test' : '@midscene/web/playwright/agent';
      await runCommand(['--input-type=commonjs','-e','require(' + JSON.stringify(entry) + ')'], stage, signal);
      signal?.throwIfAborted();
      const temp = join(dir, 'active.tmp-' + randomUUID());
      try {
        writeFileSync(temp, basename(stage), { mode:0o600, flag:'wx' });
        renameSync(temp, join(dir, 'active'));
      } finally { rmSync(temp, { force:true }); }
      committed = true;
    } finally {
      if (!committed) rmSync(stage, { recursive:true, force:true });
      refresh();
    }
  }
  return {
    status, require:requireModule,
    snapshot() { refresh(); return { home, paths:{ ...paths }, discover:false }; },
    executable(browser, video) {
      const { browsers } = status();
      const choices = browser === 'headed' ? ['chromium'] : ['chromium-headless-shell','chromium'];
      const found = [...choices,'chrome','msedge'].find((name) => browsers[name]);
      if (!found || (video !== 'off' && !browsers.recording)) throw Error('请先在「运行环境」中准备 Chromium，再重新核对。');
      return path(found);
    },
    decoder() { if (!present('ffmpeg')) throw Error('请先在「运行环境」中准备 Chromium，再重新播放。'); return path('ffmpeg'); },
    async prepare(component, job = {}, signal) {
      if (!['tools','playwright','midscene','chromium','chromium-headless-shell'].includes(component)) throw Error('请选择 Playwright、Midscene 或 Chromium。');
      signal?.throwIfAborted();
      const release = acquireInstallLock(home);
      try {
        refresh();
        if (['tools','playwright','midscene'].includes(component)) {
          for (const id of component === 'tools' ? Object.keys(packages) : [component]) if (!paths[id]) await install(id, job, signal);
        } else {
          const { registry } = playwright();
          const cli = join(dirname(playwright().require.resolve('playwright-core/package.json')), 'cli.js');
          const recorderOnly = present(component) && !present('ffmpeg');
          const args = [cli,'install',recorderOnly ? 'ffmpeg' : 'chromium'];
          if (!recorderOnly && component === 'chromium-headless-shell') args.push('--only-shell');
          if ([component,'ffmpeg'].some((name) => !present(name) && existsSync(join(registry.findExecutable(name).directory, 'INSTALLATION_COMPLETE')))) args.push('--force');
          job.stage = '准备 Chromium';
          await runCommand(args, paths.playwright, signal, job);
          if (!present(component) || !present('ffmpeg')) throw Error('Chromium 准备未完成，请检查网络和磁盘空间后重试。');
        }
        job.progress = 100;
      } finally { release(); }
    },
  };
}

export function acquireInstallLock(home) {
  mkdirSync(home, { recursive:true, mode:0o700 });
  const lock = join(home, '.install-lock');
  for (;;) {
    try { mkdirSync(lock, { mode:0o700 }); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const owner = json(join(lock, 'owner.json'));
      let info;
      try { info = statSync(lock); } catch (probe) { if (probe.code === 'ENOENT') continue; throw probe; }
      const validPID = Number.isSafeInteger(owner.pid) && owner.pid > 0;
      let alive = true;
      if (validPID) {
        try { process.kill(owner.pid, 0); } catch (probe) { alive = probe.code !== 'ESRCH'; }
      }
      if (!alive || (!validPID && Date.now() - info.mtimeMs > 600000)) {
        // Re-read the Go/Worker owner before recovering an abandoned lock.
        if (JSON.stringify(json(join(lock, 'owner.json'))) !== JSON.stringify(owner)) continue;
        rmSync(lock, { recursive:true, force:true });
        continue;
      }
      throw Error('其他测试窗口正在准备共享运行组件，请稍后重试。');
    }
  }
  const token = randomUUID();
  try { writeFileSync(join(lock, 'owner.json'), JSON.stringify({ pid:process.pid, createdAt:Date.now(), token }), { mode:0o600, flag:'wx' }); }
  catch (error) { rmSync(lock, { recursive:true, force:true }); throw error; }
  return () => { if (json(join(lock, 'owner.json')).token === token) rmSync(lock, { recursive:true, force:true }); };
}

export function startInstall(runtime, component, done = () => {}) {
  const control = new AbortController();
  const job = { id:randomUUID(), component, stage:'准备运行组件', status:'running', progress:0 };
  const finished = runtime.prepare(component, job, control.signal).then(() => { job.status = 'done'; }, (error) => {
    job.status = control.signal.aborted ? 'canceled' : 'failed';
    if (!control.signal.aborted) job.error = error.message;
  }).finally(done);
  return { job, cancel:() => control.abort(), finished };
}
