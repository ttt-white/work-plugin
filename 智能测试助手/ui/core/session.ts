import type { Disposable, PanelAPI } from '../../src/sdk.ts';
import { active } from '../shared/replay/timeline.ts';
import {
  cancelled,
  checkRun,
  defaultLibrary,
  id,
  launchRejected,
  message,
  trialClient,
  upgrade,
  type Client,
  type CustomModel,
  type Job,
  type Library,
  workSelection,
  type WorkChoice,
  type Preview,
  type Run,
  type Runtime,
  type VideoPolicy,
} from './client.ts';
import { asAsset, exportFile, makeRequest, newDraft, plan, sameTask, type Draft, type Launch } from './trial.ts';
import {
  attachRun,
  blank,
  caseKey,
  casePrefix,
  caseValue,
  combineCases,
  consume,
  fromCase,
  jsonValue,
  keyFor,
  localCases,
  progressKey,
  readEnvelope,
  startTicket,
  validateDraft,
  type PanelProgress,
  type Project,
  type SavedCase,
  type Ticket,
} from './project.ts';

export type Review = { preview: Preview; request: Launch; version: number };
export type SessionState = {
  accessIssue: string;
  visible: boolean;
  loading: boolean;
  workspace: string;
  projectName: string;
  project: Project;
  library: Library;
  workModels?: WorkChoice[];
  catalogError?: string;
  cases: SavedCase[];
  runtime?: Runtime;
  job?: Job;
  revision: number;
  busy: string;
  error: string;
  notice: string;
  syncError: string;
  draftError: string;
  generationError: string;
  dirty: boolean;
  review?: Review;
  conflict: boolean;
  needsLookup: boolean;
};
function initial(): SessionState {
  return {
    accessIssue: '',
    visible: true,
    loading: true,
    workspace: '',
    projectName: '',
    project: blank(),
    library: defaultLibrary(),
    cases: [],
    revision: 0,
    busy: '',
    error: '',
    notice: '',
    syncError: '',
    draftError: '',
    generationError: '',
    dirty: false,
    conflict: false,
    needsLookup: false,
  };
}
export class TrialSession {
  readonly api: Client;
  readonly panel: boolean;
  private state = initial();
  private listeners = new Set<() => void>();
  private subs: Disposable[] = [];
  private cycle = 0;
  private savedStamp = '';
  private active = true;
  private poll?: ReturnType<typeof setTimeout>;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private casesTimer?: ReturnType<typeof setTimeout>;
  private casesRead = 0;
  private writes = Promise.resolve();
  private local: SavedCase[] = [];
  private syncing = false;
  private pendingStop = '';
  private unsaved = new Map<string, { stamp: string; project: Project }>();
  private jobTimer?: ReturnType<typeof setTimeout>;
  private lookupAttempts = 0;
  constructor(work: PanelAPI) {
    this.state.visible = work.visible ?? true;
    this.api = trialClient(
      work,
      () => this.active && this.state.visible,
      () => this.state.accessIssue,
    );
    this.panel = work.surface === 'panel';
  }
  snapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private patch(p: Partial<SessionState>) {
    if (!this.active) return;
    this.state = { ...this.state, ...p };
    this.listeners.forEach((fn) => fn());
  }
  private live(epoch: number) {
    return this.active && this.state.visible && epoch === this.cycle;
  }
  private clearTimers() {
    clearTimeout(this.poll);
    clearTimeout(this.saveTimer);
    clearTimeout(this.casesTimer);
    clearTimeout(this.jobTimer);
  }
  mount() {
    this.active = true;
    const work = this.api.work;
    this.subs = [
      work.on('visibility.changed', ({ visible }) => {
        if (visible === this.state.visible) return;
        this.clearTimers();
        this.cycle++;
        this.syncing = false;
        this.patch({ visible, review: undefined, busy: '' });
        if (visible) void this.refresh();
      }),
      work.on('host.methodsChanged', () => {
        this.patch({ review: undefined, revision: this.state.revision + 1 });
        if (this.state.visible) void this.refresh();
      }),
      work.on('workspace.changed', () => {
        // Do not expose a previous project's assets while rechecking its scope.
        this.parkProject();
        this.cycle++;
        this.clearTimers();
        this.syncing = false;
        this.patch({ ...initial(), visible: this.state.visible, revision: this.state.revision + 1 });
        if (this.state.visible) void this.refresh();
      }),
      work.storage.onDidChange(({ key }) => {
        if (!this.state.visible || !this.state.workspace) return;
        if (key === keyFor(this.state.workspace)) void this.changed();
        if (!this.panel && key?.startsWith(casePrefix(this.state.workspace))) {
          const epoch = this.cycle;
          clearTimeout(this.casesTimer);
          this.casesTimer = setTimeout(() => {
            if (this.live(epoch))
              void this.reloadPrivate(epoch).catch((error) => {
                if (this.live(epoch)) this.report(error);
              });
          }, 60);
        }
        if (!this.panel && key === progressKey(this.state.workspace) && this.state.project.ticket)
          void this.resume(this.cycle);
      }),
    ];
    void this.refresh();
    return () => {
      this.active = false;
      this.cycle++;
      this.clearTimers();
      this.subs.forEach((s) => s.dispose());
    };
  }
  private parkProject() {
    const { workspace, dirty, project } = this.state;
    if (workspace && dirty && !this.panel) this.unsaved.set(workspace, { stamp: this.savedStamp, project });
    this.local = [];
    this.savedStamp = '';
    this.lookupAttempts = 0;
    this.pendingStop = '';
  }
  // Work 1.7 keeps explicit page state in memory across cache eviction. Keep
  // only the unflushed edit here. Native approvals and tickets stay out of it.
  private rememberEdit(project?: Project) {
    const { pageState } = this.api.work;
    const { workspace, visible } = this.state;
    if (this.panel || !pageState || !workspace || !visible) return;
    try {
      if (project && !project.ticket) {
        validateDraft(project.draft);
        pageState.set(jsonValue({ workspace, stamp: this.savedStamp, draft: project.draft, reset: !project.latest }));
      } else pageState.set(null);
    } catch {
      // Invalid or oversized edits still have the normal on-screen storage warning.
      try {
        pageState.set(null);
      } catch {
        /* A host without page memory still has storage. */
      }
    }
  }
  private restoreEdit(workspace: string, base: Project) {
    if (this.panel || base.ticket || !this.api.work.pageState) return;
    try {
      const cached = this.api.work.pageState.get() as unknown as {
        workspace: string;
        stamp: string;
        draft: Draft;
        reset: boolean;
      } | null;
      if (!cached || cached.workspace !== workspace || typeof cached.stamp !== 'string') return;
      const draft = validateDraft(cached.draft);
      if (JSON.stringify(draft) === JSON.stringify(base.draft)) {
        this.rememberEdit();
        return;
      }
      const conflict = cached.stamp !== this.savedStamp;
      this.patch({
        project: { ...base, draft, ...(cached.reset ? { lastAI: undefined, latest: undefined } : {}) },
        dirty: true,
        conflict,
      });
      if (!conflict) this.scheduleSave();
    } catch {
      this.rememberEdit();
    }
  }
  private async changed() {
    const { workspace } = this.state,
      epoch = this.cycle;
    try {
      await this.writes;
      if (!this.live(epoch) || !this.api.has('storage.get')) return;
      const data = readEnvelope(await this.api.work.storage.get(keyFor(workspace)), workspace);
      if (!this.live(epoch) || !data || data.stamp === this.savedStamp) return;
      if (!this.panel && (this.state.dirty || this.state.busy || this.state.review)) {
        this.patch({ conflict: true, review: undefined });
        return;
      }
      this.savedStamp = data.stamp;
      this.patch({
        project: data.project,
        dirty: false,
        conflict: false,
        review: undefined,
        revision: this.state.revision + 1,
      });
      if (data.project.ticket) void this.resume(epoch);
    } catch (e) {
      if (this.live(epoch)) this.patch({ draftError: message(e) });
    }
  }
  async refresh(discard = false) {
    if (!this.active || !this.state.visible) return;
    const epoch = ++this.cycle;
    this.clearTimers();
    this.syncing = false;
    this.patch({
      workModels: undefined,
      catalogError: '',
      ...(this.api.has('trial.access') ? { accessIssue: '正在核对项目权限…' } : {}),
      review: undefined,
      busy: '',
      error: '',
      syncError: '',
      notice: '',
      revision: this.state.revision + 1,
      ...(!this.api.has('trial.assets.list')
        ? { library: defaultLibrary(), cases: this.local.filter((row) => row.local) }
        : {}),
      ...(!this.api.has('trial.runtime.status') ? { runtime: undefined, job: undefined } : {}),
    });
    try {
      const accessIssue = await this.api.accessIssue().catch(message);
      if (!this.live(epoch)) return;
      this.patch({
        accessIssue,
        ...(accessIssue
          ? {
              library: defaultLibrary(),
              runtime: undefined,
              job: undefined,
              cases: this.local.filter((row) => row.local),
            }
          : {}),
      });
      const context = await this.api.workspace();
      if (!this.live(epoch)) return;
      if (!context?.workspaceId) throw Error('请在 Work 中打开本机项目。');
      const workspace = context.workspaceId,
        key = keyFor(workspace);
      const switched = workspace !== this.state.workspace;
      if (switched) {
        const keep = !this.state.workspace && this.state.dirty;
        this.parkProject();
        const pending = this.unsaved.get(workspace);
        this.unsaved.delete(workspace);
        if (pending) this.savedStamp = pending.stamp;
        this.patch({
          ...initial(),
          accessIssue,
          workspace,
          projectName: context.displayName,
          revision: this.state.revision,
          ...(pending
            ? { project: pending.project, dirty: true }
            : keep
              ? { project: this.state.project, dirty: true }
              : {}),
        });
      }
      if (!this.api.has('storage.get') || !this.api.has('storage.set'))
        throw Error('请允许插件使用私有存储，当前编辑仅在本页保留。');
      await this.writes;
      if (!this.live(epoch)) return;
      const data = readEnvelope(await this.api.work.storage.get(key), workspace);
      if (!this.live(epoch)) return;
      if (!this.state.dirty || discard || this.panel) {
        this.savedStamp = data?.stamp ?? '';
        this.patch({ project: data?.project ?? blank(), dirty: false, conflict: false, draftError: '' });
        if (discard) this.rememberEdit();
        else if (switched) this.restoreEdit(workspace, this.state.project);
      } else if ((data?.stamp ?? '') !== this.savedStamp) {
        this.patch({ conflict: true });
      } else {
        this.patch({ conflict: false, draftError: '' });
        this.scheduleSave();
      }
      this.patch({ loading: false });
      if (accessIssue) {
        if (!this.panel) await this.reloadPrivate(epoch);
        return;
      }
      if (this.state.project.ticket) void this.resume(epoch);
      else if (!this.panel && this.shouldGenerate()) void this.generate();
      if (this.panel) return;
      if (this.state.project.jobId) void this.jobStatus(this.state.project.jobId, epoch);
      await this.loadEnvironment(epoch).catch((error) => {
        if (this.live(epoch)) this.report(error);
      });
    } catch (error) {
      if (!this.live(epoch)) return;
      if (message(error).includes('workspace:read') && this.api.has('trial.access')) {
        this.patch({
          loading: false,
          accessIssue: '请在插件权限中允许 AI 测试助手读取 Work 项目。',
          draftError: '',
          conflict: false,
        });
        return;
      }
      this.patch({ loading: false, draftError: message(error), conflict: true });
    }
  }
  private async reloadPrivate(epoch: number) {
    if (!this.api.has('storage.keys') || !this.api.has('storage.get')) return;
    const workspace = this.state.workspace;
    const read = ++this.casesRead;
    const valid = () => this.live(epoch) && read === this.casesRead;
    const local = await localCases(this.api, workspace, valid);
    if (!valid()) return;
    this.local = local;
    this.patch({ cases: combineCases(this.state.library.cases, local) });
  }
  private async reloadLibrary(epoch: number) {
    await this.reloadPrivate(epoch);
    if (!this.live(epoch) || !this.api.has('trial.assets.list') || this.state.runtime?.tools === false) return;
    const library = await this.api.library();
    if (this.live(epoch)) this.patch({ library, cases: combineCases(library.cases, this.local) });
  }
  private async loadEnvironment(epoch: number, refreshModels = false) {
    // The host checks user activation for a catalog refresh. Send it on the click.
    const catalog = refreshModels && this.state.runtime?.tools ? this.fetchWorkModels(true) : undefined;
    await this.refreshRuntime(epoch);
    if (!this.live(epoch)) return;
    await Promise.all([this.reloadLibrary(epoch), catalog ?? this.fetchWorkModels()]);
  }
  private async refreshRuntime(epoch: number) {
    if (!this.api.has('trial.runtime.status')) return;
    const runtime = await this.api.runtime();
    if (this.live(epoch)) this.patch({ runtime });
  }
  dismiss = () => this.patch({ error: '', notice: '' });
  report = (error: unknown) => this.patch({ error: message(error), notice: '' });
  note = (notice: string) => this.patch({ notice, error: '' });
  private update(project: Project, immediate = false) {
    this.patch({ project, dirty: !this.panel, review: undefined });
    if (!this.panel) this.scheduleSave(immediate ? 0 : 180);
  }
  edit = (draft: Draft) => {
    if (this.panel || this.state.project.ticket || this.state.busy || this.state.loading) return;
    this.patch({
      error: '',
      notice: '',
      generationError: draft.script.source && !draft.script.text ? this.state.generationError : '',
    });
    this.update({ ...this.state.project, draft });
    this.rememberEdit(this.state.project);
  };
  replace = (draft: Draft = newDraft()) => {
    this.edit(draft);
    if (!this.panel && !this.state.loading && !this.state.project.ticket && !this.state.busy) {
      this.update({ ...this.state.project, latest: undefined, lastAI: undefined });
      this.rememberEdit(this.state.project);
    }
  };
  openCase = (row: SavedCase) => this.replace(fromCase(row));
  private scheduleSave(delay = 180) {
    clearTimeout(this.saveTimer);
    if (!this.state.workspace || this.state.conflict || this.panel || !this.state.visible) return;
    this.saveTimer = setTimeout(() => void this.flush().catch(() => {}), delay);
  }
  async flush(force = false) {
    clearTimeout(this.saveTimer);
    const epoch = this.cycle;
    const write = async () => {
      if (!this.live(epoch)) throw Error('项目已切换，请重新核对。');
      if (this.panel || !this.state.dirty) return;
      const { workspace, project, conflict } = this.state;
      if (!workspace || !this.api.has('storage.get') || !this.api.has('storage.set'))
        throw Error('请在本机项目中授权插件存储。');
      if (conflict && !force) throw Error('请先处理项目草稿冲突。');
      validateDraft(project.draft);
      const key = keyFor(workspace),
        stamp = id();
      const latest = await this.api.work.storage.get(key);
      if (!this.live(epoch)) return;
      if (!force && (readEnvelope(latest, workspace)?.stamp ?? '') !== this.savedStamp) {
        this.patch({ conflict: true, review: undefined });
        throw Error('其他页面更新了项目草稿，当前修改仍保留。');
      }
      await this.api.work.storage.set(key, jsonValue({ workspace, stamp, project }));
      if (workspace === this.state.workspace) {
        this.savedStamp = stamp;
        this.patch({ dirty: project !== this.state.project, draftError: '', conflict: false });
        this.rememberEdit(this.state.dirty ? this.state.project : undefined);
      }
    };
    const result = this.writes.then(write);
    this.writes = result.catch((error) => {
      if (this.live(epoch)) this.patch({ draftError: message(error) });
    });
    return result;
  }
  private async action(name: string, fn: (epoch: number) => Promise<void>) {
    if (this.state.busy || !this.state.visible || this.state.loading) return;
    const epoch = this.cycle;
    this.patch({ busy: name, error: '', notice: '' });
    try {
      await fn(epoch);
    } catch (error) {
      if (this.live(epoch)) {
        if (cancelled(error)) this.note(message(error));
        else this.report(error);
      }
    } finally {
      if (this.live(epoch)) this.patch({ busy: '' });
    }
  }
  closeReview = () => this.patch({ review: undefined });
  preview = (verify: boolean) =>
    this.action('preview', async (epoch) => {
      const { project } = this.state;
      if (project.ticket) return;
      const request = makeRequest(project.draft, verify);
      if (!this.api.supportsRuns()) throw Error(this.state.accessIssue || upgrade);
      await this.flush();
      if (!this.live(epoch)) return;
      const preview = await this.api.preview(request);
      if (!this.live(epoch) || this.state.conflict || this.state.project !== project) return;
      const { library } = this.state;
      const selected = library.models.find((m) => m.id === library.selected);
      if (!verify && selected?.work && selected.work !== preview.plan.model)
        throw Error('Work 模型已变更，请刷新运行环境后重新核对。');
      const review = { preview, request, version: project.draft.script.version };
      this.patch({ review });
    });
  start = () => this.action('start', (epoch) => this.requestRun(epoch, this.state.review));
  private async requestRun(epoch: number, review?: Review) {
    const { project, workspace } = this.state;
    if (!review || project.ticket || this.state.conflict || !this.api.supportsRuns()) return;
    const verify = review.preview.script;
    if (JSON.stringify(makeRequest(project.draft, verify)) !== JSON.stringify(review.request))
      throw Error('输入已变化，请重新核对。');
    this.closeReview();
    const context = await this.api.workspace();
    if (!this.live(epoch) || this.state.project !== project || this.state.conflict) return;
    if (!workspace || context?.workspaceId !== workspace) {
      void this.refresh();
      return;
    }
    const ticket = startTicket(project.draft, verify);
    this.lookupAttempts = 0;
    this.update({ ...project, ticket });
    try {
      await this.flush();
    } catch (e) {
      if (this.live(epoch)) this.update(project);
      throw e;
    }
    if (!this.live(epoch)) return;
    try {
      const runId = await this.api.start(review.preview.previewId, ticket.requestId);
      if (!this.live(epoch)) return;
      this.update(attachRun(this.state.project, ticket, runId), true);
      this.patch({ generationError: '', needsLookup: false });
    } catch (error) {
      if (!this.live(epoch)) return;
      if (launchRejected(error)) {
        this.update(project, true);
        if (message(error).includes('RUNTIME_')) void this.refreshRuntime(epoch).catch(() => {});
        throw error;
      }
      // The host might have submitted the request even when the reply timed out.
      this.patch({ needsLookup: true, syncError: '正在按原请求查询批次，未重复提交。' });
    }
    await this.sync();
  }
  private async saveProgress(ticket: Ticket, epoch: number, completed?: Run) {
    if (!this.panel || !ticket.runId || !this.live(epoch) || !this.api.has('storage.set')) return;
    const { workspace } = this.state;
    const value: PanelProgress = {
      workspace,
      requestId: ticket.requestId,
      runId: ticket.runId,
      stopping: ticket.stopping,
      completed,
    };
    try {
      await this.api.work.storage.set(progressKey(workspace), jsonValue(value));
    } catch (e) {
      if (this.live(epoch)) this.patch({ draftError: message(e) });
    }
  }
  private async resume(epoch: number) {
    const {
      workspace,
      project: { ticket },
    } = this.state;
    if (!ticket || !this.live(epoch)) return;
    try {
      const cached = (await this.api.work.storage.get(progressKey(workspace))) as unknown as PanelProgress | null;
      if (!this.live(epoch) || this.state.project.ticket?.requestId !== ticket.requestId) return;
      if (
        cached &&
        cached.workspace === workspace &&
        cached.requestId === ticket.requestId &&
        cached.runId &&
        (!ticket.runId || ticket.runId === cached.runId)
      ) {
        let project = attachRun(this.state.project, this.state.project.ticket, cached.runId);
        if (cached.stopping) project = { ...project, ticket: { ...project.ticket!, stopping: true } };
        // A reopened sidebar can display a terminal observation even offline.
        // Only the page re-reads the host verdict before deriving a draft.
        if (this.panel && cached.completed && !active(cached.completed.status)) {
          this.patch({ project: consume(project, checkRun(cached.completed, cached.runId)), syncError: '' });
          return;
        }
        this.patch({ project });
      }
    } catch (error) {
      if (this.live(epoch)) this.patch({ draftError: message(error) });
    }
    if (this.live(epoch)) await this.sync();
  }
  sync = async () => {
    const { ticket } = this.state.project,
      epoch = this.cycle;
    if (!ticket || this.syncing || !this.live(epoch)) return;
    clearTimeout(this.poll);
    this.syncing = true;
    try {
      const run = await this.api.get(ticket.runId ? { runId: ticket.runId } : { requestId: ticket.requestId });
      if (
        !this.live(epoch) ||
        ticket.requestId !== this.state.project.ticket?.requestId ||
        this.pendingStop === ticket.requestId
      )
        return;
      const prev = this.state.project;
      const next = consume(attachRun(prev, prev.ticket!, run.runId), run);
      this.lookupAttempts = 0;
      this.patch({ syncError: '', needsLookup: false });
      if (!next.ticket || !ticket.runId) this.update(next, true);
      else this.patch({ project: next });
      if (!next.ticket && this.panel)
        await this.saveProgress({ ...prev.ticket!, runId: run.runId }, epoch, next.latest);
      if (!next.ticket && !this.panel) {
        await this.flush().catch(() => {});
        if (!this.live(epoch)) return;
        if (this.shouldGenerate()) await this.generate();
        if (this.api.has('trial.assets.list'))
          await this.reloadLibrary(epoch).catch((e) => {
            if (this.live(epoch)) this.report(e);
          });
      }
    } catch (error) {
      if (this.live(epoch)) {
        this.lookupAttempts++;
        this.patch({ syncError: message(error), needsLookup: !ticket.runId });
      }
    } finally {
      if (this.live(epoch)) {
        this.syncing = false;
        if (this.state.project.ticket && this.lookupAttempts < 4)
          this.poll = setTimeout(() => void this.sync(), this.lookupAttempts ? 2400 : 950);
      }
    }
  };
  // Explicitly detach an unconfirmed request only after the user has checked Work history.
  detach = () => {
    if (!this.panel && this.state.needsLookup && !this.state.project.ticket?.runId && !this.state.busy) {
      clearTimeout(this.poll);
      this.update({ ...this.state.project, ticket: undefined }, true);
      this.patch({ needsLookup: false, syncError: '', notice: '已停止查询。若任务已启动，仍可从运行历史查看。' });
    }
  };
  stop = () =>
    this.action('stop', async (epoch) => {
      const { ticket } = this.state.project;
      if (!ticket?.runId || ticket.stopping) return;
      this.pendingStop = ticket.requestId;
      let result: unknown;
      try {
        result = await this.api.stop(ticket.runId);
      } finally {
        if (this.pendingStop === ticket.requestId) this.pendingStop = '';
      }
      if (!this.live(epoch) || this.state.project.ticket?.requestId !== ticket.requestId) return;
      if (result === false) throw Error('未能停止，请刷新批次状态。');
      const stopping = { ...ticket, stopping: true };
      this.update({ ...this.state.project, ticket: stopping }, true);
      await this.saveProgress(stopping, epoch);
      await this.sync();
    });
  private shouldGenerate() {
    const { draft, latest, ticket } = this.state.project;
    return (
      !ticket &&
      !!draft.script.source &&
      !draft.script.text &&
      draft.script.source.runId === latest?.runId &&
      latest?.status === 'passed' &&
      latest.rows[0]?.status === 'passed' &&
      latest.rows[0]?.mode === 'ai'
    );
  }
  generate = async () => {
    if (!this.shouldGenerate() || this.panel || this.state.busy === 'generate') return;
    const epoch = this.cycle;
    const { draft } = this.state.project;
    const { runId, rowId, input } = draft.script.source!;
    if (!sameTask(plan(draft.form).input, input)) return;
    this.patch({ generationError: '', busy: 'generate' });
    try {
      const text = await this.api.generated({ runId, rowId });
      if (!this.live(epoch) || draft !== this.state.project.draft || !this.shouldGenerate()) return;
      this.update({ ...this.state.project, draft: { ...draft, script: { ...draft.script, text } } }, true);
    } catch (error) {
      if (this.live(epoch)) this.patch({ generationError: message(error) });
    } finally {
      if (this.live(epoch)) this.patch({ busy: '' });
    }
  };
  fetchWorkModels = async (refresh = false) => {
    if (this.panel || !this.state.visible || !this.state.runtime?.tools || !this.api.has('model.list') || !this.api.has('trial.models.select')) return;
    const epoch = this.cycle;
    this.patch({ workModels: undefined, catalogError: '' });
    try {
      const workModels = await this.api.workModels(refresh);
      if (this.live(epoch)) this.patch({ workModels });
    } catch (error) {
      if (this.live(epoch)) this.patch({ catalogError: message(error) });
    }
  };
  configure = (modelId: string) =>
    this.action('model', async (epoch) => {
      const { library, project, workModels } = this.state;
      if (this.panel || project.ticket || !library.revision || project.jobId) return;
      const fromWork = modelId.startsWith('work/');
      if (fromWork) {
        if (!this.api.has('model.list') || !workSelection(modelId, workModels).valid)
          throw Error('所选模型或推理强度已不可用，请刷新状态后重新选择。');
      }
      const saved = fromWork ? library.models.find((m) => m.work === modelId) : undefined;
      this.closeReview();
      await this.api.model(library.revision, saved?.id ?? modelId);
      if (!this.live(epoch)) return;
      await this.reloadLibrary(epoch);
      if (!this.live(epoch)) return;
      const current = this.state.library;
      const selected = current.models.find((m) => m.id === current.selected);
      if (fromWork ? selected?.work !== modelId : modelId && modelId !== current.selected)
        throw Error('未能确认模型切换，请刷新运行环境。');
    });
  configureCustom = (model: CustomModel) =>
    this.action('model', async (epoch) => {
      if (this.panel || this.state.project.ticket || this.state.project.jobId) return;
      this.closeReview();
      await this.api.custom(this.state.library.revision, model);
      if (this.live(epoch)) await this.reloadLibrary(epoch);
    });
  setVideo = (video: VideoPolicy) =>
    this.action('video', async (epoch) => {
      const { library, project } = this.state;
      if (!library.revision || project.ticket || library.video === video) return;
      this.closeReview();
      await this.api.setVideo(library.revision, video);
      if (this.live(epoch)) await this.loadEnvironment(epoch);
    });
  checkEnvironment = () =>
    this.action('checkEnvironment', async (epoch) => {
      this.closeReview();
      await this.loadEnvironment(epoch, true);
    });
  ensure = (component: string) =>
    this.action('ensure', async (epoch) => {
      this.closeReview();
      const result = await this.api.ensure(component);
      if (!this.live(epoch)) return;
      if (!result?.id) throw Error('未能开始准备 Chromium，请刷新状态后重试。');
      this.patch({ job: result });
      this.update({ ...this.state.project, jobId: result.id }, true);
      await this.jobStatus(result.id, epoch);
    });
  private async jobStatus(jobId: string, epoch: number) {
    clearTimeout(this.jobTimer);
    try {
      const job = await this.api.progress(jobId);
      if (!this.live(epoch) || this.state.project.jobId !== jobId || job.id !== jobId) return;
      this.patch({ job });
      if (active(job.status)) this.jobTimer = setTimeout(() => void this.jobStatus(jobId, epoch), 1200);
      else {
        this.update({ ...this.state.project, jobId: undefined }, true);
        if (job.error) this.report(job.error);
        await this.loadEnvironment(epoch);
      }
    } catch (error) {
      if (this.live(epoch)) this.report(error);
    }
  }
  cancelInstall = () =>
    this.action('cancelInstall', async (epoch) => {
      const jobId = this.state.project.jobId;
      if (!jobId) return;
      await this.api.cancelInstall(jobId);
      if (this.live(epoch)) await this.jobStatus(jobId, epoch);
    });
  saveCase = (name: string) =>
    this.action('save', async (epoch) => {
      const { workspace, project, library } = this.state;
      const draft = { ...project.draft, name: name.trim() };
      validateDraft(draft);
      const asset = asAsset(draft);
      if (!workspace || this.state.conflict) throw Error('请先确认项目和草稿状态。');
      const useHost = this.api.has('trial.assets.save') && this.state.runtime?.tools !== false;
      const saved = useHost ? await this.api.save(library.revision, asset) : { ...asset, id: id() };
      if (!this.live(epoch)) return;
      if (!saved?.id) throw Error('未收到新用例编号，请先刷新用例列表。');
      const row: SavedCase = {
        asset: { ...asset, id: saved.id },
        script: asset.mode === 'script' ? draft.script : { text: '', version: 1 },
        browser: draft.form.browser,
        local: !useHost,
      };
      try {
        if (!this.api.has('storage.keys') || !this.api.has('storage.get') || !this.api.has('storage.set'))
          throw Error('请允许插件使用私有存储，再另存用例。');
        await this.api.work.storage.set(caseKey(workspace), caseValue(workspace, row));
        if (!this.live(epoch)) return;
        this.local = [row, ...this.local.filter((item) => item.asset.id !== row.asset.id)];
      } catch (error) {
        if (!useHost) throw error;
        this.report('用例已保存，未能缓存本机复跑关联。' + message(error));
      }
      if (!this.live(epoch)) return;
      this.patch({
        cases: [row, ...this.state.cases.filter((item) => item.asset.id !== row.asset.id)],
        notice: '已另存为新用例「' + asset.name + '」。',
      });
      this.update({ ...project, draft }, true);
      if (useHost) await this.reloadLibrary(epoch);
    });
  export = (directoryId: string) =>
    this.action('export', async (epoch) => {
      const result = await this.api.export(exportFile(asAsset(this.state.project.draft)), directoryId);
      if (this.live(epoch))
        this.note(
          result === true || (typeof result === 'object' && result?.saved)
            ? '已导出测试文件。'
            : '已取消导出，草稿已保留。',
        );
    });
  openPage = () =>
    this.action('openPage', async () => {
      await this.api.openPage();
    });
}
export type TrialState = ReturnType<TrialSession['snapshot']>;
