import type { JSONValue, PanelAPI } from '../src/sdk.ts';
import { actions, byteSize, restore, template, verbs, type Action, type Control, type Step, type Template } from './plan.ts';

export type Support = { platform: string; version: string; supported: boolean; authorized: boolean; granted: boolean };
export type Selection = { sessionId: string; app: string };
export type View = { window: string; controls: Control[]; truncated: boolean };
export type Preview = { previewId: string; expires: number };
export type Scheme = { id: string; name: string; revision: number; updated: number; steps: Template[] };
export const states = {
  queued: '排队中',
  running: '执行中',
  stopping: '停止中',
  passed: '已通过',
  failed: '失败',
  stopped: '已停止',
  unknown: '结果待核对',
  skipped: '已跳过',
  pending: '等待中',
} as const;
export type State = keyof typeof states;
export const reasons: Record<string, string> = {
  changed: '应用或窗口已变化，请重新选择',
  control: '控件已变化，请重新读取',
  missing: '等待后仍未找到匹配控件',
  ambiguous: '匹配到多个控件',
  truncated: '窗口控件未读取完整',
  denied: '辅助功能或项目授权已撤销',
  timeout: '读取窗口超时',
  stopped: '已停止本次运行',
  hidden: '页面已隐藏或项目已切换',
  boundary: '滚动条已到边界',
  unconfirmed: '应用没有确认操作，请手动核对，未重复发送',
  previous: '前序步骤未完成',
  revision: '方案版本已变化，请重新载入并核对',
  offline: '调度服务已断开，后续操作已停止',
  interrupted: '运行中断，请手动核对',
};
export type Row = { rowId: string; seq: number; line: number; action: Action; status: State; duration: number; category: string };
export type Run = {
  runId: string;
  status: State;
  started: number;
  duration: number;
  total: number;
  current: number;
  revision?: number;
  modified?: boolean;
  rows: Row[];
  unsaved?: boolean;
};
export const isActive = (run?: Run | null) => !!run && ['running', 'queued', 'stopping'].includes(run.status);
export const upgrade = '当前 Work 暂不支持窗口测试，请升级后刷新。仍可编辑步骤。';
const invalid = 'Work 返回的数据不完整，请刷新后重试';
const unsafeResponse = () => {
  throw Error(invalid);
};
const token = (x: unknown): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x);
const natural = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const state = (s: unknown): s is State => typeof s === 'string' && Object.hasOwn(states, s);
const nonce = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');

export function normalizeRun(raw: Run): Run {
  if (
    !raw ||
    !token(raw.runId) ||
    !state(raw.status) ||
    !natural(raw.total) ||
    raw.total > 40 ||
    !natural(raw.current) ||
    raw.current > raw.total ||
    !natural(raw.started) ||
    !natural(raw.duration)
  )
    return unsafeResponse();
  const rows = new Map<number, Row>();
  for (const row of raw.rows ?? []) {
    if (
      !token(row.rowId) ||
      !natural(row.seq) ||
      row.seq < 1 ||
      row.seq > raw.total ||
      !natural(row.line) ||
      !row.line ||
      !state(row.status) ||
      !Object.hasOwn(verbs, row.action) ||
      !natural(row.duration)
    )
      return unsafeResponse();
    // Never spread a raw response onto a history card. A title, error or
    // control description can contain text from the application being tested.
    rows.set(row.seq, {
      rowId: row.rowId,
      seq: row.seq,
      line: row.line,
      action: row.action,
      status: row.status,
      duration: row.duration,
      category: Object.hasOwn(reasons, row.category) ? row.category : '',
    });
  }
  return {
    runId: raw.runId,
    status: raw.status,
    started: raw.started,
    duration: raw.duration,
    total: raw.total,
    current: raw.current,
    revision: natural(raw.revision) ? raw.revision : 0,
    modified: raw.modified === true,
    rows: [...rows.values()].sort((a, b) => a.seq - b.seq),
    unsaved: raw.unsaved === true,
  };
}

function validTitle(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value &&
    value.trim() === value &&
    Array.from(value).length <= 80 &&
    !/[「」\p{Cc}\p{Cf}\p{Cs}\u2028\u2029\uFFFD]/u.test(value)
  );
}
export function validateScheme(value: Scheme): Scheme {
  if (
    !value ||
    !token(value.id) ||
    !validTitle(value.name) ||
    !natural(value.revision) ||
    !value.revision ||
    !natural(value.updated)
  )
    return unsafeResponse();
  restore(value.steps);
  return {
    id: value.id,
    name: value.name,
    revision: value.revision,
    updated: value.updated,
    steps: value.steps.map(({ action, name }) => ({ action, name })),
  };
}
export function message(error: unknown) {
  const text = error instanceof Error ? error.message : '';
  if (/timed out|timeout/i.test(text)) return 'Work 回复超时，请刷新状态核对';
  if (/过期|失效/.test(text)) return '本次授权或预览已失效，请重新选择窗口并核对';
  if (/辅助功能/.test(text)) return '请核对 Work 的本机测试项目权限和 macOS 辅助功能授权，再刷新状态';
  if (/权限|授权|未允许/.test(text)) return '请在 Work 的插件权限中统一授权全部 Work 项目，再刷新状态';
  if (/cancel|取消/i.test(text)) return '已取消操作';
  if (text && text.length <= 180 && !/[\r\n]/.test(text)) return text;
  return '暂时无法完成，请刷新后重试';
}

const required = [
  'testing.desktop.status',
  'testing.desktop.select',
  'testing.desktop.read',
  'testing.desktop.close',
  'testing.runs.preview',
  'testing.runs.start',
  'testing.runs.get',
  'testing.runs.stop',
];
export function desktopClient(work: PanelAPI) {
  const has = (name: string) => work.host.has(name);
  const call = async <T>(name: string, args: Record<string, JSONValue> = {}): Promise<T> => {
    if (!has(name)) throw Error(upgrade);
    const data = { kind: 'desktop', ...args };
    if (byteSize(JSON.stringify(data)) > 128 * 1024) throw Error('请求超过 128 KiB，请拆分步骤或缩短填写内容');
    return (await work.host.call(name, data)) as T;
  };
  const get = async (args: { runId?: string; requestId?: string; current?: boolean }): Promise<Run | null> => {
    const raw = await call<Run | null>('testing.runs.get', args);
    return raw ? normalizeRun(raw) : null;
  };
  async function storageKey() {
    if (!has('workspace.readContext') || !has('storage.get')) throw Error('请在 Work 的本机项目中打开方案库');
    const project = await work.host.call('workspace.readContext');
    if (!project?.workspaceId) throw Error('请先在 Work 中选择本机项目');
    const key = 'desktop.plans.v1.' + project.workspaceId;
    if (byteSize(key) > 128 || key.includes('\0')) throw Error('无法验证当前项目');
    return key;
  }
  async function localSchemes(key: string) {
    const saved = await work.storage.get(key);
    if (saved == null) return [];
    if (!Array.isArray(saved)) return unsafeResponse();
    return (saved as Scheme[]).map(validateScheme);
  }
  // Old hosts have no project asset bridge. Keep explicit saves isolated by
  // host-provided identity, never falling back to a global or localStorage key.
  const assets = () => has('testing.assets.list') && has('testing.assets.save');
  return {
    has,
    supported: () => required.every(has),
    async status() {
      const s = await call<Support>('testing.desktop.status');
      if (
        !s ||
        typeof s.platform !== 'string' ||
        typeof s.version !== 'string' ||
        [s.supported, s.granted, s.authorized].some((v) => typeof v !== 'boolean')
      )
        return unsafeResponse();
      return s;
    },
    async select() {
      const s = await call<Selection | null>('testing.desktop.select');
      if (s !== null && (!s || !token(s.sessionId) || !s.app || typeof s.app !== 'string')) return unsafeResponse();
      return s;
    },
    async read(sessionId: string): Promise<View> {
      const view: View = { controls: [], truncated: false, window: '' };
      let cursor = 0;
      do {
        const part = await call<View & { next?: number }>('testing.desktop.read', { sessionId, cursor });
        if (
          typeof part.window !== 'string' ||
          typeof part.truncated !== 'boolean' ||
          !Array.isArray(part.controls) ||
          (cursor && part.window !== view.window) ||
          part.controls.length > 240 - cursor
        )
          return unsafeResponse();
        view.window = part.window;
        view.truncated ||= part.truncated;
        for (const c of part.controls) {
          if (!c || typeof c.name !== 'string' || typeof c.role !== 'string' || !Object.hasOwn(actions, c.kind))
            return unsafeResponse();
          view.controls.push({ name: c.name, role: c.role, kind: c.kind });
        }
        if (part.next !== undefined && !natural(part.next)) return unsafeResponse();
        if (part.next && (part.next !== view.controls.length || part.next <= cursor || part.next >= 240)) return unsafeResponse();
        cursor = part.next ?? 0;
      } while (cursor);
      return view;
    },
    close: (sessionId: string) => call('testing.desktop.close', { sessionId }),
    async preview(sessionId: string, steps: Step[], scheme?: Scheme) {
      const result = await call<Preview>('testing.runs.preview', {
        sessionId,
        steps,
        planId: scheme?.id ?? '',
        version: scheme?.revision ?? 0,
      });
      if (!token(result?.previewId) || !natural(result.expires)) return unsafeResponse();
      return result;
    },
    async start(previewId: string, requestId: string) {
      const value = await call<{ runId: string }>('testing.runs.start', { previewId, requestId });
      if (!token(value?.runId)) return unsafeResponse();
      return value.runId;
    },
    requestId: nonce,
    get,
    stop: (runId: string) => call('testing.runs.stop', { runId }),
    async history(cursor = 0) {
      const page = await call<{ items: Run[]; total: number }>('testing.reports.list', { cursor, size: 30 });
      if (!Array.isArray(page?.items) || !natural(page.total)) return unsafeResponse();
      return { items: page.items.map(normalizeRun), total: page.total };
    },
    retry: (runId: string) => call('testing.desktop.retryRecord', { runId }),
    async importSelection() {
      const selected = await call<{ text: string }>('testing.drafts.importSelection');
      if (typeof selected?.text !== 'string' || !selected.text.trim() || byteSize(selected.text) > 120 * 1024)
        return unsafeResponse();
      return { text: selected.text };
    },
    async schemes(): Promise<Scheme[]> {
      if (!assets()) return localSchemes(await storageKey());
      const result: Scheme[] = [];
      const ids = new Set<string>();
      let total: number | undefined;
      for (;;) {
        const page = await call<{ items: Scheme[]; next?: number; total?: number }>('testing.assets.list', {
          cursor: result.length,
        });
        if (!Array.isArray(page?.items) || (page.total !== undefined && (!natural(page.total) || page.total > 150000)))
          return unsafeResponse();
        total ??= page.total;
        if (page.total !== total) throw Error('方案库已变化，请刷新后重试');
        for (const value of page.items) {
          const scheme = validateScheme(value);
          if (ids.has(scheme.id)) throw Error('方案库已变化，请刷新后重试');
          ids.add(scheme.id);
          result.push(scheme);
        }
        if (!page.next) {
          if (total !== undefined && result.length !== total) return unsafeResponse();
          return result;
        }
        if (!page.items.length || page.next !== result.length || total === undefined || page.next >= total)
          return unsafeResponse();
      }
    },
    async save(name: string, steps: Step[], original?: Scheme) {
      name = name.trim();
      if (!validTitle(name)) throw Error('请输入 1 到 80 字的方案名称，去掉中文引号和特殊字符');
      const value = {
        id: original?.id ?? '',
        revision: original?.revision ?? 0,
        name,
        steps: template({ steps, count: steps.length, issues: [] }),
      };
      restore(value.steps);
      if (assets()) return validateScheme(await call<Scheme>('testing.assets.save', value));
      const key = await storageKey();
      const all = await localSchemes(key);
      if (original && all.find((p) => p.id === original.id)?.revision !== original.revision)
        throw Error('方案已在其他窗口更改，请刷新方案库或另存为新方案');
      if (all.some((p) => p.name === name && p.id !== value.id)) throw Error('已存在同名方案，请更换名称');
      const item = { ...value, id: value.id || nonce(), updated: Date.now(), revision: value.revision + 1 };
      const next = [item, ...all.filter((p) => p.id !== item.id)];
      if (!has('storage.set') || (await storageKey()) !== key) throw Error('项目已变更，未保存方案');
      if (byteSize(JSON.stringify(next)) > 256 * 1024) throw Error('方案库已满，请删除不再使用的方案');
      await work.storage.set(key, next);
      return item;
    },
    async remove(scheme: Scheme) {
      if (assets()) return call('testing.assets.delete', { id: scheme.id, revision: scheme.revision });
      const key = await storageKey();
      const plans = await localSchemes(key);
      if (
        !has('storage.set') ||
        (await storageKey()) !== key ||
        plans.find((s) => s.id === scheme.id)?.revision !== scheme.revision
      )
        throw Error('方案已变更，请刷新方案库后核对');
      await work.storage.set(
        key,
        plans.filter((s) => s.id !== scheme.id),
      );
    },
  };
}
export type Client = ReturnType<typeof desktopClient>;
