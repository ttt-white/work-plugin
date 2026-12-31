import { WebService, webMethods } from './native/web-service.mjs';
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { constants, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { choices, customModel, resolveChoice } from './native/models.mjs';
import { digest, engine, startInstall } from './native/runtime.mjs';
import { read, Runs, validateTask, write } from './native/runs.mjs';
import { Playback } from './native/video.mjs';

const videoPolicies = new Set(['off', 'all', 'failed']);
const methods = ['access', 'runtime.status', 'runtime.ensure', 'runtime.progress', 'runtime.cancel',
  'models.list', 'models.select', 'models.custom', 'video.set', 'assets.list', 'assets.save', 'assets.export',
  'runs.preview', 'runs.start', 'runs.get', 'runs.stop', 'reports.list', 'drafts.generated', 'replay.list', 'replay.image',
  'video.read', 'video.close', 'video.export'];
const sidebar = new Set(['access','runs.get','runs.stop']);
function projectState(root, id, runtime) {
  const dir = join(root, 'projects', digest(id));
  mkdirSync(dir, { recursive:true, mode:0o700 });
  const file = join(dir, 'library.json');
  const library = read(file, { revision:randomUUID(), cases:[], video:'off', work:'' });
  const runs = new Runs(dir, runtime);
  const manual = new Map();
  let selected = library.work ? 'host:' + library.work : '';
  function update(revision, changes) {
    if (library.revision !== revision) throw Error('测试库已变更，请刷新运行环境后重试。');
    const next = { ...library, ...changes, revision:randomUUID() };
    if (Buffer.byteLength(JSON.stringify(next)) > 680 * 1024) throw Error('测试库已满，请导出文件保存。');
    write(file, next);
    Object.assign(library, next);
  }
  return {
    runs, library, update,
    list() {
      const providers = [...manual].map(([id, model]) => ({ id:id.split(':')[0], models:[{ id:model.model }] }));
      if (library.work) providers.unshift({ id:'host', work:library.work, models:[{ id:library.work }] });
      return { revision:library.revision, cases:library.cases, selected, video:library.video, providers };
    },
    custom(query) {
      const model = customModel(query);
      update(query.revision, { work:'' });
      selected = randomUUID() + ':' + model.model;
      manual.set(selected, model);
      return true;
    },
    select(query, rows) {
      const ref = query.id === 'host:' + library.work ? library.work : query.id;
      const work = ref.startsWith('work/') ? ref : '';
      if (work) resolveChoice(rows, work);
      else if (!manual.has(ref)) throw Error('请重新配置自定义模型。');
      update(query.revision, { work });
      selected = work ? 'host:' + work : ref;
      return true;
    },
    resolve(rows) {
      if (!library.work) return manual.get(selected);
      return { ...resolveChoice(rows, library.work), ref:library.work };
    },
  };
}
function saveAsset(project, query) {
  const { name, mode, url, steps, expected, script, yaml } = query.case;
  validateTask(query.case);
  if (!['script','yaml'].includes(mode) || typeof name !== 'string' || !name.trim() ||
      typeof query.case[mode] !== 'string' || !query.case[mode].trim()) throw Error('请先补充用例。');
  const asset = { id:randomUUID(), name, mode, url, steps, expected, script:mode === 'script' ? script : '', yaml:mode === 'yaml' ? yaml : '' };
  project.update(query.revision, { cases:[asset, ...project.library.cases] });
  return asset;
}
async function exportFile(work, query, runs, video, signal) {
  const list = await work.host.call('directory.list');
  signal.throwIfAborted();
  const directory = list.find((item) => item.id === query.directoryId && item.available);
  if (!directory) throw Error('请重新选择可用的导出目录。');
  let file, name;
  if (video) {
    const record = runs.row(query);
    if (!record.videoMs) throw Error('本次未保留录屏。');
    file = runs.file(record, 'recording.webm');
    name = 'trial-' + record.run.runId.slice(0,12) + '.webm';
  } else {
    name = query.name;
    if (typeof name !== 'string' || name !== basename(name) || /[\\/:*?"<>|\p{Cc}]/u.test(name) ||
        !/^[^.].*\.(?:spec\.ts|yaml)$/.test(name) || typeof query.text !== 'string') throw Error('导出文件名无效。');
  }
  const dest = join(directory.path, name);
  try {
    if (video) copyFileSync(file, dest, constants.COPYFILE_EXCL);
    else writeFileSync(dest, query.text, { flag:'wx', mode:0o600 });
  } catch (error) {
    throw Error(error.code === 'EEXIST' ? '同名文件已存在，请更换导出目录。' : '导出失败，请检查目录权限和可用空间。');
  }
  return { saved:true, name };
}

export function activate(work) {
  const { service } = work;
  if (!service?.dataDirectory) throw Error('请在 Work 中启用并信任本机运行服务。');
  const projects = new Map();
  let web;
  let runtime, player, job, draining = !!service.draining;
  const active = () => [...projects.values()].filter((project) => project.runs.current).length + Number(job?.job.status === 'running');
  service.status(async () => ({ active:active() + (await web?.activity() || 0) }));
  service.onDrain(async () => {
    draining = true;
    player?.dispose();
    await web?.stop();
    job?.cancel();
    const pending = [job?.finished];
    for (const project of projects.values()) {
      project.runs.cancel?.();
      pending.push(project.runs.finished);
    }
    await Promise.allSettled(pending);
    projects.clear();
  });
  const catalog = async () => choices(await work.host.call('execution.catalog'));
  async function handle(name, input, { panel, signal }) {
    if (draining || panel.id !== 'trial' || !(panel.view === 'page' || (panel.view === 'panel' && sidebar.has(name))))
      throw Error('请在可见的试跑整页中操作。');
    if (!work.grantedCapabilities.includes('storage:own')) throw Error('请允许插件使用私有存储。');
    // Only the host can identify the requesting workspace. The returned scope
    // is captured here and no host connection is used by a detached run.
    const context = await work.host.call('workspace.readContext');
    const id = context?.workspaceId;
    if (!id) throw Error('请先打开本机 Work 项目。');
    const q = input ?? {};
    if (q.workspaceId && q.workspaceId !== id) throw Error('项目已变更，请重新核对。');
    signal.throwIfAborted();
    if (name === 'access') return { supported:true, granted:true };
    runtime ??= engine();
    if (!projects.has(id)) projects.set(id, projectState(service.dataDirectory, id, runtime));
    const project = projects.get(id);
    const { library, runs } = project;
    const owner = id + '/' + (panel.windowId ?? '') + '/' + (panel.instance ?? '');
    async function model() {
      const rows = library.work ? await catalog() : [];
      signal.throwIfAborted();
      if (draining) throw Error('服务已停止，请重新核对。');
      return project.resolve(rows);
    }
    switch (name) {
      case 'runtime.status': return runtime.status();
      case 'runtime.ensure': {
        if (job?.job.status === 'running') throw Error('正在准备运行组件，请等待当前任务完成。');
        job = startInstall(runtime, q.component, () => {});
        project.job = job;
        return job.job;
      }
      case 'runtime.progress':
      case 'runtime.cancel': {
        if (!project.job || project.job.job.id !== q.id) return { id:q.id, status:'failed', error:'准备任务已中断，请刷新状态。' };
        if (name === 'runtime.cancel') project.job.cancel();
        return project.job.job;
      }
      case 'models.list': return catalog();
      case 'models.select': {
        const rows = q.id.startsWith('work/') || q.id.startsWith('host:') ? await catalog() : [];
        signal.throwIfAborted();
        return project.select(q, rows);
      }
      case 'models.custom': return project.custom(q);
      case 'video.set': {
        if (!videoPolicies.has(q.video)) throw Error('录屏方式无效。');
        project.update(q.revision, { video:q.video });
        return true;
      }
      case 'assets.list': return project.list();
      case 'assets.save': return saveAsset(project, q);
      case 'assets.export': return exportFile(work, q, runs, false, signal);
      case 'reports.list': return runs.reports(q);
      case 'runs.preview': {
        const choice = q.request.trial.script ? null : await model();
        return runs.preview(q.request, library, choice?.ref || choice?.model, owner);
      }
      case 'runs.start': {
        const preview = runs.previews.get(q.previewId);
        const choice = preview?.model ? await model() : undefined;
        return runs.start(q, library, choice, owner, () => {});
      }
      case 'runs.get': return runs.lookup(q).run;
      case 'runs.stop': {
        const record = runs.lookup({ runId:q.runId });
        if (record === runs.current) runs.cancel();
        return { status:record.run.status };
      }
      case 'drafts.generated': {
        const record = runs.row(q);
        if (!record.generated) throw Error('尚未生成脚本。');
        return { runId:q.runId, rowId:q.rowId, script:record.generated };
      }
      case 'replay.list': {
        const { items, videoStarted, run } = runs.row(q);
        const start = Number(q.cursor) || 0;
        const page = items.slice(start, start + Math.min(100, Number(q.size) || 50));
        const next = start + page.length;
        return { items:page, total:items.length, nextCursor:next < items.length ? next : null, videoStarted, error:run.error };
      }
      case 'replay.image': {
        const record = runs.row(q);
        const frame = record.items.find((item) => item.seq === q.seq && item.image);
        if (!frame) throw Error('截图不可用。');
        const bytes = readFileSync(runs.file(record, frame.seq + '.jpg'));
        const offset = q.offset ?? 0;
        if (!Number.isSafeInteger(offset) || offset < 0 || offset >= bytes.length) throw Error('截图位置无效。');
        const end = Math.min(bytes.length, offset + 192 * 1024);
        return { data:bytes.subarray(offset, end).toString('base64'), next:end < bytes.length ? end : null };
      }
      case 'video.read': {
        const record = runs.row(q);
        player ??= new Playback(runtime.decoder());
        return player.read(owner, runs.file(record, 'recording.webm'), record.videoMs, q, signal);
      }
      case 'video.close': player?.close(owner, q.token); return true;
      case 'video.export': return exportFile(work, q, runs, true, signal);
    }
  }
  for (const name of [...webMethods,'review.confirm','review.cancel','detach']) work.panels.handle('web.'+name, async (input,context) => {
    if (draining || !work.grantedCapabilities.includes('storage:own')) throw Error('请允许插件使用私有存储并信任运行服务。');
    const workspace = await work.host.call('workspace.readContext');
    context.signal.throwIfAborted();
    if (!workspace?.workspaceId) throw Error('请先打开 Work 项目。');
    web ??= new WebService(join(service.dataDirectory,'web'));
    return web.request(name,input || {},workspace.workspaceId,context);
  });
  for (const name of methods) work.panels.handle('trial.' + name, (input, context) => handle(name, input, context));
}
