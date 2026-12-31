import { createContext, useContext } from 'react';
import { Service, type Snapshot, type Rule, type Message, type Task, type Preferences, type Target } from '@/service';

export type Page = 'messages' | 'tasks' | 'people' | 'rules' | 'sheets' | 'settings';
export type Route = { page: Page; id?: string; filter?: string; serial: number };
export type Destination = 'workbench' | 'orchestration' | 'automation';
export type Modal =
  | { kind: 'transfer'; destination: Destination; text: string }
  | { kind: 'task'; task?: Task; message?: Message }
  | { kind: 'collect'; trial?: boolean }
  | { kind: 'rule'; rule?: Rule }
  | {
      kind: 'confirm';
      title: string;
      body: string;
      verb: string;
      danger?: boolean;
      presentation?: 'dialog';
      submit: () => Promise<unknown>;
      success?: string;
    }
  | { kind: 'login' };
export type Toast = (message: string, error?: boolean) => void;
export interface Desk {
  state: Snapshot;
  active: boolean;
  canOpenPage: boolean;
  canOpenTask: boolean;
  route: Route;
  demo: boolean;
  online: boolean;
  busy: boolean;
  pendingTasks: ReadonlySet<string>;
  now: number;
  open: (page: Page, id?: string, filter?: string) => void;
  show: (modal: Modal | null) => void;
  toast: Toast;
  run: (work: () => Promise<unknown>, success?: string) => Promise<boolean>;
  runTask: (id: string, work: () => Promise<unknown>, success?: string) => Promise<boolean>;
  demoMode: () => void;
  listen: () => void;
  loadMore: () => void;
}
export const DeskContext = createContext<Desk | null>(null);
export function useDesk() {
  const d = useContext(DeskContext);
  if (!d) throw Error('Missing workbench');
  return d;
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
export const priorities = [
  { value: 40, label: '紧急' },
  { value: 30, label: '较高' },
  { value: 20, label: '普通' },
  { value: 10, label: '较低' },
];
export const scopes = [
  ['at-me', '群聊中 @我'],
  ['group', '指定群聊'],
  ['sender', '指定联系人'],
  ['all-direct', '全部单聊'],
  ['all-group', '全部群聊'],
] as const;
export const modes = [
  ['smart', '自动识别'],
  ['all', '每条生成待办'],
  ['inbox', '只收消息'],
] as const;
export function ruleTargets(r: Rule): Target[] {
  if (r.kind === 'group' && r.groups?.length) return r.groups;
  return r.target ? [{ id: r.target, name: r.label, detail: '' }] : [];
}
export const scopeName = (r: Rule) =>
  ruleTargets(r)
    .map((t) => t.name)
    .join('、') ||
  scopes.find((x) => x[0] === r.kind)?.[1] ||
  r.kind;
export function ruleName(r: Rule) {
  const targets = ruleTargets(r);
  const suffix = targets.length > 1 ? ' 等 ' + targets.length + ' 个群' : '';
  const name = targets[0]?.name || scopeName(r);
  return (
    Array.from(name)
      .slice(0, 48 - suffix.length)
      .join('') + suffix
  );
}
export function subscriptionCount(rules: Rule[]) {
  const streams = new Set<string>();
  for (const r of rules) {
    if (!r.enabled) continue;
    if (r.kind === 'sender' || r.kind === 'group') {
      for (const t of ruleTargets(r)) streams.add(r.kind + ':' + t.id);
    } else streams.add(r.kind);
  }
  return streams.size;
}
export function ruleFeeds(r: Rule, s: Snapshot) {
  const targets = ruleTargets(r);
  const ids = targets.length
    ? targets.map((t) => ({ id: r.kind + ':' + t.id, name: t.name }))
    : [{ id: r.kind, name: '' }];
  return ids.flatMap(({ id, name }) => {
    const feed = s.streams.find((x) => x.scope === id);
    return feed ? [{ ...feed, name }] : [];
  });
}
export const modeName = (r: Rule) => modes.find((x) => x[0] === r.mode)?.[1];
export const personKey = (m: Message) => m.person || m.id;
export const priorityName = (p: number) => priorities.find((x) => x.value === p)?.label;
export function has(q: string, ...v: string[]) {
  return !q.trim() || v.join(' ').toLocaleLowerCase().includes(q.trim().toLocaleLowerCase());
}
const pad = (n: number) => String(n).padStart(2, '0');
export function dateValue(value: number) {
  if (!value) return '';
  const t = new Date(value);
  return (
    t.getFullYear() +
    '-' +
    pad(t.getMonth() + 1) +
    '-' +
    pad(t.getDate()) +
    'T' +
    pad(t.getHours()) +
    ':' +
    pad(t.getMinutes())
  );
}
export const dayKey = (t: number) => dateValue(t).slice(0, 10);
export const clock = (t: number) => dateValue(t).slice(-5);
export function dateLabel(value: number, relative = true, now = Date.now()) {
  if (!value) return '无截止时间';
  const t = new Date(value);
  const n = new Date(now);
  const day = dayKey(value);
  if (relative) {
    for (const [offset, word] of [
      [0, '今天'],
      [1, '明天'],
      [-1, '昨天'],
      [2, '后天'],
    ] as const) {
      const at = new Date(now);
      at.setDate(n.getDate() + offset);
      if (dayKey(+at) === day) return word;
    }
  }
  return (
    (n.getFullYear() === t.getFullYear() ? '' : t.getFullYear() + '年') + (t.getMonth() + 1) + '月' + t.getDate() + '日'
  );
}
export function shortTime(t: number) {
  return dayKey(t) === dayKey(Date.now()) ? clock(t) : dateLabel(t);
}
export const dueText = (time: number) => (time ? dateLabel(time) + ' ' + clock(time) : '未设置截止时间');
export const updatePreferences = (state: Snapshot, changes: Partial<Preferences>, confirmed = false) =>
  Service.preferences(state.profile, { ...state.prefs, ...changes }, confirmed);
export function accountLabel(s: Snapshot) {
  const a = s.accounts.find((a) => a.id === s.profile);
  return s.profile === '@demo'
    ? '示例空间'
    : a
      ? a.name + ' · ' + a.org
      : s.profile === '@local'
        ? '本机空间'
        : '离线账号';
}
export function syncLabel(t: Task) {
  return t.test
    ? '本地示例'
    : ({ synced: '已同步', pending: '同步中', uncertain: '待核对', failed: '同步失败' } as Record<string, string>)[
        t.sync
      ] || '仅本地';
}
export function connection(s: Snapshot) {
  const ready = s.streams.filter((x) => x.state === 'ready').length;
  const issue = s.streams.find((x) => x.problem);
  const text = s.stopping
    ? '停止中'
    : s.running
      ? ready === s.streams.length
        ? '监听中'
        : ready
          ? '部分监听'
          : issue
            ? '连接异常'
            : '连接中'
      : issue
        ? '监听中断'
        : '未启动';
  return { text, ready, issue };
}
export function toggleTask(d: Desk, t: Task) {
  if (d.pendingTasks.has(t.id)) return;
  const action = t.done ? 'reopen' : 'done';
  if (t.sync === 'uncertain' || t.sync === 'pending') {
    d.toast('请先核对钉钉任务的同步状态。', true);
    return;
  }
  void d.runTask(
    t.id,
    () => t.sync === 'synced'
      ? Service.apply(d.state.profile, t.id, t.revision, action, true)
      : Service.changeTask(d.state.profile, t.id, t.revision, action),
    t.done ? '已恢复待办' : '已完成待办',
  );
}
