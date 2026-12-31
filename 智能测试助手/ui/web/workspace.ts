import { Client, type Changes, type ProjectAnchor } from './client.ts';
import {
  active,
  blank,
  emptyAssets,
  errorText,
  normalizeCase,
  orderExample,
  scriptKey,
  token,
  type Assets,
  type Browser,
  type Launch,
  type Preview,
  type Reports,
  type Row,
  type Run,
  type Timed,
  type WebCase,
} from './model.ts';
import { httpURL, inspectPlan, normalizeDraft, previewProblem, retryRequest } from './planning.ts';
import { changes } from './transfer.ts';
import { cacheDrafts, menuMemory, readDrafts } from './page-memory.ts';

export type Resource = 'group' | 'dataset' | 'shared' | 'environment' | 'suite';
export type View = 'editor' | 'assets' | 'history' | 'quality';
export type Zone = 'tree' | 'edit' | 'inspect' | 'queue';
export type Modal =
  | { kind: Resource; id?: string; revision: string }
  | { kind: 'settings' | 'move'; revision: string }
  | { kind: 'remove'; target: Changes['assets.delete']; name: string; revision: string }
  | { kind: 'chat'; failure?: string }
  | { kind: 'compare'; base: WebCase; proposal: WebCase; title: string; note?: string; conflict?: boolean }
  | { kind: 'transfer'; exportRows?: WebCase[] }
  | { kind: 'preview'; preview: Preview; request: Launch; timed?: Timed; revision: string; generation: number }
  | { kind: 'versions' | 'record' | 'meta' | 'discard' | 'runtime' | 'account' | 'sharedPicker' | 'unavailable' };
export type Draft = { base: WebCase; value: WebCase };
export const pageSize = 40;
interface State {
  assets: Assets;
  loading: boolean;
  switching: boolean;
  visible: boolean;
  busy: boolean;
  error: string;
  notice: string;
  syncIssue: string;
  drafts: Record<string, Draft>;
  focus: string;
  selected: string[];
  browser: Browser;
  playwright: 'headed' | 'headless';
  workers: number;
  environmentID: string;
  view: View;
  zone: Zone;
  resource: Resource;
  modal?: Modal;
  queueOpen: boolean;
  reports: Reports;
  run?: Run;
  rowId: string;
  cursor: number;
  pinned: boolean;
  inspect: 'setup' | 'evidence';
  jobId: string;
  recordURL: string;
  recordTarget: string;
  finishing: boolean;
}
function newState(): State {
  return {
    assets: emptyAssets(),
    loading: true,
    switching: false,
    visible: true,
    busy: false,
    error: '',
    notice: '',
    syncIssue: '',
    drafts: {},
    focus: '',
    selected: [],
    browser: 'headless',
    playwright: 'headless',
    workers: 1,
    environmentID: '',
    view: 'editor',
    zone: 'edit',
    resource: 'suite',
    queueOpen: false,
    reports: { items: [], total: 0, used: 0, limit: 0 },
    rowId: '',
    cursor: 0,
    pinned: false,
    inspect: 'setup',
    jobId: '',
    recordURL: '',
    recordTarget: '',
    finishing: false,
  };
}
const localDraft = (id: string) => id.startsWith('new:');
export function unchanged(a: WebCase, b: WebCase) {
  return !changes(a, b).length;
}
export const draftKeys = (s: State) =>
  Object.keys(s.drafts).filter((k) => localDraft(k) || !s.assets.cases.some((c) => c.id === k));
export const dirty = (s: State, id: string) => !!s.drafts[id] && !unchanged(s.drafts[id]!.base, s.drafts[id]!.value);
export const current = (s: State, id = s.focus) => s.drafts[id]?.value ?? s.assets.cases.find((c) => c.id === id) ?? blank();
export const getRow = (s: State) => s.run?.rows.find((r) => r.rowId === s.rowId);

// Only one controller owns a surface. The panel shares server data, never the editor's unsaved values.
export class Workspace {
  readonly client: Client;
  readonly panel: boolean;
  private state = newState();
  private listeners = new Set<() => void>();
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private messageTimer?: ReturnType<typeof setTimeout>;
  private readSeq = 0;
  private reportSeq = 0;
  private rowSeq = 0;
  private pollInFlight = false;
  private recordingOp?: Promise<void>;
  private recordingBase?: WebCase;
  private cancelRequested = '';
  private pendingRefresh = false;
  private opening = false;
  private memoryReady = false;
  private memoryTimer?: ReturnType<typeof setTimeout>;
  private oversizeNotice = false;
  private storeDrafts = () => {
    clearTimeout(this.memoryTimer);
    const page = menuMemory(this.client.work),
      s = this.state;
    if (this.panel || !page || !this.memoryReady || this.closed || !s.assets.revision) return;
    try {
      const ok = cacheDrafts(page, {
        version: 1,
        source: this.client.source,
        focus: s.focus,
        browser: s.browser,
        playwright: s.playwright,
        entries: Object.entries(s.drafts).filter(([key]) => dirty(s, key)),
      });
      if (!ok && !this.oversizeNotice) this.note('草稿超出菜单临时容量，离开前请保存或导出');
      this.oversizeNotice = !ok;
    } catch {
      this.note('无法暂存菜单草稿，离开前请保存或导出');
    }
  };
  constructor(client: Client, panel = false) {
    this.client = client;
    this.panel = panel;
    this.hostVisible = client.visible;
    this.state.visible = client.visible;
  }
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  patch = (next: Partial<State>) => {
    if (this.closed) return;
    if (next.browser && next.browser !== 'ego') next = { ...next, playwright: next.browser };
    if (
      this.state.modal?.kind === 'preview' &&
      !('modal' in next) &&
      (['workers', 'browser', 'environmentID', 'selected', 'focus', 'drafts'] as const).some(
        (key) => key in next && next[key] !== this.state[key],
      )
    ) {
      next = { ...next, modal: undefined, error: '运行条件已更改，请重新预览' };
    }
    this.state = { ...this.state, ...next };
    if (this.memoryReady && (next.drafts || next.focus || next.browser)) {
      clearTimeout(this.memoryTimer);
      this.memoryTimer = setTimeout(this.storeDrafts, 100);
    }
    for (const fn of this.listeners) fn();
  };
  note = (notice: string) => {
    this.patch({ notice });
    clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => this.patch({ notice: '' }), 3200);
  };
  problem = (cause: unknown) => {
    this.patch({ error: errorText(cause), notice: '' });
  };
  async act(fn: () => void | Promise<unknown>) {
    if (this.state.busy || this.state.switching || this.closed || !this.state.visible) return;
    this.patch({ busy: true, error: '', notice: '' });
    try {
      await fn();
    } catch (cause) {
      this.problem(cause);
    } finally {
      this.patch({ busy: false });
      if (this.pendingRefresh && this.state.visible) {
        this.pendingRefresh = false;
        void this.refresh();
      }
    }
  }
  show = (modal?: Modal) => this.patch({ modal, error: '', notice: '' });
  resource = (kind: Resource, id?: string) => this.show({ kind, id, revision: this.state.assets.revision });
  close = () => {
    if (!this.state.busy) this.show();
  };
  chooseProject = (anchor?: ProjectAnchor) => {
    const s = this.state;
    if (s.busy || s.switching || s.modal || s.loading || !s.visible) return;
    if (s.jobId) return this.problem('请先结束当前录制，再切换工作区项目');
    if (this.client.display && Object.keys(s.drafts).some((id) => dirty(s, id)))
      return this.problem('有未保存的用例，请先保存或放弃修改再切换项目');
    this.patch({ error: '' });
    void this.client.chooseProject(anchor).catch(this.problem);
  };
  start = () => {
    this.closed = false;
    const work = this.client.work;
    const subscriptions = [
      work?.on('work.projectChanging', this.changingProject),
      work?.on('work.projectChanged', this.changedProject),
      work?.on('visibility.changed', ({ visible }) => this.visibility(visible)),
      work?.on('host.methodsChanged', () => {
        this.client.reviews.answer();
        this.client.generation++;
        const modal = this.state.modal;
        if (this.client.source === 'runner') {
          const assetsGone = !this.panel && !this.client.has('assets.list');
          if (assetsGone || !this.client.has('reports.list') || !this.client.has('runs.get')) this.clearPrivate(assetsGone);
        }
        this.patch({
          modal: modal?.kind === 'preview' || (modal?.kind === 'chat' && !this.client.canChat) ? undefined : this.state.modal,
          error: modal?.kind === 'preview' ? '可用权限已变化，请重新预览' : '',
        });
        if (this.state.visible) void this.refresh();
      }),
      work?.on('testing.changed', () => {
        if (this.state.visible) void this.refresh();
      }),
      work?.on('testing.runs.changed', () => {
        if (this.state.visible) void this.poll();
      }),
      work?.on('testing.assets.changed', () => {
        if (this.state.visible) void this.refresh();
      }),
      work?.storage?.onDidChange?.(({ key }) => {
        if (this.state.visible && key === this.client.local.key) void this.refresh();
      }),
    ];
    if (this.state.visible && !this.panel && work?.host.has('work.enableProjectUpdates'))
      void work.host.call('work.enableProjectUpdates').catch(this.problem);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.documentVisibility);
    void this.refresh();
    return () => {
      this.storeDrafts();
      this.client.reviews.answer();
    void this.client.work?.plugin?.request('web.detach').catch(() => {});
    this.closed = true;
      this.readSeq++;
      this.rowSeq++;
      this.reportSeq++;
      clearTimeout(this.timer);
      clearTimeout(this.messageTimer);
      for (const sub of subscriptions) sub?.dispose();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.documentVisibility);
    };
  };
  private changingProject = () => {
    this.client.generation++;
    this.readSeq++;
    this.rowSeq++;
    this.reportSeq++;
    this.memoryReady = false;
    clearTimeout(this.memoryTimer);
    clearTimeout(this.timer);
    clearTimeout(this.messageTimer);
    this.patch({ switching: true, modal: undefined, error: '', notice: '' });
  };
  private changedProject = async () => {
    this.changingProject();
    this.client.resetProject();
    const generation = this.client.generation;
    const { assets, visible, view, zone, resource } = this.state;
    this.patch({ ...newState(), assets, visible, view, zone, resource, loading: false, switching: true });
    try {
      await this.read();
    } catch (cause) {
      if (generation !== this.client.generation) return;
      this.clearPrivate(true);
      this.patch({ syncIssue: errorText(cause) });
    } finally {
      if (generation === this.client.generation) {
        this.patch({ switching: false });
        void this.poll();
      }
    }
  };
  private hostVisible = true;
  private documentVisibility = () => this.visibility(this.hostVisible);
  visibility(visible: boolean) {
    this.hostVisible = visible;
    visible = visible && (typeof document === 'undefined' || !document.hidden);
    if (visible === this.state.visible) return;
    this.client.visible = visible;
    this.patch({ visible });
    if (!visible) {
      this.client.reviews.answer();
      void this.client.work?.plugin?.request('web.detach').catch(() => {});
      this.storeDrafts();
      clearTimeout(this.timer);
      this.rowSeq++;
      this.reportSeq++;
      this.readSeq++;
    } else {
      const work = this.client.work;
      if (!this.panel && work?.host.has('work.enableProjectUpdates'))
        void work.host.call('work.enableProjectUpdates').catch(this.problem);
      void this.refresh();
    }
  }
  private adopt(assets: Assets) {
    let { focus, drafts } = this.state;
    const page = menuMemory(this.client.work);
    if (!this.panel && page && !this.memoryReady && this.client.source !== 'memory') {
      this.memoryReady = true;
      try {
        const cached = readDrafts(page.get(), this.client.source);
        if (cached && !Object.keys(drafts).some((key) => dirty(this.state, key))) {
          ({ focus, drafts } = cached);
          this.patch({ browser: cached.browser, playwright: cached.playwright });
          this.note('已恢复本次工作会话中的未保存草稿');
        }
      } catch {
        this.note('无法读取临时草稿，已打开当前项目用例库');
      }
    }
    const exists = (id: string) => assets.cases.some((c) => c.id === id);
    if (!this.panel && !drafts[focus] && !exists(focus)) {
      focus = assets.cases[0]?.id ?? Object.keys(drafts)[0] ?? 'new:' + token();
      if (!drafts[focus] && localDraft(focus)) {
        const base = blank(assets.projects[0]?.id);
        drafts = { ...drafts, [focus]: { base, value: base } };
      }
    }
    const invalidate = this.state.modal?.kind === 'preview' && this.state.modal.revision !== assets.revision;
    this.patch({
      assets,
      focus,
      drafts,
      loading: false,
      syncIssue: '',
      selected: this.state.selected.every(exists) ? this.state.selected : this.state.selected.filter(exists),
      workers: Math.min(this.state.workers, assets.limit),
      ...(invalidate ? { modal: undefined, error: '测试库已更新，请重新预览' } : {}),
    });
  }
  private clearPrivate(assetsGone: boolean) {
    this.rowSeq++;
    this.reportSeq++;
    this.patch({
      reports: newState().reports,
      run: undefined,
      rowId: '',
      cursor: 0,
      pinned: false,
      ...(assetsGone
        ? {
            assets: emptyAssets(),
            selected: [],
            modal: undefined,
            jobId: '',
            recordURL: '',
            recordTarget: '',
            finishing: false,
            environmentID: '',
          }
        : {}),
    });
  }
  private async read() {
    const id = ++this.readSeq;
    try {
      const assets = await this.client.open(this.panel);
      if (this.closed || id !== this.readSeq || !this.state.visible) return;
      this.adopt(assets);
    } catch (cause) {
      if (this.closed || id !== this.readSeq || !this.state.visible) return;
      if (this.client.needsProject || (this.client.source !== 'memory' && /权限|授权|项目已切换|插件已/.test(errorText(cause))))
        this.clearPrivate(!this.panel);
      throw cause;
    }
  }
  refresh = async () => {
    if (this.closed || this.state.switching || !this.state.visible) return;
    if (this.state.busy || this.opening) {
      this.pendingRefresh = true;
      return;
    }
    this.opening = true;
    try {
      await this.read();
    } catch (cause) {
      if (this.closed || !this.state.visible) return;
      if (
        !this.panel &&
        !this.client.needsProject &&
        !this.state.drafts[this.state.focus] &&
        !this.state.assets.cases.some((c) => c.id === this.state.focus)
      ) {
        const base = blank(this.state.assets.projects[0]?.id);
        const focus = 'new:' + token();
        this.patch({ focus, drafts: { ...this.state.drafts, [focus]: { base, value: base } } });
      }
      this.patch({ loading: false, syncIssue: errorText(cause) });
    } finally {
      this.opening = false;
      if (this.pendingRefresh && !this.state.busy) {
        this.pendingRefresh = false;
        void this.refresh();
      } else void this.poll();
    }
  };
  private async poll() {
    clearTimeout(this.timer);
    if (this.closed || this.state.switching || !this.state.visible || this.pollInFlight) return;
    if (!this.panel && this.client.source === 'runner' && !this.state.assets.revision) return;
    if (this.client.source !== 'runner') return;
    const generation = this.client.generation;
    this.pollInFlight = true;
    try {
      if (this.state.jobId && !this.recordingOp) await this.updateRecording('jobs.get');
      if (this.client.has('reports.list')) await this.reports();
    } catch (cause) {
      if (generation === this.client.generation && this.state.visible) this.patch({ syncIssue: errorText(cause) });
    } finally {
      this.pollInFlight = false;
      if (!this.closed && this.state.visible && !this.state.switching) {
        const fast = this.state.jobId || this.state.reports.items.some((r) => active(r.status));
        this.timer = setTimeout(() => void this.poll(), fast ? 1100 : 8500);
      }
    }
  }
  async reports() {
    const seq = ++this.reportSeq;
    const reports = await this.client.call('reports.list', { cursor: 0, size: pageSize }).catch((cause) => {
      if (seq === this.reportSeq && /权限|授权|项目已切换|插件已/.test(errorText(cause))) this.clearPrivate(false);
      throw cause;
    });
    if (seq !== this.reportSeq || !this.state.visible || this.closed) return;
    reports.items ??= [];
    this.patch({ reports });
    const s = this.state;
    if (this.panel) return;
    if (!this.client.has('runs.get')) return;
    const id = s.run?.runId ?? reports.items[0]?.runId;
    if (id && !s.busy && (!s.run || active(s.run.status)))
      await this.loadRun(id, s.cursor, s.run?.runId === id ? s.rowId : '', false);
  }
  async loadRun(runId: string, offset?: number, rowId = '', manual = true) {
    if (!runId) return false;
    let cursor = offset ?? (this.state.pinned ? this.state.cursor : 0);
    if (
      this.state.pinned &&
      (this.state.run?.runId !== runId || cursor !== this.state.cursor || (rowId && rowId !== this.state.rowId))
    ) {
      this.note('已固定当前证据，请先取消固定');
      return false;
    }
    if (this.state.pinned && !rowId) rowId = this.state.rowId;
    const seq = ++this.rowSeq;
    const get = async (cursor: number) => {
      const run = await this.client.call('runs.get', { runId, cursor, size: pageSize });
      if (
        run?.runId !== runId ||
        !Array.isArray(run.rows) ||
        run.rows.some((r, i) => !r.rowId || r.index !== cursor + i) ||
        new Set(run.rows.map((r) => r.rowId)).size !== run.rows.length
      )
        throw Error('批次或执行行标识不匹配，请刷新');
      return run;
    };
    let run = await get(cursor);
    const live = () => seq === this.rowSeq && this.state.visible && !this.closed;
    if (!live()) return;
    const finished = !!this.state.run && active(this.state.run.status) && !active(run.status);
    const defaultFailure =
      (!rowId || (finished && !this.state.pinned && !manual)) && run.firstFailed >= 0 && (offset == null || !manual);
    if (defaultFailure && !run.rows.some((r) => r.index === run.firstFailed)) {
      cursor = Math.floor(run.firstFailed / pageSize) * pageSize;
      run = await get(cursor);
      if (!live()) return;
    }
    if (this.state.pinned && (this.state.run?.runId !== runId || !run.rows.some((r) => r.rowId === this.state.rowId)))
      return false;
    const row =
      (this.state.pinned && run.rows.find((r) => r.rowId === this.state.rowId)) ||
      (!defaultFailure && run.rows.find((r) => r.rowId === rowId)) ||
      run.rows.find((r) => r.status === 'failed') ||
      run.rows[0];
    this.patch({ run, cursor, rowId: row?.rowId ?? '', ...(manual ? { inspect: 'evidence' as const } : {}) });
    return true;
  }
  viewRun = (id: string, cursor?: number) =>
    void this.act(async () => {
      if (await this.loadRun(id, cursor)) this.patch({ view: 'history', zone: 'queue' });
    });
  selectRow = (row: Row) => {
    if (this.state.pinned && this.state.rowId !== row.rowId) {
      this.note('已固定当前证据，请先取消固定');
      return false;
    }
    if (!this.state.run?.rows.some((r) => r.rowId === row.rowId)) return false;
    this.rowSeq++;
    this.patch({ rowId: row.rowId, inspect: 'evidence', zone: 'inspect' });
    return true;
  };
  changeView = (view: View) => this.patch({ view, zone: view === 'editor' ? 'edit' : 'queue', error: '' });
  focus = (id: string) => this.patch({ focus: id, view: 'editor', zone: 'edit', error: '' });
  add = (value?: WebCase) => {
    const s = this.state,
      base = blank(value?.projectID ?? current(s).projectID);
    const key = localDraft(s.focus) && !dirty(s, s.focus) ? s.focus : 'new:' + token();
    this.patch({
      focus: key,
      drafts: { ...s.drafts, [key]: { base, value: value ?? base } },
      view: 'editor',
      zone: 'edit',
      modal: undefined,
      error: '',
      inspect: 'setup',
    });
  };
  example = () => this.add(orderExample(current(this.state).projectID));
  edit = (patch: Partial<WebCase>, key = this.state.focus) => {
    const s = this.state;
    const base = s.drafts[key]?.base ?? current(s, key);
    this.patch({
      drafts: { ...s.drafts, [key]: { base, value: { ...current(s, key), ...patch } } },
      notice: '',
      error: '',
      ...(s.modal?.kind === 'preview' ? { modal: undefined } : {}),
    });
  };
  toggle = (ids: string[], checked: boolean) =>
    this.patch({
      selected: checked ? [...new Set([...this.state.selected, ...ids])] : this.state.selected.filter((id) => !ids.includes(id)),
    });
  discard = () => {
    const drafts = { ...this.state.drafts };
    delete drafts[this.state.focus];
    this.patch({ drafts, modal: undefined });
    this.adopt(this.state.assets);
  };
  propose = (proposal: WebCase, title: string, note?: string) =>
    this.show({ kind: 'compare', title, base: current(this.state), proposal, note });
  acceptProposal = () => {
    const s = this.state,
      dialog = s.modal;
    if (dialog?.kind !== 'compare') return;
    if (dialog.conflict) {
      const latest = s.assets.cases.find((c) => c.id === s.focus);
      if (latest && !unchanged(latest, dialog.base)) {
        this.conflict(s.focus);
        return;
      }
      if (latest)
        this.patch({
          drafts: { ...s.drafts, [s.focus]: { base: latest, value: { ...dialog.proposal, hasLogin: latest.hasLogin } } },
        });
      else {
        const drafts = { ...s.drafts };
        delete drafts[s.focus];
        this.patch({ drafts });
        this.add({ ...dialog.proposal, id: '', hasLogin: false });
        return;
      }
    } else this.edit(dialog.proposal);
    this.show();
    this.note('已放入编辑器，尚未保存');
  };
  async update<K extends keyof Changes>(method: K, input: Changes[K], revision = this.state.assets.revision) {
    if (this.state.syncIssue && !this.state.assets.revision) throw Error(this.state.syncIssue);
    if (revision !== this.state.assets.revision) throw Error('测试库已更新，请重新核对此表单');
    this.readSeq++;
    let result: unknown;
    try {
      result = await this.client.write(method, input, revision);
    } catch (cause) {
      if (/版本|冲突|更改|变化|刷新/.test(errorText(cause))) await this.read().catch(() => undefined);
      throw cause;
    }
    if (!this.state.visible) {
      this.pendingRefresh = true;
      return result;
    }
    try {
      await this.read();
    } catch (cause) {
      this.patch({ syncIssue: '已提交，重新读取失败 · ' + errorText(cause) });
      throw Error('已提交，请先刷新核对，避免重复保存');
    }
    return result;
  }
  submit = <K extends keyof Changes>(method: K, input: Changes[K], revision: string, message = '已保存') =>
    void this.act(async () => {
      const before = this.state;
      await this.update(method, input, revision);
      // On an empty first page, open the imported copy and drop only the untouched placeholder.
      if (
        method === 'assets.import' &&
        localDraft(before.focus) &&
        before.focus === this.state.focus &&
        !dirty(this.state, before.focus) &&
        !before.assets.cases.length
      ) {
        const added = this.state.assets.cases[0];
        if (added) {
          const drafts = { ...this.state.drafts };
          delete drafts[before.focus];
          this.patch({ drafts, focus: added.id });
        }
      }
      if (method === 'assets.delete' && 'kind' in input && input.kind === 'case') {
        const drafts = { ...this.state.drafts };
        delete drafts[input.id];
        this.patch({ drafts });
        this.adopt(this.state.assets);
      }
      this.show();
      this.note(message);
    });
  private conflict(key: string) {
    const draft = this.state.drafts[key];
    if (!draft?.value.id) return false;
    const original = this.state.assets.cases.find((c) => c.id === key);
    if (original && unchanged(original, draft.base)) return false;
    this.focus(key);
    this.show({
      kind: 'compare',
      title: original ? '用例已在其他窗口更新' : '原用例已删除',
      base: original ?? draft.base,
      proposal: draft.value,
      conflict: true,
      note: original ? '左侧为项目最新内容。保留编辑后仍需手动保存。' : '可以保留为新草稿，账号不会复制。',
    });
    return true;
  }
  save = () =>
    void this.act(async () => {
      const s = this.state,
        key = s.focus,
        c = current(s);
      if (this.conflict(key)) return;
      const input = normalizeDraft(c, s.assets);
      try {
        const result = await this.update('assets.save', { case: input }, s.assets.revision);
        const id = (result as WebCase)?.id || input.id;
        if (!id) throw Error('未返回用例标识，请刷新核对');
        const drafts = { ...this.state.drafts };
        const latest = drafts[key]?.value;
        delete drafts[key];
        if (latest && latest !== c) drafts[id] = { base: normalizeCase(result as WebCase), value: { ...latest, id } };
        this.patch({ drafts, focus: this.state.focus === key ? id : this.state.focus });
        this.note(this.client.source === 'memory' ? '已暂存在当前页面，关闭前请导出' : '已保存');
      } catch (cause) {
        if (!this.conflict(key)) throw cause;
      }
    });
  preview = (request: Launch, timed?: Timed) =>
    void this.act(async () => {
      if (!this.client.canRun) {
        this.show({ kind: 'unavailable' });
        return;
      }
      const s = this.state;
      const suite = s.assets.suites.find((x) => x.id === request.suiteID);
      const ids = request.retryID
        ? (s.run?.rows.filter((r) => !request.caseIDs || request.caseIDs.includes(r.rowId)).map((r) => r.baseId) ?? [])
        : (suite?.caseIDs ?? request.caseIDs ?? []);
      if (ids.some((id) => dirty(s, id))) throw Error('要运行的用例包含未保存修改，请先逐条保存');
      if (!request.retryID)
        inspectPlan(
          s.assets,
          suite ?? {
            caseIDs: ids,
            workers: request.workers ?? 1,
            environmentID: request.environmentID ?? '',
            browser: request.browser ?? 'headless',
          },
        );
      const preview = await this.client.preview(request);
      if (request.retryID && preview.plan.cases.some((r) => dirty(s, r.baseID || r.id)))
        throw Error('复测用例包含未保存修改，请先保存');
      if (
        !this.state.visible ||
        s.selected !== this.state.selected ||
        s.focus !== this.state.focus ||
        this.state.assets.revision !== s.assets.revision ||
        this.state.drafts !== s.drafts ||
        s.environmentID !== this.state.environmentID ||
        s.browser !== this.state.browser ||
        s.workers !== this.state.workers
      )
        throw Error('运行条件已更改，请重新预览');
      // Work resolves ordinary tickets without a dialog. Preview never starts a run.
      this.show({ kind: 'preview', preview, request, timed, revision: s.assets.revision, generation: this.client.generation });
    });
  previewCases = (selected = false) => {
    const s = this.state;
    if (!selected && (!current(s).id || dirty(s, s.focus))) {
      this.problem('请先保存当前用例，再预览运行');
      return;
    }
    this.preview({
      caseIDs: selected ? s.selected : [s.focus],
      browser: s.browser,
      workers: s.workers,
      environmentID: s.environmentID,
    });
  };
  retry = (row: Row) => {
    if (this.state.run) this.preview(retryRequest(this.state.run.runId, row));
  };
  launch = (keep: string[]) =>
    void this.act(async () => {
      const dialog = this.state.modal;
      if (dialog?.kind !== 'preview') return;
      try {
        if (previewProblem(dialog.preview)) throw Error(previewProblem(dialog.preview));
        const reviewed = await this.client.withOrigins(dialog.request, dialog.preview, keep);
        if (
          dialog !== this.state.modal ||
          dialog.revision !== this.state.assets.revision ||
          dialog.generation !== this.client.generation
        )
          throw Error('运行条件已更改，请重新预览');
        if (dialog.timed) {
          await this.update(
            'schedule.set',
            { enabled: true, timed: dialog.timed, previewId: reviewed.previewId },
            dialog.revision,
          );
          this.show();
          this.note('已提交定时回归设置');
          return;
        }
        await this.requestRun(reviewed.previewId);
      } catch (cause) {
        this.show();
        throw cause;
      }
    });
  private async requestRun(previewId: string) {
    this.show();
    const id = await this.client.start(previewId);
    this.note('批次已提交');
    if (!this.state.visible) return;
    if (!this.state.pinned) {
      await this.loadRun(id);
      this.patch({ view: 'editor', zone: 'queue', queueOpen: true });
    }
    await this.reports();
  }
  stop = (runId: string) =>
    void this.act(async () => {
      await this.client.call('runs.stop', { runId });
      this.note('已请求停止此批次');
      await this.reports();
    });
  record = () =>
    void this.act(async () => {
      const s = this.state,
        origin = current(s).url.trim();
      httpURL(origin);
      if (s.jobId) throw Error('请先结束正在进行的录制');
      const { jobId } = await this.client.call('capture.start', { origin });
      if (!jobId) throw Error('没有收到录制标识');
      this.recordingBase = current(s);
      this.cancelRequested = '';
      this.patch({ jobId, recordURL: origin, recordTarget: s.focus, modal: undefined, finishing: false });
      void this.poll();
    });
  async updateRecording(method: 'capture.finish' | 'jobs.get' | 'jobs.cancel') {
    const { jobId } = this.state;
    if (!jobId || this.closed || !this.state.visible) return;
    if (method === 'jobs.cancel') this.cancelRequested = jobId;
    // Serialize collection with user actions so a poll cannot consume a click.
    while (this.recordingOp) {
      if (method === 'jobs.get') return;
      await this.recordingOp;
      if (this.state.jobId !== jobId || this.closed || !this.state.visible) return;
    }
    if (method === 'capture.finish' && (this.state.finishing || this.cancelRequested === jobId)) return;
    const op = this.collectRecording(this.cancelRequested === jobId ? 'jobs.cancel' : method);
    this.recordingOp = op;
    try {
      await op;
    } finally {
      if (this.recordingOp === op) this.recordingOp = undefined;
    }
  }
  private async collectRecording(method: 'capture.finish' | 'jobs.get' | 'jobs.cancel') {
    const { jobId, recordTarget, recordURL } = this.state;
    try {
      const out = await this.client.call(method, { jobId });
      if (this.state.jobId !== jobId) return;
      if (out.status === 'running') {
        if (method === 'capture.finish') this.patch({ finishing: true });
        return;
      }
      this.patch({ jobId: '', finishing: false });
      if (out.status === 'cancelled' || this.cancelRequested === jobId) {
        this.note('录制已取消');
        return;
      }
      if (!out.result?.trim()) throw Error('没有录到可用操作');
      const c = current(this.state, recordTarget);
      const draft = {
        ...blank(c.projectID),
        url: recordURL,
        name: (c.name || '网页操作') + ' · 录制',
        mode: 'script' as const,
        script: out.result,
      };
      if (
        this.state.focus === recordTarget &&
        c.url.trim() === recordURL &&
        this.recordingBase &&
        unchanged(this.recordingBase, c) &&
        !this.state.modal
      ) {
        this.patch({ browser: this.state.playwright });
        this.propose(
          { ...c, mode: 'script', script: out.result },
          '核对录制结果',
          '请补齐输入值与断言，录制内容只写入 Playwright 草稿。',
        );
      } else {
        const key = 'new:' + token();
        this.patch({ drafts: { ...this.state.drafts, [key]: { base: blank(), value: draft } } });
        this.note('录制结果已放入独立草稿');
      }
    } catch (cause) {
      if (!/超时|timed?\s*out|timeout/i.test(errorText(cause))) this.patch({ jobId: '', finishing: false });
      this.problem(cause);
    }
  }
  generated = (row: Row) =>
    void this.act(async () => {
      const s = this.state;
      if (!s.run) return;
      const script = await this.client.call('drafts.generated', { runId: s.run.runId, rowId: row.rowId });
      if (!script?.trim()) throw Error('此行没有可生成的脚本');
      const c = s.assets.cases.find((c) => c.id === row.baseId);
      if (!c) {
        this.add({ ...blank(), name: row.name, [scriptKey(s.run.browser)]: script });
        return;
      }
      this.focus(c.id);
      this.patch({ browser: s.run.browser });
      this.propose(
        { ...current(this.state), mode: 'script', [scriptKey(s.run.browser)]: script },
        '核对生成脚本',
        '核对定位、输入和断言。原用例仍保留，保存后才会变更。',
      );
    });
}
export type Snapshot = ReturnType<Workspace['snapshot']>;
