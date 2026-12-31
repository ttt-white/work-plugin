import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { acquireInstallLock, engine, minimumVersions, moduleRoots, runRuntimeCommand, startInstall } from '../src/native/runtime.mjs';

const root = resolve(import.meta.dirname,'..');
const require = createRequire(import.meta.url);
function fresh(t) {
  const parent = join(root,'.artifacts');
  mkdirSync(parent,{ recursive:true });
  const dir = mkdtempSync(join(parent,'runtime-'));
  t.after(() => rmSync(dir,{ recursive:true,force:true }));
  return dir;
}
function file(path, text) { mkdirSync(dirname(path),{ recursive:true }); writeFileSync(path,text); }
function fixture(dir, component, version = minimumVersions[component]) {
  if (component === 'playwright') {
    mkdirSync(join(dir,'node_modules'),{ recursive:true });
    symlinkSync(dirname(require.resolve('playwright/package.json')),join(dir,'node_modules','playwright'),'junction');
    return;
  }
  for (const name of ['core','shared','web']) file(join(dir,'node_modules','@midscene',name,'package.json'),JSON.stringify({
    name:'@midscene/' + name,version,exports:name === 'web' ? { './playwright/agent':'./agent.cjs' } : undefined,
  }));
  file(join(dir,'node_modules','@midscene','web','agent.cjs'),'exports.PlaywrightAgent = class PlaywrightAgent {};');
}
function installer(component, seen = []) {
  return async (args, cwd, signal) => {
    signal?.throwIfAborted();
    seen.push({ args,cwd });
    if (args[1] === 'ci') {
      assert.deepEqual(args.slice(1),['ci','--ignore-scripts','--legacy-peer-deps','--no-audit','--no-fund']);
      assert.equal(readFileSync(join(cwd,'package-lock.json'),'utf8'),readFileSync(join(root,'src','native','components',component,'package-lock.json'),'utf8'));
      fixture(cwd,component);
    } else execFileSync(process.execPath,args,{ cwd,stdio:'pipe' });
  };
}
const runtimeDir = (home, component) => join(home,'runtime',component,minimumVersions[component]);
function active(home, component, name = 'install-existing', good = true) {
  const dir = runtimeDir(home,component);
  const install = join(dir,name);
  mkdirSync(install,{ recursive:true });
  if (good) fixture(install,component);
  file(join(dir,'active'),name);
  return install;
}

test('缺少外部SDK时状态可读，打开运行环境不会创建或安装文件', async (t) => {
  const home = join(fresh(t),'missing');
  const runtime = engine({ home,discover:false });
  const state = runtime.status();
  assert.equal(state.tools,false);
  assert.equal(state.playwright,'');
  assert.equal(state.midscene,'');
  assert.deepEqual(state.components.map((item) => item.status),['ready','missing','missing']);
  assert.ok(Object.values(state.browsers).every((value) => !value));
  assert.throws(() => runtime.require('playwright'),/准备 Playwright/);
  assert.throws(() => runtime.require('@midscene/web/playwright/agent'),/准备 Midscene/);
  await assert.rejects(runtime.prepare('unknown'),/请选择/);
  assert.equal(existsSync(home),false);
});

test('外部安装使用锁定清单、禁止安装脚本，验证成功后原子提交active', async (t) => {
  const home = fresh(t);
  const seen = [];
  const runtime = engine({ home,discover:false,command:installer('playwright',seen) });
  const task = startInstall(runtime,'playwright');
  await task.finished;
  assert.equal(task.job.status,'done',JSON.stringify(task.job));
  assert.equal(task.job.progress,100);
  assert.equal(seen.length,2);
  const dir = runtimeDir(home,'playwright');
  const pointer = readFileSync(join(dir,'active'),'utf8');
  assert.match(pointer,/^install-[a-zA-Z0-9-]+$/);
  assert.equal(runtime.status().components.find((item) => item.id === 'playwright').status,'ready');
  assert.equal(runtime.status().midscene,'');
  assert.equal(existsSync(join(home,'.install-lock')),false);
  assert.equal(typeof runtime.require('playwright/test').expect,'function');
  assert.equal(runtime.snapshot().paths.playwright,join(dir,pointer));
});

test('Midscene可单独准备，组件与运行快照在切换active后仍使用原目录', async (t) => {
  const home = fresh(t);
  const runtime = engine({ home,discover:false,command:installer('midscene') });
  await runtime.prepare('midscene',{});
  const snapshot = runtime.snapshot();
  const original = snapshot.paths.midscene;
  assert.equal(typeof runtime.require('@midscene/web/playwright/agent').PlaywrightAgent,'function');
  assert.equal(runtime.status().playwright,'');
  const next = active(home,'midscene','install-next');
  assert.equal(runtime.snapshot().paths.midscene,next);
  assert.equal(engine(snapshot).snapshot().paths.midscene,original);
  assert.ok(existsSync(original));
});

test('组件快照保留缺失状态，后续active安装不会改变已确认的运行组件', (t) => {
  const home = fresh(t);
  const snapshot = engine({ home,discover:false }).snapshot();
  active(home,'midscene');
  assert.equal(engine({ home,discover:false }).status().midscene,minimumVersions.midscene);
  assert.equal(engine(snapshot).status().midscene,'');
});

test('Node安装目录和Windows用户npm目录都参与本机组件发现', (t) => {
  const home = fresh(t);
  const bin = join(home,'nodejs');
  const appdata = join(home,'AppData','Roaming');
  const roots = moduleRoots(join(bin,'node.exe'),home,{ APPDATA:appdata });
  assert.ok(roots.includes(bin));
  assert.ok(roots.includes(join(appdata,'npm')));
  assert.equal(roots.length,new Set(roots).size);
});

test('取消命令等待进程退出，并终止下载子进程后才允许清理目录', { timeout:10000 }, async (t) => {
  if (process.platform === 'win32') return t.skip('Unix进程信号的集成验证');
  const home = fresh(t);
  const started = join(home,'started');
  const settled = join(home,'settled');
  const leaked = join(home,'leaked');
  const child = 'process.on("SIGTERM",()=>{}); setTimeout(()=>require("node:fs").writeFileSync(' + JSON.stringify(leaked) + ',"late write"),800); setInterval(()=>{},1000)';
  const source = 'const {spawn}=require("node:child_process"); const {writeFileSync}=require("node:fs");' +
    'spawn(process.execPath,["-e",' + JSON.stringify(child) + '],{stdio:"ignore"});' +
    'process.on("SIGTERM",()=>setTimeout(()=>{writeFileSync(' + JSON.stringify(settled) + ',"done");process.exit(0)},150));' +
    'writeFileSync(' + JSON.stringify(started) + ',"ready");setInterval(()=>{},1000)';
  const control = new AbortController();
  const completed = runRuntimeCommand(['-e',source],home,control.signal);
  // Attach rejection handling before cancellation, then observe the process.
  const canceled = assert.rejects(completed,{ name:'AbortError' });
  for (let i=0; i<100 && !existsSync(started); i++) await delay(10);
  assert.ok(existsSync(started));
  control.abort();
  await canceled;
  assert.ok(existsSync(settled));
  await delay(850);
  assert.equal(existsSync(leaked),false);
});

test('失败更新保留已有指针，清理未提交目录和安装锁', async (t) => {
  const home = fresh(t);
  const old = active(home,'midscene','install-old',false);
  const runtime = engine({ home,discover:false,command:async () => { throw Error('离线'); } });
  await assert.rejects(runtime.prepare('midscene',{}),/离线/);
  assert.equal(readFileSync(join(runtimeDir(home,'midscene'),'active'),'utf8'),'install-old');
  assert.ok(existsSync(old));
  assert.deepEqual(readdirSync(runtimeDir(home,'midscene')).sort(),['active','install-old']);
  assert.equal(existsSync(join(home,'.install-lock')),false);
});

test('取消安装不会覆盖已有active或保留半成品', async (t) => {
  const home = fresh(t);
  active(home,'midscene','install-old',false);
  let started;
  const entered = new Promise((done) => { started = done; });
  const runtime = engine({ home,discover:false,command:async (args,cwd,signal) => {
    file(join(cwd,'partial'),'download');
    started();
    await new Promise((done,reject) => signal.addEventListener('abort',() => reject(signal.reason),{ once:true }));
  } });
  const task = startInstall(runtime,'midscene');
  await entered;
  task.cancel();
  await task.finished;
  assert.equal(task.job.status,'canceled');
  assert.deepEqual(readdirSync(runtimeDir(home,'midscene')).sort(),['active','install-old']);
  assert.equal(existsSync(join(home,'.install-lock')),false);
});

test('共享目录锁阻止并发安装，释放时校验所有者token', async (t) => {
  const home = fresh(t);
  const release = acquireInstallLock(home);
  const runtime = engine({ home,discover:false });
  await assert.rejects(runtime.prepare('midscene'),/其他测试窗口/);
  assert.throws(() => acquireInstallLock(home),/其他测试窗口/);
  const owner = JSON.parse(readFileSync(join(home,'.install-lock','owner.json'),'utf8'));
  assert.equal(owner.pid,process.pid);
  assert.equal(typeof owner.createdAt,'number');
  assert.equal(typeof owner.token,'string');
  release();
  acquireInstallLock(home)();
});

test('Go与Worker锁记录互通，活进程保留，异常所有者过期恢复且释放校验token', (t) => {
  const home = fresh(t);
  const lock = join(home,'.install-lock');
  const ownerFile = join(lock,'owner.json');
  mkdirSync(lock);
  file(ownerFile,JSON.stringify({ pid:process.pid,createdAt:1,token:'go-sidecar' }));
  assert.throws(() => acquireInstallLock(home),/其他测试窗口/);
  file(ownerFile,JSON.stringify({ pid:-1,createdAt:1,token:'incomplete-sidecar' }));
  const old = new Date(Date.now() - 660000);
  utimesSync(lock,old,old);
  const release = acquireInstallLock(home);
  const owner = JSON.parse(readFileSync(ownerFile,'utf8'));
  assert.equal(owner.pid,process.pid);
  file(ownerFile,JSON.stringify({ ...owner,token:'replacement-owner' }));
  release();
  assert.ok(existsSync(lock));
});

test('拒绝active路径穿越和低版本组件，忽略缺失SDK文件', (t) => {
  const home = fresh(t);
  const dir = runtimeDir(home,'midscene');
  file(join(dir,'active'),'install-../../outside');
  assert.equal(engine({ home,discover:false }).status().midscene,'');
  const old = active(home,'midscene','install-old');
  file(join(old,'node_modules','@midscene','web','package.json'),JSON.stringify({ name:'@midscene/web',version:'0.1.0' }));
  assert.equal(engine({ home,discover:false }).status().midscene,'');
  const broken = active(home,'midscene','install-broken');
  rmSync(join(broken,'node_modules','@midscene','web','agent.cjs'));
  assert.equal(engine({ home,discover:false }).status().midscene,'');
});

test('预发布或无效版本不作为满足最低版本的本机组件', (t) => {
  const home = fresh(t);
  for (const version of ['1.21.2-beta.1','99.0.0-rc.1','99.0','latest']) {
    const dir = active(home,'midscene','install-preview');
    fixture(dir,'midscene',version);
    assert.equal(engine({ home,discover:false }).status().midscene,'',version);
  }
});

test('损坏的组件JSON元数据不会阻止运行环境打开', (t) => {
  const home = fresh(t);
  const dir = active(home,'midscene');
  for (const content of ['null','[]','true','1','"unexpected"','{']) {
    file(join(dir,'node_modules','@midscene','core','package.json'),content);
    assert.equal(engine({ home,discover:false }).status().midscene,'',content);
  }
});

test('交付运行组件只含依赖清单，不包含压缩SDK', () => {
  assert.equal(existsSync(join(root,'src','native','engine.gz')),false);
  for (const name of ['playwright','midscene']) {
    const dir = join(root,'src','native','components',name);
    assert.deepEqual(readdirSync(dir).sort(),['package-lock.json','package.json']);
  }
});
