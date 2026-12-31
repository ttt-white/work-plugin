import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const webMethods = [
  'assets.list','assets.save','assets.versions','assets.group','assets.move','assets.dataset','assets.shared','assets.environment','assets.suite','assets.delete','assets.login','assets.import','assets.settings',
  'schedule.set','models.select','models.remove','capture.start','capture.finish','jobs.get','jobs.cancel','reports.list','reports.diagnose','reports.quality',
  'runs.preview','runs.start','runs.get','runs.stop','replay.list','replay.image','visual.image','visual.approve','drafts.generated',
  'runtime.status','runtime.ensure','runtime.progress','runtime.cancel','video.read','video.close',
];
const monitor = new Set(['reports.list','runs.get','runs.stop','video.close','detach']);
const signalGuard = (signal) => signal?.throwIfAborted();
const hash = (value) => createHash('sha256').update(value).digest('hex');
const runtimeRoot = fileURLToPath(new URL('../web-runtime/', import.meta.url));

// The trusted Worker owns this process, project scopes and approval tickets.
// Only declared product operations cross its private pipes. It never calls or
// extends Work's testing bridge and never accepts a path from the iframe.
export class WebService {
  constructor(home, options = {}) {
    this.home = home;
    this.binary = options.binary;
    this.pending = new Map(); this.reviews = new Map(); this.frames = new Map();
    this.scopes = new Set(); this.seq = 0; this.draining = false;
  }
  start() {
    if (this.child) return;
    const target = (process.platform === 'win32' ? 'windows' : process.platform) + '-' + (process.arch === 'x64' ? 'amd64' : process.arch);
    const binary = this.binary || join(runtimeRoot,target,process.platform === 'win32' ? 'workrunner.exe' : 'workrunner');
    if (!existsSync(binary)) throw Error('当前平台未随包提供网页执行器，请按文档从本插件源码构建对应平台。');
    if (process.platform !== 'win32') chmodSync(binary,0o700);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(MIDSCENE_|OPENAI_|NODE_OPTIONS$|NODE_PATH$|WORK_PLUGIN_)/i.test(key)));
    const child = spawn(binary,[this.home],{ env, windowsHide:true, stdio:['pipe','pipe','pipe'] });
    this.child = child;
    child.stderr.resume();
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > 20 * 1024 * 1024) { child.kill(); return; }
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0,end); buffer = buffer.slice(end+1);
        let value;
        try { value = JSON.parse(line); } catch { child.kill(); return; }
        if (!value || !Number.isSafeInteger(value.Seq) || value.Seq < 1 || typeof value.Error !== 'string') { child.kill(); return; }
        const item = this.pending.get(value.Seq);
        if (!item || item.child !== child) continue;
        this.pending.delete(value.Seq); item.cleanup();
        value.Error ? item.reject(Error(value.Error)) : item.resolve(value.Data);
      }
    });
    child.stdin.on('error', () => {});
    const failed = () => {
      if (this.child === child) { this.child = undefined; this.reviews.clear(); }
      child.stdout.destroy();
      for (const [id,item] of this.pending) { if (item.child !== child) continue; this.pending.delete(id); item.cleanup(); item.reject(Error('网页执行器已停止，请刷新并查询原运行记录。')); }

    };
    child.once('error',failed); child.once('exit',failed);
    this.closed = new Promise((done) => child.once('close',done));
  }
  raw(packet, signal) {
    signal?.throwIfAborted();
    if (this.draining) return Promise.reject(Error('测试服务正在停止。'));
    if (this.pending.size >= 48) return Promise.reject(Error('请求过多，请稍后重试。'));
    if (Buffer.byteLength(JSON.stringify(packet)) > 16 * 1024 * 1024) return Promise.reject(Error('请求内容过大，请拆分操作。'));
    this.start();
    if (packet.Method === 'testing.video.read') packet = { ...packet,Params:{ ...packet.Params,requestId:randomBytes(18).toString('base64url') } };
    const child = this.child;
    const Seq = ++this.seq;
    return new Promise((resolve,reject) => {
      const cancelVideo = () => {
        if (packet.Method === 'testing.video.read' && !this.draining && this.child === child)
          void this.raw({ ...packet,Method:'internal.video.cancel',Params:{ requestId:packet.Params.requestId } }).catch(() => {});
      };
      const cancel = () => {
        this.pending.delete(Seq); cleanup();
        cancelVideo();
        reject(signal?.reason || Error('请求已取消，请核对操作结果。'));
      };
      const timer = setTimeout(() => { this.pending.delete(Seq); cleanup(); cancelVideo(); reject(Error('执行器响应超时，请查询原请求。')); },60000).unref();
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort',cancel); };
      this.pending.set(Seq,{ resolve,reject,cleanup,child });
      signal?.addEventListener('abort',cancel,{ once:true });
      child.stdin.write(JSON.stringify({ ...packet,Seq })+'\n', (error) => {
        if (!error || !this.pending.delete(Seq)) return;
        cleanup(); reject(Error('网页执行器连接已关闭。'));
      });
    });
  }
  packet(project,panel) {
    const Scope = hash(project);
    const owner = JSON.stringify([panel.windowId || '',panel.instance || '',panel.view]);
    for (const [key,frame] of this.frames) if (frame.owner === owner && frame.Scope !== Scope) {
      this.frames.delete(key);
      void this.raw({ Scope:frame.Scope,Frame:frame.Frame,Kind:'web',Method:'internal.detach',Params:{} }).catch(() => {});
      for (const [ticket,row] of this.reviews) if (row.Frame === frame.Frame) this.reviews.delete(ticket);
    }
    const key = JSON.stringify([project,panel.windowId || '',panel.instance || '',panel.view]);
    if (!this.frames.has(key)) {
      if (this.frames.size >= 128) throw Error('打开的测试页面过多，请重新启用插件运行服务。');
      this.frames.set(key,{ owner,Scope,Frame:randomBytes(24).toString('base64url') });
    }
    this.scopes.add(Scope);
    return { Scope,Frame:this.frames.get(key).Frame,Kind:'web' };
  }
  async request(name,input,project,context) {
    signalGuard(context.signal);
    const { panel,signal } = context;
    input = structuredClone(input);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('测试参数无效。');
    if (panel.id !== 'trial' || !(panel.view === 'page' || panel.view === 'panel' && monitor.has(name))) throw Error('请在可见的测试整页中操作。');
    const base = this.packet(project,panel);
    for (const [ticket,row] of this.reviews) if (row.expires < Date.now()) this.reviews.delete(ticket);
    if (name === 'detach') {
      for (const [key,row] of this.frames) if (row.Frame === base.Frame) this.frames.delete(key);
      for (const [key,row] of this.reviews) if (row.Frame === base.Frame) this.reviews.delete(key);
      return this.raw({ ...base,Method:'internal.detach',Params:{} },signal);
    }
    // Use only the captured host workspace, never a scope or approval from UI input.
    if (name === 'review.cancel') { const review = this.reviews.get(input.ticket); if (review?.Frame === base.Frame) this.reviews.delete(input.ticket); return true; }
    let packet;
    if (name === 'review.confirm') {
      const review = this.reviews.get(input.ticket);
      this.reviews.delete(input.ticket);
      if (!review || review.Frame !== base.Frame || review.Scope !== base.Scope || review.expires < Date.now()) throw Error('确认已过期，请重新核对。');
      const fields = input.fields || {};
      const form = review.form;
      if (form === 'model') {
        if (review.Method !== 'testing.models.select' || !['baseURL','name','key','family','protocol'].every(k => typeof fields[k] === 'string')) throw Error('请补充完整模型配置。');
      } else if (form === 'login') {
        if (review.Method !== 'testing.assets.login' || typeof fields.username !== 'string' || typeof fields.password !== 'string') throw Error('请补充测试账号。');
      } else if (form) throw Error('当前确认表单不受支持。');
      packet = { ...base,Method:review.Method,Params:review.Params,Approved:true,...(form ? { Private:JSON.stringify(fields) } : {}) };
    } else {
      if (!webMethods.includes(name)) throw Error('未知网页测试操作。');
      packet = { ...base,Method:'testing.'+name,Params:input };
    }
    // Recurrence is checked only through an authorized visible regression page.
    // Reuse its existing polling cycle, with no host scheduler changes.
    if (name === 'reports.list' && panel.view === 'page') await this.raw({ ...base,Method:'internal.tick',Params:{} },signal);
    const value = await this.raw(packet,signal);
    signal?.throwIfAborted();
    if (![...this.frames.values()].some((row) => row.Frame === base.Frame)) throw Error('页面连接已变化，请重新核对。');
    if (value?.approval) {
      if (panel.view !== 'page') throw Error('请在整页确认操作。');
      for (const [key,row] of this.reviews) if (row.Frame === base.Frame || row.expires < Date.now()) this.reviews.delete(key);
      if (this.reviews.size >= 128) throw Error('待确认操作过多，请稍后重试。');
      const ticket = randomUUID();
      this.reviews.set(ticket,{ ...packet,Params:structuredClone(packet.Params),expires:Date.now()+180000,form:value.approval.form });
      return { review:{ ...value.approval,ticket } };
    }
    if (packet.Method === 'testing.assets.list') {
      delete value.flowSites;
      for (const provider of value.providers || []) { delete provider.keyName; delete provider.baseURL; delete provider.icon; }
      for (const timed of value.timed || []) delete timed.previewKey;
    }
    return value;
  }
  async activity() {
    if (!this.child || this.draining) return 0;
    const value = await this.raw({ Method:'internal.status',Params:{} }).catch(() => ({ active:1 }));
    return Number.isSafeInteger(value?.active) ? Math.max(0,value.active) : 1;
  }
  async stop() {
    this.reviews.clear(); this.frames.clear(); this.scopes.clear();
    if (!this.child) { this.draining = true; return; }
    const child = this.child;
    this.draining = true;
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'),8000).unref();
    try { await this.closed; } finally { clearTimeout(timer); }
  }
}
