// Standalone sidecar fixture. Tools are linked only in a private temporary
// directory, never published in the plugin or used by its iframe.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, existsSync, realpathSync, copyFileSync, cpSync, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { buildRunner, serviceRoot } from '../../runner/build.mjs';
import { protocol } from '../../ui/shared/contracts/runs.ts';
import { Client } from '../../ui/web/client.ts';
export const makeScope = () => randomBytes(32).toString('hex');
export async function prepare(t, installed) {
  const dir = mkdtempSync(join(tmpdir(), 'work-web-'));
  const home = join(dir, 'private');
  mkdirSync(home);
  const root = join(installed ?? dir, 'runner');
  const binary = join(installed ?? dir, process.platform === 'win32' ? 'workrunner.exe' : 'workrunner');
  const release = () => rmSync(dir, { recursive: true, force: true });
  if (!installed)
    try {
      buildRunner(binary);
      cpSync(resolve(import.meta.dirname, '../../runner/assets'), root, { recursive: true });
      const tool = join(root, 'tools');
      mkdirSync(tool);
      // External components are linked only inside this temporary fixture.
      const config = process.platform === 'darwin' ? join(homedir(), 'Library/Application Support') : process.platform === 'win32' ? process.env.APPDATA : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
      const candidates = [join(config, 'Work/testing-runtime/runtime'), join(config, 'Midscene Workbench/runtime')];
      const component = (id) => {
        const version = id === 'playwright' ? '1.66.1' : id === 'midscene' ? '1.21.2' : '4.3.3-17.4.2';
        for (const shared of candidates) {
          const dir = join(shared, id, version), active = join(dir, 'active');
          if (existsSync(active)) return join(dir, readFileSync(active, 'utf8').trim());
        }
        if (id === 'playwright') return dirname(dirname(realpathSync(resolve(import.meta.dirname, '../../node_modules/playwright'))));
        throw Error('请先通过插件准备外部组件 ' + id);
      };
      for (const [part, id] of [['base', 'base'], ['midscene', 'midscene']]) {
        mkdirSync(join(tool, part), { recursive: true });
        symlinkSync(join(component(id), 'node_modules'), join(tool, part, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
      }
      symlinkSync(join(component('playwright'), 'node_modules'), join(tool, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
      copyFileSync(realpathSync(process.execPath), join(tool, process.platform === 'win32' ? 'node.exe' : 'node'));
    } catch (e) {
      release();
      throw e;
    }
  const scope = makeScope(),
    frame = makeScope().slice(0, 22);
  const processes = new Set();
  t.after(async () => {
    try {
      for (const p of processes) await p.close();
    } finally {
      release();
    }
  });
  const launch = (env = {}) => {
    const cache =
      process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Caches')
        : process.platform === 'win32'
          ? process.env.LOCALAPPDATA
          : process.env.XDG_CACHE_HOME || join(homedir(), '.cache');
    const proc = spawn(binary, [home], {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: {
        HOME: home,
        PATH: process.env.PATH,
        NO_PROXY: '127.0.0.1,localhost',
        TMPDIR: tmpdir(),
        PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || join(cache, 'ms-playwright'),
        ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), USERPROFILE: home } : {}),
        ...env,
      },
    });
    const pending = new Map();
    let seq = 0;
    const done = once(proc, 'exit');
    proc.on('exit', () => {
      for (const r of pending.values()) {
        clearTimeout(r.timer);
        r.reject(Error('Work 测试服务已结束'));
      }
      pending.clear();
    });
    createInterface({ input: proc.stdout }).on('line', (line) => {
      const { Seq, Data, Error: err } = JSON.parse(line),
        r = pending.get(Seq);
      if (!r) return;
      pending.delete(Seq);
      clearTimeout(r.timer);
      if (err) r.reject(Error(err));
      else r.resolve(Data);
    });
    function call(Method, Params = {}, extra = {}) {
      const Seq = ++seq;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(Seq);
          reject(Error('超时 ' + Method));
        }, 45000);
        timer.unref();
        pending.set(Seq, { resolve, reject, timer });
        proc.stdin.write(JSON.stringify({ Seq, Scope: scope, Frame: frame, Kind: 'web', Method, Params, ...extra }) + '\n');
      });
    }
    const service = {
      call,
      proc,
      async close(force = false) {
        if (!processes.delete(service)) return;
        if (force) proc.kill('SIGKILL');
        else proc.stdin.end();
        const timer = setTimeout(() => proc.kill('SIGKILL'), 8000);
        try {
          await done;
        } finally {
          clearTimeout(timer);
        }
      },
    };
    processes.add(service);
    return service;
  };
  async function start(env) {
    const service = launch(env);
    const hello = await service.call('hello');
    if (hello.protocol !== protocol) throw Error('运行程序协议不匹配');
    return { ...service, hello };
  }
  return { start, scope, frame, home, root, binary };
}
export async function until(fn, done, timeout = 60000) {
  const deadline = Date.now() + timeout;
  let value;
  do {
    value = await fn();
    if (done(value)) return value;
    await wait(120);
  } while (Date.now() < deadline);
  throw Error('等待超时 ' + JSON.stringify(value)?.slice(0, 700));
}
// Only the test harness may confirm predefined test fixture operations.
export function createClient(call, extra = {}) {
  const reviews = [];
  const send = async (method, payload) => {
    const response = await call(method, payload, extra);
    if (!response?.approval) return response;
    if (
      ![
        'testing.assets.save',
        'testing.runs.start',
        'testing.assets.dataset',
        'testing.assets.shared',
        'testing.assets.import',
        'testing.visual.approve',
        'testing.capture.start',
        'testing.schedule.set',
        'testing.assets.delete',
      ].includes(method) ||
      response.approval.form
    )
      throw Error('测试夹具拒绝未知审阅 ' + method);
    reviews.push(response.approval);
    return call(method, payload, { ...extra, Approved: true });
  };
  const client = new Client({ api: { protocol: 0, major: 0, minor: 1, patch: 0 }, surface: 'page', plugin: { request: (name, payload) => send('testing.' + name.slice(4), payload) }, host: { call: send, has: (name) => name === 'plugin.request' } });
  const save = async (method, input) => client.write('assets.' + method, input, (await client.open()).revision);
  const completed = async (runId) =>
    until(
      () => client.call('runs.get', { runId, size: 200 }),
      (r) => !['running', 'pending', 'stopping', 'queued'].includes(r.status),
      90000,
    );
  const run = async (req) => {
    const p = await client.preview(req);
    const id = await client.start(p.previewId);
    return completed(id);
  };
  return { client, reviews, save, run, completed, send };
}
