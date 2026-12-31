import type { ScreenshotPolicy } from '../shared/evidence-policy.tsx';
import type { JSONValue, PanelAPI } from '../../src/sdk.ts';
import type { ReplayClient, ReplayPage, RowRef } from '../shared/contracts/replay.ts';
import { checkedImage, statusText } from '../shared/replay/timeline.ts';
import type { Asset, Browser, Launch } from './trial.ts';
import { urlOK } from './trial.ts';

export type RunSummary = {
  runId: string;
  name: string;
  status: string;
  browser: Browser;
  model?: string;
  started: number;
  duration?: number;
  last?: string;
  tokens?: number;
  total?: number;
};
export type Row = {
  rowId: string;
  status: string;
  mode: 'ai' | 'script';
  index: number;
  category?: string;
  tokens?: number;
  replans?: number;
  hasVideo?: boolean;
};
export type Run = RunSummary & { rows: Row[]; error?: string };
export type Preview = {
  previewId: string;
  total: number;
  script: boolean;
  video?: string;
  screenshotPolicy: ScreenshotPolicy;
  plan: {
    screenshotPolicy: ScreenshotPolicy;
    browser: Browser;
    workers: number;
    model?: string;
    modelIssue?: string;
    environment?: string;
    replanningLimit?: number;
    cases: {
      url: string;
      mode: 'ai' | 'script';
      version: string;
      usesAI: boolean;
      login?: boolean;
      issue?: string;
    }[];
  };
};
export type WorkChoice = { id: string; label: string; agent: string; model: string; efforts: string[] };
export function workSelection(ref = '', models?: WorkChoice[]) {
  const [id = '', effort] = ref.split('#effort=');
  const chosen = models?.find((m) => m.id === id);
  return { id, effort, chosen, valid: !!chosen && (!effort || chosen.efforts.includes(effort)) };
}
export const workRef = (id: string, effort?: string) => effort && effort !== 'default' ? id + '#effort=' + effort : id;
const effortNames: Record<string, string> = {
  off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大',
};
export const effortLabel = (effort?: string) => '推理强度 ' + (effort ? effortNames[effort] ?? effort : '默认');
export function workLabel(ref: string, models?: WorkChoice[]) {
  const { effort, chosen } = workSelection(ref, models);
  // A manually entered model ID can also include "work/" or "#effort=".
  if (!chosen || workRef(chosen.id, effort) !== ref) return ref;
  return effort ? chosen.label + ' · ' + effortLabel(effort) : chosen.label;
}
export type CustomModel = { model: string; family: string; baseURL: string; key: string };
export type VideoBatch = { token: string; total: number; done: boolean; parts: { time: number; complete: boolean; data: string }[] };
export type ModelChoice = { id: string; label: string; work?: string };
export const videoOptions = {
  off: '关闭',
  all: '全部保留',
  failed: '仅保留失败',
};
export type VideoPolicy = keyof typeof videoOptions;
export const isVideoPolicy = (v: unknown): v is VideoPolicy => typeof v === 'string' && Object.hasOwn(videoOptions, v);
export type Library = {
  revision: string;
  cases: Asset[];
  models: ModelChoice[];
  selected: string;
  video?: VideoPolicy;
};
export type Runtime = {
  tools: boolean;
  components?: { id: string; name: string; minimumVersion: string; version: string; path: string; source: 'local' | 'shared'; status: 'ready' | 'missing' | 'update' }[];
  node?: number | string;
  nodeVersion?: string;
  playwright?: string;
  midscene?: string;
  browsers?: Record<string, boolean>;
};
export type Job = {
  id: string;
  component: string;
  stage?: string;
  status: string;
  progress?: number;
  error?: string;
};
export const defaultLibrary = (): Library => ({
  revision: '',
  cases: [],
  models: [],
  selected: '',
});
export function modelName(library: Library, models?: WorkChoice[]) {
  const selected = library.models.find((m) => m.id === library.selected);
  if (selected?.work) return workLabel(selected.work, models);
  return selected?.label || (library.selected && library.selected !== 'env' ? library.selected : '未配置');
}
export const id = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join('');
export const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
export const upgrade = '本机运行服务未连接。请在插件详情中启用并信任 AI 测试助手。';
export const grantTrial =
  '请在插件权限中允许读取项目和使用私有存储，并信任本机运行服务。';
export const message = (err: unknown) =>
  err instanceof Error ? err.message : typeof err === 'string' ? err : '未能完成操作，请重试。';
export const cancelled = (err: unknown) => /取消|cancell?ed|拒绝|denied|已撤销|预览已失效/i.test(message(err));
// A lost reply is ambiguous and must be reconciled by requestId. These replies
// explicitly reject the launch before a task can be created.
export const launchRejected = (err: unknown) =>
  cancelled(err) ||
  /RUNTIME_(?:MISSING|BUSY)|Work 模型不可用|未获|无权|未授权|请在可见|请先|权限|已变更|已更改|请重新(?:核对|预览)|预览.*失效|本次请求无效|请在 Work 中确认操作/.test(
    message(err),
  );
export const getComponent = (browser: Browser) => (browser === 'headed' ? 'chromium' : 'chromium-headless-shell');
export function nextComponent(runtime: Runtime | undefined, browser: Browser, video?: VideoPolicy, playback = false) {
  const key = getComponent(browser);
  if (!runtime) return '';
  if (!runtime.playwright || runtime.components?.some((item) => item.id === 'playwright' && item.status !== 'ready')) return 'playwright';
  if (!runtime.midscene || runtime.components?.some((item) => item.id === 'midscene' && item.status !== 'ready')) return 'midscene';
  const available = runtime.browsers;
  if (!available?.[key] && !(available?.chrome || available?.msedge || (browser === 'headless' && available?.chromium)))
    return key;
  return (playback || (video && video !== 'off')) && !available.recording ? key : '';
}
export function failureSummary(run: Run, step?: number) {
  const row = run.rows[0];
  const category = [
    '断言失败',
    '断言',
    '规划上限',
    '超时',
    '页面加载',
    '定位失败',
    '定位',
    '脚本',
    '浏览器',
    '模型',
    '网络',
    '执行失败',
  ].find((kind) => row?.category?.includes(kind));
  // Only known labels and numbers cross into a chat draft. Never include free text from the page, model or script.
  return [
    row?.mode === 'script' ? 'Playwright 脚本复跑' : 'AI 网页试跑',
    '结果 · ' + statusText(run.status),
    '浏览器 · Chromium ' + (run.browser === 'headed' ? '可视化' : '无头'),
    '类别 · ' + (category || '未分类'),
    step && Number.isSafeInteger(step) ? '失败位置 · 第 ' + step + ' 步' : '',
    run.duration && Number.isFinite(run.duration) ? '耗时 · ' + run.duration + ' ms' : '',
  ]
    .filter(Boolean)
    .join('\n');
}
export function parseAsset(input: Asset): Asset | null {
  if (
    !input ||
    !input.id ||
    !['script', 'yaml'].includes(input.mode) ||
    !urlOK(input.url) ||
    ![input.name, input.steps, input.expected, input.id, input[input.mode]].every((t) => typeof t === 'string')
  )
    return null;
  return {
    id: input.id,
    name: input.name,
    mode: input.mode,
    steps: input.steps,
    expected: input.expected,
    url: input.url,
    script: input.mode === 'script' ? input.script : '',
    yaml: input.mode === 'yaml' ? input.yaml : '',
  };
}
export function checkPreview(p: Preview, request: Launch) {
  const row = p?.plan?.cases?.[0];
  const script = !!request.trial.script;
  if (
    !p?.previewId ||
    !row?.version ||
    p.total !== 1 ||
    p.plan.cases.length !== 1 ||
    p.plan.workers !== 1 ||
    p.plan.browser !== request.browser ||
    row.url !== request.trial.url ||
    row.login ||
    row.usesAI !== !script ||
    row.mode !== (script ? 'script' : 'ai') ||
    p.script !== script ||
    p.screenshotPolicy !== request.screenshotPolicy ||
    p.plan.screenshotPolicy !== request.screenshotPolicy ||
    (request.trial.replanningLimit !== undefined && p.plan.replanningLimit !== request.trial.replanningLimit)
  )
    throw Error('执行预览与本次输入不一致，已阻止运行。请重新核对。');
  if (row.issue) throw Error(row.issue);
  if (!script && p.plan.modelIssue) throw Error(p.plan.modelIssue);
  if (!script && !p.plan.model?.trim()) throw Error('预览中未指定测试模型，请检查运行环境。');
  return p;
}
export function checkRun(run: Run, expected?: string) {
  if (
    typeof run?.runId !== 'string' ||
    !run.runId ||
    (expected && run.runId !== expected) ||
    typeof run.status !== 'string' ||
    !run.status ||
    !['headed', 'headless'].includes(run.browser) ||
    !Array.isArray(run.rows) ||
    run.rows.length > 1 ||
    (run.total != null && run.total > 1) ||
    (run.rows.length && (!run.rows[0]?.rowId || !['ai', 'script'].includes(run.rows[0].mode) || (run.rows[0].index ?? 0) !== 0))
  )
    throw Error('批次信息不完整或不符，请重新同步。');
  // Keep the project cache small. A report can include unrelated captures,
  // profiles and visual diagnostics that should never be copied to a draft.
  const { runId, status, browser, started, duration, model, tokens, last, error } = run;
  return {
    runId,
    status,
    browser,
    started,
    duration,
    model,
    tokens,
    last,
    error,
    name: run.name || '网页试跑',
    rows: run.rows.map(({ rowId, index, mode, status, category, replans, tokens, hasVideo }) => ({
      rowId,
      index,
      mode,
      status,
      category,
      replans,
      tokens,
      hasVideo,
    })),
  };
}

/** Route trial requests to this plugin’s worker. Work supplies the workspace and directory IDs. */
export function trialClient(work: PanelAPI, visible = () => true, blocked = () => '') {
  const has = (name: string) => {
    if (!name.startsWith('trial.')) return work.host.has(name);
    if (name.endsWith('.export') && (!work.host.has('directory.select') || !work.host.has('directory.list'))) return false;
    return work.host.has('plugin.request') && (name === 'trial.access' || !blocked());
  };
  const call = async <T>(method: string, args?: unknown, signal?: AbortSignal): Promise<T> => {
    if (!visible()) throw Error('页面已隐藏，返回后请重新核对。');
    if (!has(method)) throw Error(method.startsWith('trial.') ? blocked() || upgrade : '请在插件详情中启用相关功能并授权。');
    if (args && bytes(JSON.stringify(args)) > 128 * 1024) throw Error('内容超过 Work 单次请求上限，请缩短后再试。');
    const result = method.startsWith('trial.')
      ? await work.plugin.request(method, args as JSONValue, { signal })
      : await work.host.call(method, args as JSONValue);
    if (result && typeof result === 'object' && 'approval' in result) throw Error('请先在 Work 中确认操作。');
    if (
      result &&
      typeof result === 'object' &&
      (('cancelled' in result && result.cancelled) || ('canceled' in result && result.canceled))
    )
      throw Error('已取消操作。');
    return result as T;
  };
  const media: ReplayClient = {
    list: (q) => call<ReplayPage>('trial.replay.list', q),
    image: async (q) => {
      let offset = 0;
      let encoded = '';
      while (true) {
        const result = await call<{ data: string; next: number | null }>('trial.replay.image', { ...q, offset });
        encoded += result.data;
        if (result.next == null) return checkedImage('data:image/jpeg;base64,' + encoded);
        if (!Number.isSafeInteger(result.next) || result.next <= offset || encoded.length > 16 * 1024 * 1024) throw Error('截图分片无效。');
        offset = result.next;
      }
    },
  };
  return {
    work,
    has,
    media,
    async accessIssue() {
      if (!has('trial.access')) return '';
      const status = await call<{ supported: boolean; granted: boolean }>('trial.access');
      if (!status?.supported) return '本机运行组件尚未就绪，请刷新运行环境。';
      return status.granted ? '' : grantTrial;
    },

    supportsRuns: () => ['preview', 'start', 'get', 'stop'].every((key) => has('trial.runs.' + key)),
    workspace: () => call<{ workspaceId: string; displayName: string } | null>('workspace.readContext'),
    runtime: () => call<Runtime>('trial.runtime.status', {}),
    ensure: (component: string) => call<Job>('trial.runtime.ensure', { component }),
    progress: (id: string) => call<Job>('trial.runtime.progress', { id }),
    cancelInstall: (id: string) => call('trial.runtime.cancel', { id }),
    async workModels(refresh = false): Promise<WorkChoice[]> {
      if (refresh) await call('model.list', { refresh: true });
      const rows = await call<WorkChoice[]>('trial.models.list', {});
      if (!Array.isArray(rows)) throw Error('无法读取 Work 模型列表，请刷新状态。');
      const unique = new Map<string, WorkChoice>();
      for (const row of rows) {
        if (!row || typeof row.id !== 'string' || !row.id.startsWith('work/') || row.id.includes('#')) continue;
        const { id, label, agent, model, efforts } = row;
        if (![label, agent, model].every((v) => typeof v === 'string' && v.trim())) continue;
        unique.set(id, { id, label, agent, model, efforts: Array.isArray(efforts) ? efforts.filter((v) => typeof v === 'string') : [] });
      }
      return [...unique.values()];
    },
    model: (revision: string, id: string) => call('trial.models.select', { revision, id }),
    custom: (revision: string, model: CustomModel) => call('trial.models.custom', { revision, ...model }),
    videoRead: (ref: RowRef, offsetMs: number, token: string | undefined, signal: AbortSignal) =>
      call<VideoBatch>('trial.video.read', { ...ref, offsetMs, token }, signal),
    videoClose: (token: string) => work.plugin.request('trial.video.close', { token }).catch(() => {}),
    videoExport: (ref: RowRef, directoryId: string) => call<{ saved: boolean; name: string }>('trial.video.export', { ...ref, directoryId }),
    setVideo: (revision: string, video: VideoPolicy) => call('trial.video.set', { revision, video }),
    async library(): Promise<Library> {
      const value = await call<{
        revision: string;
        cases?: Asset[];
        providers?: { id: string; work?: string; models: { id: string }[] }[];
        selected?: string;
        video?: string;
      }>('trial.assets.list', {});
      if (!value?.revision) throw Error('未能读取测试库版本，请重新刷新。');
      return {
        revision: value.revision,
        cases: (value.cases ?? []).map(parseAsset).filter((a): a is Asset => !!a),
        models: (value.providers ?? []).flatMap((p) =>
          (p.models ?? []).map((m) => ({ id: p.id + ':' + m.id, label: m.id, work: p.work })),
        ),
        selected: value.selected ?? '',
        video: isVideoPolicy(value.video) ? value.video : undefined,
      };
    },
    async preview(request: Launch) {
      return checkPreview(await call<Preview>('trial.runs.preview', { kind: 'trial', request }), request);
    },
    async start(previewId: string, requestId: string) {
      const result = await call<{ runId: string }>('trial.runs.start', {
        previewId,
        requestId,
      });
      if (!result?.runId) throw Error('尚未收到批次号，请查询原请求。');
      return result.runId;
    },
    async get(query: { runId: string } | { requestId: string }) {
      return checkRun(await call<Run>('trial.runs.get', query), 'runId' in query ? query.runId : undefined);
    },
    stop: (runId: string) => call('trial.runs.stop', { runId }),
    reports: (cursor = 0) =>
      call<{ items: RunSummary[]; total: number }>('trial.reports.list', {
        cursor,
        size: 50,
      }),
    async generated(ref: RowRef) {
      const result = await call<string | { script: string; runId?: string; rowId?: string }>('trial.drafts.generated', ref);
      if (
        typeof result === 'object' &&
        ((result.runId && ref.runId !== result.runId) || (result.rowId && ref.rowId !== result.rowId))
      )
        throw Error('脚本来源与当前试跑不符。');
      const text = typeof result === 'string' ? result : result?.script;
      if (!text?.trim()) throw Error('未找到脚本草稿。');
      return text;
    },
    save: (revision: string, asset: Asset) =>
      call<Asset>('trial.assets.save', {
        revision,
        case: { ...asset, id: '' },
      }),
    export: (file: { name: string; kind: string; text: string }, directoryId: string) =>
      call<{ saved: boolean } | boolean>('trial.assets.export', { ...file, directoryId }),
    async selection(project: string) {
      const result = await call<string | { text: string; workspaceId?: string; expired?: boolean }>(
        'testing.drafts.importSelection',
        { kind: 'trial' },
      );
      if (typeof result === 'string') return result;
      if (!result?.text || result.expired || (result.workspaceId && result.workspaceId !== project))
        throw Error('所选消息不属于当前项目或已失效，请重新选择。');
      return result.text;
    },
    canOpenTask: () => has('work.openTask') || has('task.openDraft'),
    task: (input: string) =>
      has('work.openTask')
        ? call('work.openTask', {
            command: 'diagnose',
            input,
            destination: 'workbench',
          })
        : call('task.openDraft', { taskId: 'diagnose', input }),
    openPage: () => call('work.openPage'),
  };
}
export type Client = ReturnType<typeof trialClient>;
