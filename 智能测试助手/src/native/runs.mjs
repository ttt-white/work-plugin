import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from './runtime.mjs';

export const read = (file, fallback) => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback;
export function write(file, data) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(data), { mode:0o600, flag:'wx' });
    renameSync(temp, file);
  } finally { rmSync(temp, { force:true }); }
}
const active = (status) => ['running','stopping'].includes(status);
const validId = (id) => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const fingerprint = ({ browser, trial }) => digest(JSON.stringify([browser, trial.url, trial.steps, trial.expected]));
const index = (dir) => join(dir, 'index.json');
export function validateTask({ url, steps, expected }) {
  const parsed = URL.parse(url);
  if (!parsed || !/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || /[\s\\\p{Cc}]/u.test(url) ||
      ![url, steps, expected].every((v) => typeof v === 'string' && v.trim() && v.length < 65536)) throw Error('请先核对网址、操作和预期结果。');
}
function childEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(MIDSCENE_|OPENAI_|NODE_OPTIONS|NODE_PATH|PWDEBUG|DEBUG$|WORK_PLUGIN_)/i.test(key)));
}
export class Runs {
  constructor(dir, runtime) {
    this.dir = join(dir, 'runs');
    this.runtime = runtime;
    this.previews = new Map();
    mkdirSync(this.dir, { recursive:true, mode:0o700 });
  }
  lookup({ runId, requestId, rowId }) {
    const id = requestId ? digest(requestId) : runId;
    if (!validId(id)) throw Error('批次号无效。');
    const dir = join(this.dir, id);
    const record = this.current?.run.runId === id ? this.current : read(index(dir));
    if (!record || record.run.runId !== id || (rowId !== undefined && record.run.rows[0].rowId !== rowId)) throw Error('未找到本项目的执行记录。');
    if (active(record.run.status) && record !== this.current) {
      record.run.status = record.run.rows[0].status = 'interrupted';
      record.run.error = '本机运行服务已中断，请重新核对后执行。';
      rmSync(join(dir, 'capture'), { recursive:true, force:true });
      rmSync(join(dir, 'work'), { recursive:true, force:true });
      write(index(dir), record);
    }
    return record;
  }
  row(query) {
    if (!query.rowId || !query.runId || query.requestId) throw Error('请指定执行行。');
    return this.lookup(query);
  }
  file(record, name) { return join(this.dir, record.run.runId, name); }
  reports({ cursor = 0, size = 50 }) {
    const list = readdirSync(this.dir).filter(validId).filter((id) => existsSync(index(join(this.dir, id)))).map((runId) => {
      const { rows, error, ...summary } = this.lookup({ runId }).run;
      return summary;
    }).sort((a, b) => b.started - a.started);
    return { total:list.length, items:list.slice(cursor, cursor + Math.min(50, size)) };
  }
  preview(request, library, model, owner) {
    const { trial, browser, workers, environmentID } = request;
    if (!trial || workers !== 1 || !['headed','headless'].includes(browser) || environmentID !== 'original') throw Error('请先检查试跑参数。');
    const screenshotPolicy = request.screenshotPolicy === undefined ? 'all' : request.screenshotPolicy;
    if (!['all','failure'].includes(screenshotPolicy)) throw Error('截图方式无效。');
    validateTask(trial);
    const limit = trial.replanningLimit ?? 16;
    if (!Number.isSafeInteger(limit) || limit < 0) throw Error('重规划轮数无效。');
    const script = !!trial.script;
    if (script) {
      const source = this.lookup({ runId:trial.trialRunID });
      if (source.run.status !== 'passed' || source.run.rows[0].mode !== 'ai' || source.input !== fingerprint(request))
        throw Error('请先用相同任务和浏览器通过 AI 试跑。');
      if (typeof trial.script !== 'string' || !/\bexpect\s*(?:\.(?:soft|poll)\s*)?\(/.test(trial.script)) throw Error('请先补充脚本断言。');
    } else if (!model) throw Error('请先配置测试模型。');
    if (!script && !this.runtime.status().midscene) throw Error('请先在「运行环境」中准备 Midscene。');
    this.runtime.executable(browser, library.video);
    const previewId = randomUUID();
    const now = Date.now();
    for (const [id, p] of this.previews) if (p.expires < now) this.previews.delete(id);
    if (this.previews.size >= 32) this.previews.delete(this.previews.keys().next().value);
    request = { ...request, trial:{ ...trial }, screenshotPolicy };
    this.previews.set(previewId, { request, model, owner, revision:library.revision, expires:now + 600000 });
    return { previewId, total:1, script, video:library.video, screenshotPolicy, plan:{ workers, browser, model, screenshotPolicy, replanningLimit:script ? undefined : limit,
      cases:[{ url:trial.url, version:digest(JSON.stringify(request)).slice(0,12), usesAI:!script, mode:script ? 'script' : 'ai' }] } };
  }
  start({ requestId, previewId }, library, choice, owner, closed) {
    if (typeof requestId !== 'string' || !/^[a-f0-9]{32}$/.test(requestId)) throw Error('本次请求无效。');
    const runId = digest(requestId);
    const dir = join(this.dir, runId);
    if (existsSync(index(dir))) return { runId };
    const preview = this.previews.get(previewId);
    if (!preview || preview.expires < Date.now() || preview.owner !== owner || preview.revision !== library.revision) throw Error('预览已失效，请重新核对。');
    if (this.current) throw Error('当前项目正在执行，请先等待完成或停止。');
    const { request, model } = preview;
    const { browser, trial, screenshotPolicy } = request;
    if (!trial.script && (!choice || model !== (choice.ref || choice.model))) throw Error('模型已变更，请重新核对。');
    if (!trial.script && !this.runtime.status().midscene) throw Error('请先在「运行环境」中准备 Midscene。');
    this.runtime.executable(browser, library.video);
    const row = { rowId:randomUUID(), status:'running', mode:trial.script ? 'script' : 'ai', index:0 };
    const run = { runId, name:Array.from(trial.steps.split('\n')[0]).slice(0,48).join(''), status:'running', browser, model, screenshotPolicy, started:Date.now(),
      rows:[row], total:1, last:'启动浏览器' };
    const record = { run, input:fingerprint(request), items:[] };
    const cwd = join(dir, 'work');
    mkdirSync(cwd, { recursive:true, mode:0o700 });
    write(index(dir), record);
    this.previews.delete(previewId);
    this.current = record;
    let child, force, timeout, result, timedOut = false;
    let complete;
    this.finished = new Promise((resolve) => { complete = resolve; });
    const finish = () => {
      if (record !== this.current) return;
      clearTimeout(timeout);
      clearTimeout(force);
      const stopped = run.status === 'stopping';
      const status = timedOut ? 'failed' : stopped ? 'canceled' : result?.status || 'failed';
      run.status = row.status = status;
      run.duration = Date.now() - run.started;
      run.last = undefined;
      run.tokens = row.tokens = result?.tokens ?? row.tokens;
      row.category = timedOut ? '超时' : result?.category;
      row.hasVideo = !!result?.videoMs;
      record.videoMs = result?.videoMs;
      record.generated = status === 'passed' ? result?.generated : undefined;
      run.error = timedOut ? '已达到 180 秒执行上限。' : result?.error || result?.videoError || (!result && !stopped ? '运行进程意外结束，请检查运行环境。' : undefined);
      try {
        write(index(dir), record);
        rmSync(cwd, { force:true, recursive:true });
        rmSync(join(dir, 'capture'), { force:true, recursive:true });
      } catch { run.error = '保存记录或清理临时文件失败，请检查磁盘空间和权限。'; }
      finally { this.current = this.cancel = undefined; complete(); closed(); }
    };
    try {
      child = fork(fileURLToPath(new URL('./runner.mjs', import.meta.url)), [], { execArgv:[], cwd, env:childEnvironment(),
        windowsHide:true, stdio:['ignore','ignore','ignore','ipc'] });
      this.cancel = (expired = false) => {
        if (run.status !== 'running') return;
        timedOut = expired;
        run.status = row.status = 'stopping';
        if (child.connected) child.send(expired ? 'timeout' : 'cancel', () => {});
        force = setTimeout(() => child.kill('SIGKILL'), 10000).unref();
      };
      child.on('message', (message) => {
        if (message.result) { result = message.result; return; }
        if (message.frame) record.items.push(message.frame);
        if (message.videoStarted) record.videoStarted = message.videoStarted;
        if (message.last) run.last = message.last;
        if (Number.isFinite(message.tokens)) run.tokens = row.tokens = message.tokens;
        if (Number.isFinite(message.replans)) row.replans = message.replans;
      });
      child.once('error', finish).once('close', finish);
      child.send({ dir, runtime:this.runtime.snapshot(), request, choice:trial.script ? undefined : choice, video:library.video });
      timeout = setTimeout(() => this.cancel(true), 180000).unref();
    } catch { child?.kill(); finish(); }
    return { runId };
  }
}
