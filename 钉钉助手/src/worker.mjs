// This entry runs only after Work trusts this version. No sockets, detached
// processes, shell invocation or executable paths from the iframe.
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { brotliDecompressSync } from 'node:zlib';
                                               

                                                                                                
                                                                           
const disconnected = '钉钉服务已停止，请在插件详情中重新启动。';
const changed = 'desk.changed';
const readOnly = new Set(['snapshot', 'history', 'findTargets', 'sheetResults']);

function startService() {
  const system = process.platform === 'win32' ? 'windows' : process.platform;
  const cpu = process.arch === 'x64' ? 'amd64' : process.arch;
  const target = system + '-' + cpu;
  const hashes = JSON.parse(readFileSync(new URL('./bin/checksums.json', import.meta.url), 'utf8'));
  if (!Object.hasOwn(hashes, target)) throw Error('当前系统不在这个插件包的支持范围内。');
  const binary = brotliDecompressSync(readFileSync(new URL('./bin/' + target + '.br', import.meta.url)), {
    maxOutputLength: 16 << 20,
  });
  if (createHash('sha256').update(binary).digest('hex') !== hashes[target])
    throw Error('钉钉服务文件校验失败，请重新导入插件。');
  // Work installs every file read-only to other users and non-executable.
  // Preserve that verified tree, and stage only this build in a private temp dir.
  const dir = mkdtempSync(join(tmpdir(), 'chat-dingtalk-'));
  const executable = join(dir, system === 'windows' ? 'desk.exe' : 'desk');
  const clear = () => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows may still have it mapped. */
    }
  };
  try {
    writeFileSync(executable, binary, { mode: 0o700, flag: 'wx' });
    const child = spawn(executable, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    // Wait for the first service reply. On macOS the spawn event can fire
    // before the dynamic loader has opened the executable.
    if (system !== 'windows') child.stdout.once('data', clear);
    child.once('close', clear);
    return child;
  } catch {
    clear();
    throw Error('无法启动插件内置的钉钉服务。');
  }
}

// Work limits native worker output to one MiB per line. Small responses go
// through unchanged. Large archive reads use short-lived, panel-bound chunks.
function responses() {
  const packets = new Map                                                                ();
  const step = 450 * 1024;
  function next(id        , panel        ) {
    const item = packets.get(id);
    if (!item || panel !== item.panel) throw Error('这次读取已过期，请重新加载。');
    const part = item.data.subarray(0, step).toString('base64');
    item.data = item.data.subarray(step);
    if (!item.data.length) {
      clearTimeout(item.timer);
      packets.delete(id);
    }
    return { part, more: item.data.length ? id : '' };
  }
  return {
    pack(value         , panel        ) {
      const data = Buffer.from(JSON.stringify(value ?? null));
      if (data.length <= step) return { value: value ?? null };
      if (packets.size >= 4 || data.length > 32 << 20) throw Error('暂时无法载入这么多记录，请缩小范围。');
      const id = randomUUID();
      const timer = setTimeout(() => packets.delete(id), 30000);
      timer.unref();
      packets.set(id, { data, panel, timer });
      return next(id, panel);
    },
    next,
  };
}

export async function activate(work           ) {
  if (work.api?.protocol !== 0 || work.api.major !== 0) throw Error('钉钉助手需要 Work 插件协议 0');
  const child = startService();
  const ready = Promise.withResolvers      ();
  const output = responses();
  let seq = 0,
    revision = 0,
    running = false,
    closed = false;
  const announce = () => work.panels.post(changed, ++revision);
  const pending = new Map                                      ();
  const cancels = new Map                    ();
  const fail = () => {
    if (closed) return;
    closed = true;
    ready.reject(Error('无法启动钉钉服务，请检查本机插件包。'));
    for (const finish of pending.values()) finish({ error: disconnected });
    if (running) {
      work.log(disconnected);
      process.exitCode = 1;
      setImmediate(() => process.exit(1));
    }
  };
  child.on('error', fail);
  child.on('close', fail);
  child.stdin.on('error', fail);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const notify = (count        ) => {
    if (!work.host.has('notifications.show')) return;
    void work.host
      .call('notifications.show', { title: '钉钉任务待办', body: '从新消息中整理出 ' + count + ' 条待办。' })
      .catch(() => {});
  };
  lines.on('line', (line) => {
    let result          ;
    try {
      result = JSON.parse(line);
    } catch {
      fail();
      return;
    }
    if (result.event === 'ready') {
      ready.resolve();
      return;
    }
    if (result.event === 'changed') {
      announce();
      return;
    }
    if (result.event === 'notify') {
      if (result.count) notify(result.count);
      return;
    }
    if (!result.id) {
      ready.reject(Error(result.error || disconnected));
      return;
    }
    pending.get(result.id)?.(result);
  });
  process.once('exit', () => child.stdin.end());
  const timeout = setTimeout(() => ready.reject(Error('启动钉钉服务超时，请重试。')), 7500);
  try {
    await ready.promise;
  } catch (error) {
    child.stdin.end();
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  if (closed) throw Error(disconnected);
  running = true;
  async function call(input         , ctx         ) {
    const { method, args, token } = (input ?? {})                                                         ;
    if (
      !method ||
      typeof method !== 'string' ||
      method.length > 40 ||
      !Array.isArray(args) ||
      args.length > 5 ||
      typeof token !== 'string' ||
      !/^[a-f0-9]{32}$/.test(token)
    )
      throw Error('无效的钉钉请求');
    if (closed || ctx.signal.aborted) throw Error(disconnected);
    const key = ctx.panel.id + ':' + token;
    if (cancels.has(key) || pending.size >= 32) throw Error('请求重复或过多，请稍后重试。');
    const id = ++seq;
    const result = await new Promise         ((resolve, reject) => {
      const abort = () => {
        if (!closed) child.stdin.write(JSON.stringify({ cancel: id }) + '\n');
      };
      pending.set(id, (r) => {
        pending.delete(id);
        cancels.delete(key);
        ctx.signal.removeEventListener('abort', abort);
        if (r.error) reject(Error(r.error));
        else resolve(r.data);
      });
      cancels.set(key, abort);
      ctx.signal.addEventListener('abort', abort, { once: true });
      child.stdin.write(JSON.stringify({ id, method, args }) + '\n');
    });
    if (!readOnly.has(method)) announce();
    return output.pack(result, ctx.panel.id);
  }
  work.panels.handle('desk.revision', () => revision);
  work.panels.handle('desk.call', call);
  work.panels.handle('desk.next', (id, ctx) => output.next(String(id), ctx.panel.id));
  work.panels.handle('desk.cancel', (token, ctx) => {
    cancels.get(ctx.panel.id + ':' + String(token))?.();
    return null;
  });
}
