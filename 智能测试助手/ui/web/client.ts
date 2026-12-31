import { getPanelAPI, type JSONValue, type PanelAPI } from '../../src/sdk.ts';
import { Reviews, type Review } from './reviews.ts';
import { LocalLibrary } from './library.ts';
import {
  bytes,
  errorText,
  normalizeAssets,
  token,
  type Assets,
  type Dataset,
  type Environment,
  type Finding,
  type Group,
  type Install,
  type Job,
  type Launch,
  type Preview,
  type Quality,
  type Replay,
  type Reports,
  type Revision,
  type RowRef,
  type Run,
  type Runtime,
  type Settings,
  type Shared,
  type Suite,
  type Timed,
  type WebCase,
} from './model.ts';
import { previewProblem, reviewKey, validatePreview } from './planning.ts';
import type { VideoBatch } from '../core/client.ts';

export type ProjectAnchor = { x: number; y: number; width: number; height: number };
export interface Changes {
  'assets.save': { case: WebCase };
  'assets.group': { project: Group };
  'assets.move': { ids: string[]; id: string };
  'assets.dataset': { dataset: Dataset };
  'assets.shared': { shared: Shared };
  'assets.environment': { environment: Environment };
  'assets.suite': { suite: Suite };
  'assets.delete': { kind: 'case' | 'shared' | 'dataset' | 'environment' | 'suite' | 'group'; id: string };
  'assets.login': { id: string; action: 'save' | 'delete' };
  'assets.import': { text: string; ids: string[] };
  'assets.settings': { settings: Settings };
  'models.select': { id: string };
  'models.remove': { id: string };
  'schedule.set': { enabled: boolean; timed: Timed; previewId?: string };
}
interface Operations {
  'assets.list': [{}, Assets];
  'assets.versions': [{ id: string }, Revision[]];
  'runs.preview': [{ request: Launch }, Preview];
  'runs.start': [{ previewId: string; requestId: string }, { runId: string }];
  'runs.get': [{ runId: string; size?: number; cursor?: number } | { requestId: string }, Run];
  'runs.stop': [{ runId: string }, boolean];
  'reports.list': [{ cursor: number; size: number }, Reports];
  'reports.quality': [
    {
      quality: {
        days: number;
        kind: 'web';
        offset: number;
        projectID?: string;
        environmentID?: string;
        tag?: string;
        owner?: string;
        priority?: string;
        failure?: string;
      };
    },
    Quality,
  ];
  'reports.diagnose': [{ runId: string; baseId?: string }, Finding[]];
  'replay.list': [RowRef & { cursor?: number; size?: number }, Replay];
  'replay.image': [RowRef & ({ seq: number } | { kind: 'screenshot' }), string];
  'video.read': [RowRef & { offsetMs: number; token?: string }, VideoBatch];
  'video.close': [{ token: string }, unknown];
  'visual.image': [RowRef & { kind: 'base' | 'diff' }, string];
  'visual.approve': [RowRef & { key: string }, boolean];
  'drafts.importSelection': [{}, { text: string }];
  'drafts.generated': [RowRef, string];
  'runtime.status': [{}, Runtime];
  'runtime.ensure': [{ component: string }, Runtime | Install];
  'runtime.progress': [{ id: string }, Install];
  'runtime.cancel': [{ id: string }, boolean];
  'capture.start': [{ origin: string }, { jobId: string }];
  'capture.finish': [{ jobId: string }, Job];
  'jobs.get': [{ jobId: string }, Job];
  'jobs.cancel': [{ jobId: string }, Job];
}
type Operation = keyof Operations | keyof Changes;
export function desktop(): PanelAPI | undefined {
  try {
    return getPanelAPI();
  } catch {
    return undefined;
  }
}
export type Source = 'runner' | 'local' | 'memory';
export class Client {
  readonly work?: PanelAPI;
  source: Source = 'memory';
  display = '';
  needsProject = false;
  readonly reviews = new Reviews();
  local = new LocalLibrary();
  visible = true;
  generation = 0;
  private ready = false;
  constructor(work?: PanelAPI) {
    this.work = work;
    this.visible = work?.visible ?? true;
  }
  resetProject() {
    this.reviews.answer();
    this.generation++;
    this.ready = false;
    this.source = 'memory';
    this.display = '';
    this.needsProject = false;
    this.local = new LocalLibrary();
  }
  has(method: Operation) {
    if (method === 'drafts.importSelection') return !!this.work?.host.has('testing.drafts.importSelection');
    if (this.work?.surface === 'panel' && !['reports.list', 'runs.get', 'runs.stop', 'video.close'].includes(method)) return false;
    return !!this.work?.host.has('plugin.request') && !!this.work.plugin?.request;
  }
  get canRun() {
    return this.source === 'runner' && this.has('runs.preview') && this.has('runs.start') && this.has('runs.get');
  }
  get canChat() {
    return !!this.work?.host.has('work.openTask');
  }
  get canOpen() {
    return !!this.work?.host.has('work.openPage');
  }
  get canChooseProject() {
    return this.work?.surface === 'page' && this.work.host.has('work.openProjectPicker');
  }
  async chooseProject(anchor?: ProjectAnchor) {
    if (!this.visible || !this.canChooseProject) throw Error('请在 Work 工作区中切换项目');
    await this.work!.host.call('work.openProjectPicker', anchor && { anchor });
  }
  get unavailable() {
    if (!this.work) return '在 Work 中打开此插件后可连接测试服务。此处仅临时编辑，请及时导出。';
    if (this.source === 'local') return '请在 Work 中启用并信任插件运行服务，检查外部运行组件。已保存的本地用例仍保留在当前项目。';
    return '请在 Work 中检查测试组件和当前项目授权。';
  }
  private async invoke(method: Operation, input: object, signal?: AbortSignal) {
    if (!this.visible) throw Error('页面已隐藏，请返回后重新核对');
    if (!this.work || !this.has(method)) throw Error(this.unavailable);
    const generation = this.generation;
    let out = method === 'drafts.importSelection'
      ? await this.work.host.call('testing.' + method, input as JSONValue, { signal })
      : await this.work.plugin.request('web.' + method, input as JSONValue, { signal });
    signal?.throwIfAborted();
    if (out && typeof out === 'object' && 'review' in out) {
      const review = (out as { review: Review }).review;
      const fields = await this.reviews.ask(review, signal);
      if (!fields || !this.visible || this.generation !== generation) {
        await this.work.plugin.request('web.review.cancel', { ticket: review.ticket }).catch(() => {});
        throw Error('已取消操作');
      }
      out = await this.work.plugin.request('web.review.confirm', { ticket: review.ticket, fields }, { signal });
    }
    signal?.throwIfAborted();
    if (this.generation !== generation) throw Error('工作区权限已变化，请刷新后核对');
    return out;
  }
  async call<K extends keyof Operations>(method: K, params: Operations[K][0], signal?: AbortSignal): Promise<Operations[K][1]> {
    return (await this.invoke(method, params, signal)) as Operations[K][1];
  }
  async closeVideo(token: string) {
    if (this.work?.plugin?.request) await this.work.plugin.request('web.video.close', { token }).catch(() => {});
  }
  async open(panel = false) {
    if (!this.visible) throw Error('请在可见页面中刷新');
    const generation = this.generation;
    // Only the host can select a different project. Never use its display
    // name as a storage key or as a replacement for the workspace identity.
    if (!panel && this.work?.host.has('work.currentProject')) {
      const project = await this.work.host.call('work.currentProject');
      if (generation !== this.generation || !this.visible) throw Error('工作区权限已变化，请刷新后核对');
      this.display = project && typeof project === 'object' && 'displayName' in project && typeof project.displayName === 'string'
        ? project.displayName : '';
      this.needsProject = !project;
      if (!project) throw Error('请先选择并授权当前工作区项目。');
    }
    if (!this.ready) {
      if (this.has('assets.list') || (panel && this.has('reports.list'))) this.source = 'runner';
      else if (
        this.work?.host.has('workspace.readContext') &&
        this.work.host.has('storage.get') &&
        this.work.host.has('storage.set')
      ) {
        const name = await this.local.connect(this.work);
        if (generation !== this.generation) throw Error('工作区项目已切换');
        this.display ||= name;
        this.source = 'local';
      }
      // Wait for initial permission if a Work editor starts with no grants.
      this.ready = this.source !== 'memory' || !this.work;
    }
    // Never silently switch to a second library after a permission change.
    if (panel && this.source === 'runner' && !this.has('assets.list')) return normalizeAssets({ revision: 'monitor' });
    if (this.source === 'runner') return normalizeAssets(await this.call('assets.list', {}));
    return this.local.load();
  }
  async selection() {
    const reply = await this.call('drafts.importSelection', {});
    if (typeof reply?.text !== 'string' || !reply.text.trim() || bytes(reply.text) > 120 * 1024)
      throw Error('请选择 120 KiB 以内的聊天回复片段');
    return reply.text;
  }
  async versions(id: string) {
    return this.source === 'runner' ? ((await this.call('assets.versions', { id })) ?? []) : this.local.versions(id);
  }
  async write<K extends keyof Changes>(method: K, data: Changes[K], revision: string) {
    if (!revision || !this.visible) throw Error('请先重新读取当前项目');
    if (this.source === 'runner') return this.invoke(method, { ...data, revision });
    const result = await this.local.write({ method, data } as Parameters<LocalLibrary['write']>[0], revision);
    // Stay on a populated temporary library until the user can export it.
    this.ready = true;
    return result;
  }
  async preview(request: Launch) {
    if (!this.canRun) throw Error(this.unavailable);
    const result = await this.call('runs.preview', { request });
    validatePreview(result, request);
    return result;
  }
  async withOrigins(request: Launch, preview: Preview, keep: string[]) {
    if (previewProblem(preview)) throw Error(previewProblem(preview));
    const missing = preview.plan.unmapped ?? [];
    if (missing.some((site) => !keep.includes(site))) throw Error('请逐项核对未映射站点');
    if (!missing.length) return preview;
    const next = await this.preview({ ...request, keepOrigins: [...missing] });
    if (reviewKey(next) !== reviewKey(preview)) throw Error('预览已变化，请重新核对运行条件');
    return next;
  }
  async start(previewId: string, requestId = token()) {
    try {
      const { runId } = await this.call('runs.start', { previewId, requestId });
      if (!runId) throw Error('未收到批次标识，请先核对历史');
      return runId;
    } catch (cause) {
      if (!/超时|timed?\s*out|timeout/i.test(errorText(cause))) throw cause;
      // A timeout can occur after acceptance. Look up this exact request, never submit twice.
      const recovered = await this.call('runs.get', { requestId }).catch(() => undefined);
      if (!recovered?.runId) throw Error('无法确定是否已开始，请核对历史，未重复提交');
      return recovered.runId;
    }
  }
  async openPage() {
    if (!this.visible || !this.canOpen) throw Error('请在插件详情启用菜单面板');
    await this.work!.host.call('work.openPage');
  }
  async chat(input: string) {
    if (!this.visible || !this.canChat) throw Error('请在插件详情启用聊天任务并授权');
    if (!input.trim() || bytes(input) > 65536) throw Error('请选择 64 KiB 以内的材料');
    await this.work!.host.call('work.openTask', { command: 'web-draft', input, destination: 'workbench' });
  }
}
