import type { ComponentType, ReactNode } from 'react';
/** 首次安装或新增功能时默认开启。用户可在插件详情中逐项更改。 */
export type FeatureOptions = { defaultEnabled?: boolean };
export type PanelSurface = 'panel' | 'page' | 'editor';
export type PanelFrame = 'iframe' | 'react' | 'declarative';
/** 由 Work 渲染的纯数据界面，field 对应 storage:own 下的一个键。 */
export type DeclarativeDataView = { title: string; field: string } & (
  | { view: 'note'; placeholder?: string }
  | { view: 'list'; placeholder?: string }
  | { view: 'form'; fields: { id: string; label: string; type: 'text' | 'textarea' | 'switch' }[] }
  | { view: 'dashboard'; fields: { id: string; label: string }[] }
);
/** React 模式的默认导出组件接收实例专属的接口和当前可见性。 */
export type ReactPanelProps = {
  readonly work: PanelAPI;
  readonly visible: boolean;
  readonly ui: WorkUI;
  readonly route?: JSONValue | undefined;
};
/** contributes.panels 注册右侧的侧栏面板。 */
export type PanelContribution = FeatureOptions & { id: string; title: string; entry: string; frame?: PanelFrame; icon?: string };
/** contributes.previewProviders 的每个入口独立运行，只能读取当前预览文件。 */
export type PreviewProviderContribution = FeatureOptions & {
  id: string;
  title?: string;
  entry: string;
  extensions: string[];
  frame?: 'iframe';
};
export type PreviewProviderAPI = {
  readonly name: string;
  readonly size: number;
  readonly maxChunkSize: number;
  read(offset: number, length: number): Promise<ArrayBuffer>;
  ready(): void;
  fail(message: string): void;
};
export type PreviewReference = { fileRef: string };
export type PreviewStatus = { status: 'available' | 'installable' | 'disabled' | 'unsupported' };
export type PreviewSession = { sessionId: string };
export type PreviewTarget = 'inline' | 'dialog' | 'tab';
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

/** 只读 MCP 工具，由应用级可信 Worker 处理。 */
export type MCPToolContribution = {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties?: Record<string, JSONValue>; required?: string[]; additionalProperties?: boolean };
};
export type MCPServerContribution = FeatureOptions & {
  id: string;
  title: string;
  panel: string;
  tools: MCPToolContribution[];
};
export type MCPHandler = Parameters<WorkerAPI['panels']['handle']>[1];
/** 清单必须声明对应工具；注册本身不会开启 MCP。处理函数应验证输入、只读并响应 signal。 */
export function registerMCPTools(work: WorkerAPI, server: string, handlers: Record<string, MCPHandler>): Disposable {
  const valid = (id: string) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length <= 64;
  if (
    !work.service ||
    !valid(server) ||
    !Object.keys(handlers).length ||
    Object.entries(handlers).some(([name, handler]) => !valid(name) || name.length > 32 || typeof handler !== 'function')
  ) {
    throw new Error('MCP 需要应用级 Worker、有效服务 ID 和工具处理函数');
  }
  const registrations: Disposable[] = [];
  try {
    for (const [name, handler] of Object.entries(handlers))
      registrations.push(work.panels.handle('work.mcp.' + server + '.' + name, handler));
  } catch (error) {
    for (const registration of registrations) registration.dispose();
    throw error;
  }
  return {
    dispose() {
      for (const registration of registrations.splice(0)) registration.dispose();
    },
  };
}

/** Work 宿主接口使用的 JSON 值。声明能力后仍需由宿主检查权限。 */
export type JSONValue = string | number | boolean | null | JSONValue[] | { [key: string]: JSONValue };
export type Setting = string | number | boolean;
export type Disposable = { dispose(): void };
export type Listener<T> = (event: T) => void | Promise<void>;
export type RequestOptions = { signal?: AbortSignal };

/** work-plugin.json 顶层的 automationActions 条目。支持插件定时任务和成功后动作。 */
export type AutomationAction = FeatureOptions & {
  id: string;
  title: string;
  handler: 'storage.receive' | 'worklog.summarize' | 'worker.run' | 'build.pipeline';
};
export type AutomationParams = Record<string, string | boolean>;
export type PluginAutomationPlan = { title: string; impact: string; write: boolean; params: AutomationParams };
export type PluginAutomationRequest =
  { kind: 'preview'; input: AutomationParams } | { kind: 'run'; runId: string; plan: PluginAutomationPlan };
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

/** testing:desktop 仅限 sandboxed-ui 的 iframe。侧栏只能查询和停止。 */
export type DesktopAction = 'press' | 'fill' | 'check' | 'up' | 'down' | 'left' | 'right';
export type DesktopTemplate = { action: DesktopAction; name: string };
export type DesktopStep = DesktopTemplate & { line: number; value: string };
export type DesktopScheme = { id: string; name: string; revision: number; updated: number; steps: DesktopTemplate[] };
export type DesktopRunStatus = 'queued' | 'running' | 'stopping' | 'passed' | 'failed' | 'stopped' | 'unknown';
export type DesktopTimelineRow = {
  rowId: string;
  seq: number;
  line: number;
  action: DesktopAction;
  at: number;
  duration: number;
  status: DesktopRunStatus | 'pending' | 'skipped';
  category?: string;
};
export type DesktopRun = {
  runId: string;
  status: DesktopRunStatus;
  started: number;
  duration: number;
  total: number;
  current: number;
  revision?: number;
  modified?: boolean;
  rows: DesktopTimelineRow[];
  unsaved?: boolean;
};
export type DesktopControl = { name: string; role: string; kind: 'press' | 'fill' | 'text' | 'vertical' | 'horizontal' };
/** 只返回所选应用和本次授权。未选应用、原生引用和确认凭据不进入插件。 */
export type DesktopMethods = {
  'testing.desktop.status': [
    {},
    { platform: string; version: string; supported: boolean; granted: boolean; authorized: boolean },
  ];
  'testing.desktop.select': [{}, { sessionId: string; app: string } | null];
  'testing.desktop.read': [
    { sessionId: string; cursor?: number },
    { window: string; controls: DesktopControl[]; truncated: boolean; next?: number },
  ];
  'testing.desktop.close': [{ sessionId: string }, boolean];
  'testing.desktop.retryRecord': [{ runId: string }, boolean];
  'testing.assets.list': [{ cursor?: number }, { items: DesktopScheme[]; total: number; next?: number }];
  'testing.assets.save': [Omit<DesktopScheme, 'updated'>, DesktopScheme];
  'testing.assets.delete': [{ id: string; revision: number }, boolean];
  'testing.runs.preview': [
    { sessionId: string; planId?: string; version?: number; steps: DesktopStep[] },
    { previewId: string; expires: number; total: number },
  ];
  'testing.runs.start': [{ previewId: string; requestId: string }, { runId: string }];
  'testing.runs.get': [{ runId: string } | { requestId: string } | { current: true }, DesktopRun | null];
  'testing.runs.stop': [{ runId: string }, boolean];
  'testing.reports.list': [
    { cursor?: number; size?: number },
    { items: (Omit<DesktopRun, 'rows'> & { rows: null })[]; total: number },
  ];
  'testing.replay.list': [
    { runId: string; rowId: string; cursor?: number; size?: number },
    {
      items: { seq: number; source: 'desktop'; title: string; status: string; category: string; at: number; duration: number }[];
      total: number;
      nextCursor?: number;
    },
  ];
  'testing.drafts.importSelection': [{}, { text: string }];
};

type DataChanges = { onDidChange(listener: Listener<{ key: string }>): Disposable };
/** 仅可信 Worker 可调用 project.roots / project.linked。
 * workspace:read 统一授权覆盖 Work 当前已加入及以后加入的项目。
 * roots 是实时范围，linked 仅为业务子集；不得把路径缓存当作持续授权。
 */
export type WorkProjectRoot = { id: string; name: string; path: string };
export type WorkDirectory = WorkProjectRoot & { available: boolean };
export interface PluginAPI {
  readonly api: { readonly protocol: 0; readonly major: 0; readonly minor: number; readonly patch: number };
  readonly host: {
    has(method: string): boolean;
    describe(method: string): { method: string; available: boolean; reason: 'UNAVAILABLE' | null };
    request(
      input: { id: string; method: string; params?: JSONValue },
      options?: RequestOptions,
    ): Promise<{ id: string; ok: true; result: unknown } | { id: string; ok: false; error: { code: string; message: string } }>;
    call(method: 'directory.list', params?: Record<string, never>): Promise<WorkDirectory[]>;
    /** 仅 iframe 中的主动用户操作可选择或移除目录。 */
    call(method: 'directory.select', params?: Record<string, never>): Promise<{ changed: boolean }>;
    call(method: 'directory.remove', params: { id: string }): Promise<{ changed: boolean }>;
    call(method: 'project.roots' | 'project.linked', params?: Record<string, never>): Promise<WorkProjectRoot[]>;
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
  /** 在当前项目的菜单缓存被淘汰后恢复显式保留的 JSON 数据。传 null 清除。 */
  readonly pageState?: { get(): JSONValue; set(value: JSONValue): void };
  readonly visible?: boolean;
  readonly host: {
    /** 当前工作区的单文件引用，仅限已授权 workspace:read 的面板。引用不能跨实例转交。 */
    call(method: 'preview.file', params: { path: string }, options?: RequestOptions): Promise<PreviewReference>;
    /** 为插件自己的 UTF-8 文本创建临时引用，无需工作区权限。 */
    call(
      method: 'preview.create',
      params: { name: string; content: string },
      options?: RequestOptions,
    ): Promise<PreviewReference>;
    call(method: 'preview.resolve', params: PreviewReference, options?: RequestOptions): Promise<PreviewStatus>;
    call(
      method: 'preview.open',
      params: PreviewReference & { target?: PreviewTarget },
      options?: RequestOptions,
    ): Promise<PreviewSession>;
    call(method: 'preview.close', params: PreviewSession, options?: RequestOptions): Promise<{ closed: boolean }>;
    /** authenticated plugin-owned workspace panes and routes. */
    call(method: 'work.panes', params: { tasks: ExecutionTaskBinding[]; allocate?: boolean }): Promise<unknown>;
    call(method: 'work.paneState', params: { id: string; draft: boolean; deliveryOpen: boolean }): Promise<unknown>;
    call(method: 'work.openSession', params: { sessionRef: string }): Promise<{ opened: true }>;
    call(method: 'work.navigate', params: { route: JSONValue }): Promise<{ opened: true }>;
    /** Open one owned execution in a workspace pane, preserving occupied panes. */
    call(method: 'work.openTaskPane', params: { task: ExecutionTaskBinding }): Promise<{ opened: true }>;
    /** Open Work's shared agent/model picker at a panel-local button rectangle. No model is called. */
    call(
      method: 'model.pick',
      params: {
        agent?: string;
        model?: string;
        effort?: string;
        anchor: { x: number; y: number; width: number; height: number };
      },
    ): Promise<WorkModelSelection | null>;
    /** 先通过 host.has 检查能力。start 超时后仅按原 requestId 查询，禁止自动重发。 */
    call<M extends keyof DesktopMethods>(
      method: M,
      params: { kind: 'desktop' } & DesktopMethods[M][0],
    ): Promise<DesktopMethods[M][1]>;
    /** 仅限可见右侧面板的用户操作，打开同一面板已声明的左侧菜单整页。 */
    call(method: 'work.openPage'): Promise<{ opened: true }>;
    /** 仅打开原生编辑器，不能直接保存或执行。 */
    call(method: 'work.openAutomation', params: { actionId: string; draft?: AutomationParams }): Promise<{ opened: true }>;
    /** Opens the native task review. Launching and scheduling still require explicit approval. */
    call(method: 'task.openDraft', params: { taskId: string; input: string }): Promise<{ opened: true }>;
    /** Only opens an editable draft. Check host.has('work.openTask') on earlier hosts. */
    call(
      method: 'work.openTask',
      params: { command: string; input: string; destination: 'workbench' | 'orchestration' | 'automation' },
    ): Promise<{ opened: true }>;
  } & PluginAPI['host'];
  readonly locale: string;
  /** 功能开关改变可用方法时触发。用 host.has 重新检查当前可用的入口。 */
  on(event: 'host.methodsChanged', listener: () => void): Disposable;
  /** 缓存的菜单页切换时触发。隐藏时暂停轮询，恢复时按需同步数据。 */
  on(event: 'visibility.changed', listener: Listener<{ visible: boolean }>): Disposable;
  /** 无窗口正文，收到通知后仍须按项目和批次重新查询。 */
  on(event: 'testing.runs.changed', listener: () => void): Disposable;
  on(event: 'theme', listener: Listener<{ colorScheme: 'light' | 'dark' }>): Disposable;
  on(event: string, listener: Listener<unknown>): Disposable;
  readonly plugin: {
    request(name: string, input?: JSONValue, options?: RequestOptions): Promise<unknown>;
    on(name: string, listener: Listener<unknown>): Disposable;
  };
}

/** 只有明确启用 trusted-worker 并通过信任确认的插件才会收到这个对象。 */
export interface WorkerAPI extends PluginAPI {
  /** application service, kept alive across projects and windows. */
  readonly service?: {
    readonly scope: 'application';
    readonly protocol: 0;
    readonly dataDirectory: string;
    readonly draining?: boolean;
    onDrain(handler: (reason: string) => unknown | Promise<unknown>): Disposable;
    status(handler: () => { active: number } | Promise<{ active: number }>): Disposable;
  };
  /** 仅后台动作进程可用。preview 必须无副作用，run 按 runId 去重。 */
  readonly automations?: {
    handle(
      id: string,
      handler: (
        input: PluginAutomationRequest,
        ctx: { signal: AbortSignal },
      ) => PluginAutomationReply | Promise<PluginAutomationReply>,
    ): Disposable;
  };
  readonly storage: PluginAPI['storage'] & {
    compareAndSet?(key: string, expected: JSONValue, value: JSONValue): Promise<boolean>;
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
    /** surface 保留原贡献类型，起 view 与发起请求的 getPanelAPI().surface 对应。 */
    handle(
      name: string,
      handler: (
        input: unknown,
        context: {
          panel: {
            id: string;
            surface: string;
            view?: PanelSurface;
            /** chat frames only. */ instance?: string;
            windowId?: number;
          };
          signal: AbortSignal;
        },
      ) => unknown,
    ): Disposable;
    post(event: string, payload: JSONValue, options?: { panel?: string }): void;
  };
}

/** 页面可见时启动工作，隐藏时调用清理函数，返回时重新启动。卸载时调用 dispose()。 */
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
  return {
    dispose() {
      listener.dispose();
      update({ visible: false });
    },
  };
}

export function getPanelAPI(): PanelAPI {
  const api = (globalThis as typeof globalThis & { work?: PanelAPI }).work;
  if (api?.api?.protocol !== 0 || api.api.major !== 0 || !api.host) throw new Error('请在 Work 桌面端的插件面板中打开此页面');
  return api;
}

/** 仅在 previewProviders 的沙箱入口中可用。该入口不提供普通面板接口。 */
export function getPreviewProviderAPI(): PreviewProviderAPI {
  const work = (
    globalThis as typeof globalThis & { work?: { surface: string; api: PluginAPI['api']; preview?: PreviewProviderAPI } }
  ).work;
  if (work?.surface !== 'preview' || work.api?.protocol !== 0 || !work.preview) throw new Error('请在 Work 文件预览中打开此页面');
  return work.preview;
}

/** host-owned complete conversation. Provider is a fixed Worker handler. */
export type DeclarativeChatView = {
  view: 'chat';
  extends: 'work.workspace.chat@0';
  title: string;
  provider: string;
  /** Optional registered iframe panel for document management. */
  tools?: string;
};
export type DeclarativeView = DeclarativeDataView | DeclarativeChatView;
/** Only verified text and bounded, structured business data reach the shared transcript. */
export type ChatProviderResult = {
  markdown: string;
  citations?: { id: string; title: string; detail?: string; input: JSONValue; evidence?: JSONValue }[];
  procedure?: {
    title: string;
    items: { kind: string; text: string; title?: string; ref?: number; variant?: string; requires?: string }[];
  };
  warnings?: string[];
  evidence?: JSONValue;
};
export type ChatProviderState = {
  revision: string;
  controls?: { id: string; label: string; value: string; options: { value: string; label: string }[] }[];
  model?: { key: string; agent: string; model: string; effort?: string };
  modelLabel?: string;
};
export type ChatProviderReply = {
  result?: ChatProviderResult;
  state?: ChatProviderState;
  generation?: { prompt: string };
  preview?: { title: string; content: string } | { title: string; path: string };
  draft?: { taskId: string; input: string };
};
export type ChatProviderInput = {
  op: 'state' | 'configure' | 'submit' | 'update' | 'complete' | 'release' | 'document' | 'evidence';
  requestId?: string;
  query?: string;
  history?: string[];
  controls?: Record<string, string>;
  text?: string;
  model?: { agent: string; model: string; effort?: string };
  input?: JSONValue;
};

export type ChatProviderEvent = { instance: string; requestId: string; sequence: number; reply: ChatProviderReply };

/** controlled host chat; business messages and persistence belong to the plugin. */
export type WorkChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  markdown: string;
  timestamp: number;
  streaming?: boolean;
  failed?: boolean;
  stopped?: boolean;
};
/** the plugin owns the reply target and clears it after a successful send. */
export type WorkChatReplyTarget = {
  messageId: string;
  author: 'user' | 'agent';
  excerpt: string;
  agentLabel?: string;
};
export type WorkChatSendContext = { replyTo?: WorkChatReplyTarget };
export type WorkChatProps = {
  id: string;
  title: string;
  placeholder?: string;
  messages: WorkChatMessage[];
  draft: string;
  onDraft(value: string): void;
  onSend(value: string, context?: WorkChatSendContext): void;
  onStop?(): void;
  onRetry?(messageId: string): void;
  canRetry?(messageId: string): boolean;
  reply?: {
    target: WorkChatReplyTarget | null;
    onChange(target: WorkChatReplyTarget | null): void;
  };
  working?: boolean;
  disabled?: string;
  visible?: boolean;
  toolbar?: ReactNode;
  renderMessage?(message: WorkChatMessage): ReactNode;
};
/** Host-owned workspace conversations are created as drafts, never sent on open. */
export type WorkWorkspaceChatInput = {
  id: string;
  title: string;
  path: string;
  branch?: string;
  agent?: string;
  model?: string;
  effort?: string;
  messages?: WorkChatMessage[];
};
export type WorkWorkspaceChatTarget = { groupId: string; tabId: string };
export type WorkUI = {
  readonly Chat: ComponentType<WorkChatProps>;
  readonly WorkspaceChat: ComponentType<WorkWorkspaceChatTarget>;
  readonly FilePreview: ComponentType<PreviewReference>;
};
export type ApplicationService = { scope: 'application'; protocol: 0 };
/** Worker-only private execution methods always enforce plugin ownership in Work. */
export const applicationServiceProtocol = 0 as const;

export type VerificationStatus = 'pending' | 'running' | 'waiting_human' | 'passed' | 'failed' | 'interrupted' | 'stale';
export interface TaskVerification {
  artifacts?: { path: string; nonempty?: boolean; format?: '' | 'json' | 'text' | 'markdown' }[];
  commands?: { argv: string[]; timeoutSeconds: number }[];
  manual?: boolean;
}
export interface VerificationRecord {
  dispatchId: string;
  version: string;
  revision: number;
  status: string;
  evidence: { check: string; passed: boolean; detail: string }[];
  reason?: string;
}
export interface VerificationOperation {
  ref: ExecutionTaskRef;
  version: string;
  revision: number;
  requestId: string;
  pass: boolean;
  reason: string;
}

export interface ExecutionTaskBinding {
  verification?: VerificationRecord;
  profileId: string;
  originSeq?: number;
  requiresWeb?: boolean;
  target?: ExecutionScope;
  saving?: boolean;
  ref: ExecutionTaskRef;
  createdAt: number;
  completedAt: number;
  topicId: string;
  goal: string;
  scope: ExecutionScope;
  scheduled: boolean;
  owner: boolean;
  unclaimed: boolean;
  ready: boolean;
  held: boolean;
  pauseable: boolean;
  status: string;
  index: number;
  total: number;
  name: string;
  agent: string;
  model: string;
  prompt: string;
  dependsOn: number[];
  permission: string;
  error: string;
  revision: number;
}

export interface ExecutionTaskRef {
  runId: string;
  taskId: string;
  dispatchId: string;
}

export interface ExecutionScope {
  projectPath: string;
  workspacePath: string;
  branch: string;
  identity: string;
}
