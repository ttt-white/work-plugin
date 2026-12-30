import { getPanelAPI, type JSONValue, type RequestOptions } from '../src/sdk.ts';
import type {
  Draft,
  Matches,
  Preferences,
  PullResult,
  Results,
  Rule,
  SheetOptions,
  SheetReport,
  Snapshot,
  Task,
} from './models';
export type * from './models';

type Packet<T> = { value: T } | { part: string; more: string };

export function isAvailable() {
  try {
    return getPanelAPI().host.has('plugin.request');
  } catch {
    return false;
  }
}
async function request<T = void>(method: string, args: JSONValue[], options: RequestOptions = {}): Promise<T> {
  options.signal?.throwIfAborted();
  const api = getPanelAPI().plugin;
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const abort = () => {
    void api.request('desk.cancel', token).catch(() => {});
  };
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    let packet = (await api.request('desk.call', { method, args, token }, options)) as Packet<T>;
    if ('value' in packet) return packet.value;
    const decoder = new TextDecoder();
    let json = '';
    for (;;) {
      const bytes = Uint8Array.from(atob(packet.part), (c) => c.charCodeAt(0));
      json += decoder.decode(bytes, { stream: !!packet.more });
      if (!packet.more) return JSON.parse(json);
      packet = (await api.request('desk.next', packet.more, options)) as Extract<Packet<T>, { part: string }>;
    }
  } finally {
    options.signal?.removeEventListener('abort', abort);
  }
}

// The Worker owns a single service shared by the two panels and the full page.
export const Service = {
  snapshot: (limit: number) => request<Snapshot>('snapshot', [limit]),
  refreshAccounts: () => request('refreshAccounts', []),
  checkLogin: (account: string) => request('checkLogin', [account]),
  login: (account: string, international: boolean, options?: RequestOptions) =>
    request('login', [account, international], options),
  choose: (account: string) => request('choose', [account]),
  demo: (enabled: boolean) => request('demo', [enabled]),
  preferences: (account: string, prefs: Preferences, confirmed: boolean) =>
    request('preferences', [account, prefs, confirmed]),
  findTargets: (account: string, kind: string, query: string, cursor: string, options?: RequestOptions) =>
    request<Results>('findTargets', [account, kind, query, cursor], options),
  saveRule: (account: string, rule: Rule) => request('saveRule', [account, rule]),
  deleteRule: (account: string, id: string) => request('deleteRule', [account, id]),
  start: (account: string) => request('start', [account]),
  stop: (account: string) => request('stop', [account]),
  collect: (account: string, name: string, body: string, trial: boolean) =>
    request<number>('collect', [account, name, body, trial]),
  history: (account: string, query: string, focus: string, person: string, limit: number, options?: RequestOptions) =>
    request<Matches>('history', [account, query, focus, person, limit], options),
  read: (account: string, id: string) => request('read', [account, id]),
  removeMessage: (account: string, id: string) => request('removeMessage', [account, id]),
  saveTask: (account: string, id: string, source: string, revision: number, draft: Draft) =>
    request<string>('saveTask', [account, id, source, revision, draft]),
  changeTask: (account: string, id: string, revision: number, action: string) =>
    request('changeTask', [account, id, revision, action]),
  deleteTasks: (account: string, tasks: Pick<Task, 'id' | 'revision'>[]) =>
    request<number>('deleteTasks', [account, tasks]),
  apply: (account: string, id: string, revision: number, action: string, confirmed: boolean) =>
    request('apply', [account, id, revision, action, confirmed]),
  pull: (account: string) => request<PullResult>('pull', [account]),
  sheetResults: (account: string, options?: RequestOptions) => request<SheetReport>('sheetResults', [account], options),
  startSheetScan: (account: string, settings: SheetOptions) => request('startSheetScan', [account, settings]),
  cancelSheetScan: (account: string) => request('cancelSheetScan', [account]),
  clearSheetResults: (account: string, report: string) => request('clearSheetResults', [account, report]),
  importSheetIssues: (account: string, report: string, ids: string[]) =>
    request<number>('importSheetIssues', [account, report, ids]),
};

// When push events are unavailable, check only the revision of visible panels.
export function onDeskChanged(listener: () => void) {
  const api = getPanelAPI().plugin;
  let seen = 0,
    hasPush = false,
    disposed = false,
    checking = false;
  let timer: number | undefined;
  const changed = (revision: unknown) => {
    if (disposed || typeof revision !== 'number' || revision === seen) return;
    seen = revision;
    listener();
  };
  const sub = api.on('desk.changed', (revision) => {
    hasPush = true;
    window.clearTimeout(timer);
    changed(revision);
  });
  const check = async () => {
    if (disposed || checking || document.hidden) return;
    window.clearTimeout(timer);
    checking = true;
    const before = seen;
    try {
      const current = await api.request('desk.revision');
      if (seen === before) changed(current);
    } catch {
      /* The host handles worker shutdown and version changes. */
    } finally {
      checking = false;
      if (!disposed && !hasPush && !document.hidden) timer = window.setTimeout(check, 1500);
    }
  };
  const visible = () => {
    window.clearTimeout(timer);
    if (!document.hidden) void check();
  };
  document.addEventListener('visibilitychange', visible);
  timer = window.setTimeout(check, 1500);
  return () => {
    disposed = true;
    sub.dispose();
    window.clearTimeout(timer);
    document.removeEventListener('visibilitychange', visible);
  };
}

export function canOpenWorkTask() {
  return getPanelAPI().host.has('work.openTask');
}
export async function openWorkTask(destination: 'workbench' | 'orchestration' | 'automation', input: string) {
  if (!canOpenWorkTask()) throw Error('当前工作区无法打开任务草稿');
  await getPanelAPI().host.call('work.openTask', { command: 'follow-up', destination, input });
}
