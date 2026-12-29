/** Work 1.5 起，首次安装或新增功能时默认开启。用户可在插件详情中逐项更改。 */
export type FeatureOptions = { defaultEnabled?: boolean };
export type PanelSurface = 'panel' | 'page' | 'editor';
export type PanelFrame = 'iframe' | 'react' | 'declarative';
/** 由 Work 渲染的纯数据界面，field 对应 storage:own 下的一个键。 */
export type DeclarativeView = { title: string; field: string } & (
  | { view: 'note' | 'list'; placeholder?: string }
  | { view: 'form'; fields: { id: string; label: string; type: 'text' | 'textarea' | 'switch' }[] }
  | { view: 'dashboard'; fields: { id: string; label: string }[] }
);
/** React 模式的默认导出组件接收实例专属的接口和当前可见性。 */
export type ReactPanelProps = { readonly work: PanelAPI; readonly visible: boolean };
/** contributes.panels 注册右侧的侧栏面板。 */
export type PanelContribution = FeatureOptions & { id: string; title: string; entry: string; frame?: PanelFrame; icon?: string };
/** leftSidebar 注册独立开关的菜单页面。省略的 entry 和 frame 沿用对应侧栏面板的值。 */
export type LeftSidebarLink = FeatureOptions & { panel: string; title: string; entry?: string; frame?: PanelFrame };
/** 顶层 commands 的斜杠命令和消息操作共用一个任务开关。 */
export type TaskCommand = FeatureOptions & {
  id: string;
  title: string;
  template: string;
  slash?: string;
  messageAction?: boolean;
};

/** Work 宿主接口使用的 JSON 值。声明能力后仍需由宿主检查权限。 */
export type JSONValue = string | number | boolean | null | JSONValue[] | { [key: string]: JSONValue };
export type Setting = string | number | boolean;
export type Disposable = { dispose(): void };
export type Listener<T> = (event: T) => void | Promise<void>;
export type RequestOptions = { signal?: AbortSignal };

/** work-plugin.json 顶层的 automationActions 条目。支持插件定时任务和成功后动作。 */
export type AutomationAction = FeatureOptions & { id: string; title: string; handler: 'storage.receive' | 'worklog.summarize' | 'worker.run' | 'build.pipeline' };
export type AutomationParams = Record<string, string | boolean>;
export type PluginAutomationPlan = { title: string; impact: string; write: boolean; params: AutomationParams };
export type PluginAutomationRequest =
  | { kind: 'preview'; input: AutomationParams }
  | { kind: 'run'; runId: string; plan: PluginAutomationPlan };
export type PluginAutomationReply = { plan: PluginAutomationPlan } | { ok: boolean; message: string } | { error: string };
export type AutomationReceipt = { runId: string; title: string; status: 'completed'; completedAt: number; result: string };
export type WorklogEntry = {
  id: string;
  kind: 'workbench' | 'automation' | 'orchestration';
  project: string;
  title: string;
  status: string;
  request?: string;
  result?: string;
  at: number;
};
export type WorklogDay = {
  date: string;
  revision: number;
  summary: string;
  notes: string;
  edited: boolean;
  preview: string;
  entries: WorklogEntry[];
};
export type WorklogCard = { date: string; count: number; text: string; notes: boolean; preview: boolean };
export type WorkModelSelection = { agent: string; model: string; effort?: string };
export type WorklogModel = { agent: string; model: string; label: string; default: boolean };
export type WorklogEdit = { date: string; revision: number; notes?: string; summary?: string; decision?: 'accept' | 'dismiss' };

/** Requires a sandboxed panel and the separate worklog:manage grant. Dates use local YYYY-MM-DD. */
export function getWorklogAPI(panel = getPanelAPI()) {
  const { host } = panel;
  if (!host.has('worklog.day')) throw new Error('请更新桌面应用，并在插件详情中授权工作日志');
  return {
    month: (month: string) => host.call('worklog.month', { month }) as Promise<{ cards: WorklogCard[]; warning: string }>,
    day: (date: string) => host.call('worklog.day', { date }) as Promise<WorklogDay>,
    edit: (change: WorklogEdit) => host.call('worklog.edit', change) as Promise<WorklogDay>,
    models: () => host.call('worklog.models') as Promise<WorklogModel[]>,
    generate: (date: string, agent: string, model: string, effort?: string) =>
      host.call('worklog.generate', { date, agent, model, ...(effort && { effort }) }) as Promise<WorklogDay>,
    exportMarkdown: (date: string) => host.call('worklog.export', { date }) as Promise<{ saved: boolean }>,
    openSource: (date: string, id: string) => host.call('worklog.openSource', { date, id }) as Promise<{ opened: boolean }>,
    onDidChange: (listener: () => void) => panel.on('worklog.changed', listener),
  };
}

type DataChanges = { onDidChange(listener: Listener<{ key: string }>): Disposable };
export interface PluginAPI {
  readonly api: { readonly major: 1; readonly minor: number };
  readonly host: {
    has(method: string): boolean;
    call(method: 'workspace.readContext'): Promise<{ workspaceId: string; branch: string; displayName: string } | null>;
    call(method: 'notifications.show', params: { title: string; body?: string }): Promise<{ delivered: boolean }>;
    call(method: string, params?: JSONValue, options?: RequestOptions): Promise<unknown>;
  };
  readonly storage: DataChanges & {
    get(key: string): Promise<JSONValue>;
    set(key: string, value: JSONValue): Promise<void>;
    delete(key: string): Promise<void>;
    keys(): Promise<string[]>;
  };
  readonly settings: DataChanges & {
    get(): Promise<Record<string, Setting | null>>;
    get(key: string): Promise<Setting | null | undefined>;
    set(key: string, value: Setting): Promise<void>;
  };
}

export interface PanelAPI extends PluginAPI {
  /** 右侧面板、左侧菜单整页或自定义编辑器。 */
  readonly surface: PanelSurface;
  /** 1.7 起，在当前项目的菜单缓存被淘汰后恢复显式保留的 JSON 数据。传 null 清除。 */
  readonly pageState?: { get(): JSONValue; set(value: JSONValue): void };
  readonly visible?: boolean;
  readonly host: PluginAPI['host'] & {
    /** Open Work's shared agent/model picker at an iframe-local button rectangle. No model is called. */
    call(method: 'model.pick', params: { agent?: string; model?: string; effort?: string; anchor: { x: number; y: number; width: number; height: number } }): Promise<WorkModelSelection | null>;
    /** 仅限可见右侧面板的用户操作，打开同一面板已声明的左侧菜单整页。 */
    call(method: 'work.openPage'): Promise<{ opened: true }>;
    /** 1.9 起，仅打开原生编辑器，不能直接保存或执行。 */
    call(method: 'work.openAutomation', params: {actionId:string; draft?:AutomationParams}): Promise<{opened:true}>;
    /** Opens the native task review. Launching and scheduling still require explicit approval. */
    call(method: 'task.openDraft', params: { taskId: string; input: string }): Promise<{ opened: true }>;
    /** Only opens an editable draft. Check host.has('work.openTask') on earlier hosts. */
    call(
      method: 'work.openTask',
      params: { command: string; input: string; destination: 'workbench' | 'orchestration' | 'automation' },
    ): Promise<{ opened: true }>;
  };
  readonly locale: string;
  /** 功能开关改变可用方法时触发。用 host.has 重新检查当前可用的入口。 */
  on(event: 'host.methodsChanged', listener: () => void): Disposable;
  /** 缓存的菜单页切换时触发。隐藏时暂停轮询，恢复时按需同步数据。 */
  on(event: 'visibility.changed', listener: Listener<{ visible: boolean }>): Disposable;
  on(event: 'theme', listener: Listener<{ colorScheme: 'light' | 'dark' }>): Disposable;
  on(event: string, listener: Listener<unknown>): Disposable;
  readonly plugin: {
    request(name: string, input?: JSONValue, options?: RequestOptions): Promise<unknown>;
    on(name: string, listener: Listener<unknown>): Disposable;
  };
}

/** 只有明确启用 trusted-worker 并通过信任确认的插件才会收到这个对象。 */
export interface WorkerAPI extends PluginAPI {
  /** 仅后台动作进程可用。preview 必须无副作用，run 按 runId 去重。 */
  readonly automations?: {
    handle(id: string, handler: (input: PluginAutomationRequest, ctx: {signal:AbortSignal}) =>
      PluginAutomationReply | Promise<PluginAutomationReply>): Disposable;
  };
  readonly storage: PluginAPI['storage'] & {
    compareAndSet?(key:string, expected:JSONValue, value:JSONValue):Promise<boolean>;
  };
  readonly grantedCapabilities: readonly string[];
  log(...args: unknown[]): void;
  readonly commands: {
    register(name: string, handler: (args: unknown, context: { signal: AbortSignal }) => unknown): Disposable;
  };
  readonly events: { on(event: string, listener: Listener<unknown>): Disposable };
  readonly hooks: {
    on(event: string, handler: (payload: unknown, next: (payload?: JSONValue) => unknown) => unknown): Disposable;
  };
  readonly panels: {
    /** surface 保留原贡献类型，1.5 起 view 与发起请求的 getPanelAPI().surface 对应。 */
    handle(
      name: string,
      handler: (
        input: unknown,
        context: { panel: { id: string; surface: string; view?: PanelSurface }; signal: AbortSignal },
      ) => unknown,
    ): Disposable;
    post(event: string, payload: JSONValue, options?: { panel?: string }): void;
  };
}

/** 启动可见时的工作。隐藏或销毁时清理定时器和订阅，返回时重新启动。 */
export function whilePanelVisible(work: PanelAPI, start: () => () => void): Disposable {
  let stop: (() => void) | undefined;
  const update = ({ visible }: { visible: boolean }) => {
    if (visible) stop ??= start();
    else {
      stop?.();
      stop = undefined;
    }
  };
  update({ visible: work.visible ?? true });
  const listener = work.on('visibility.changed', update);
  return { dispose() { listener.dispose(); update({visible:false}); } };
}

export function getPanelAPI(): PanelAPI {
  const api = (globalThis as typeof globalThis & { work?: PanelAPI }).work;
  if (api?.api.major !== 1) throw new Error('请在 Work 桌面端的插件面板中打开此页面');
  return api;
}
