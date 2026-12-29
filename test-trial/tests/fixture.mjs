// A deterministic contract double. Only tests and the explicit development preview import it.
export const sampleCode = [
  "await page.getByRole('textbox').fill('准备周报')",
  "await page.getByRole('textbox').press('Enter')",
  "await expect(page.getByRole('listitem').filter({ hasText: '准备周报' })).toBeVisible()",
].join('\n');
export const methods = [
  'workspace.readContext',
  'storage.get',
  'storage.set',
  'storage.keys',
  'storage.delete',
  'work.openPage',
  'work.openTask',
  ...[
    'assets.list',
    'assets.export',
    'assets.save',
    'runs.preview',
    'runs.start',
    'runs.get',
    'runs.stop',
    'reports.list',
    'replay.list',
    'replay.image',
    'replay.openVideo',
    'drafts.generated',
    'drafts.importSelection',
    'models.select',
    'runtime.status',
    'runtime.ensure',
    'runtime.progress',
    'runtime.cancel',
  ].map((k) => 'testing.' + k),
];
export function fixture(overrides = {}) {
  const storage = new Map(),
    listeners = new Set(),
    calls = [],
    plans = new Map(),
    runs = new Map(),
    requests = new Map();
  const data = {
    workspace: 'test-project',
    displayName: '示例项目',
    available: new Set(methods),
    cases: [],
    revision: 1,
    selected: 'mock:Local Vision',
    runtime: {
      tools: true,
      browsers: { chromium: true, 'chromium-headless-shell': true },
      node: 24,
      playwright: '1.66.1',
      midscene: '1.21.2',
    },
    starts: 0,
    modelCalls: 0,
    code: sampleCode,
    status: 'passed',
    selection: '打开 http://127.0.0.1:4173/，添加「准备周报」，验证列表显示「准备周报」',
    calls,
    storage,
    runs,
    requests,
    plans,
    denied: false,
    slow: false,
    job: null,
    exported: null,
    task: null,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify(event, value) {
      for (const fn of listeners) fn(event, value);
    },
    async call(method, args = {}) {
      calls.push({ method, args: structuredClone(args) });
      if (!data.available.has(method)) throw Error('unsupported ' + method);
      if (data.denied && method !== 'workspace.readContext' && !method.startsWith('storage.'))
        throw Error('尚未统一授权网页试跑');
      if (data.intercept) {
        const result = await data.intercept(method, args);
        if (result !== undefined) return result;
      }
      switch (method) {
        case 'workspace.readContext':
          return { workspaceId: data.workspace, displayName: data.displayName };
        case 'storage.get':
          return structuredClone(storage.get(args.key) ?? null);
        case 'storage.set': {
          if (JSON.stringify(args.value).length > 262144) throw Error('存储已满');
          storage.set(args.key, structuredClone(args.value));
          data.notify('storage.changed', { key: args.key });
          return true;
        }
        case 'storage.keys':
          return Array.from(storage.keys());
        case 'storage.delete':
          return storage.delete(args.key);
        case 'work.openPage':
          data.opened = true;
          return { opened: true };
        case 'work.openTask':
          data.task = args;
          return { opened: true };
        case 'testing.runtime.status':
          return structuredClone(data.runtime);
        case 'testing.runtime.ensure': {
          if (args.component === 'tools') {
            data.runtime.tools = true;
            return data.runtime;
          }
          data.job = { id: 'job-1', component: args.component, status: 'running', progress: 20, stage: '解压' };
          return data.job;
        }
        case 'testing.runtime.progress':
          if (!data.holdJob) {
            data.runtime.browsers[data.job.component] = true;
            data.job.status = 'done';
          }
          return data.job;
        case 'testing.runtime.cancel':
          data.job.status = 'canceled';
          return true;
        case 'testing.models.select':
          data.selected = args.id || 'mock:Local Vision';
          return true;
        case 'testing.assets.list':
          return {
            revision: String(data.revision),
            cases: structuredClone(data.cases),
            providers: [{ id: 'mock', models: [{ id: 'Local Vision' }] }],
            selected: data.selected,
          };
        case 'testing.assets.save': {
          if (args.case.id !== '' || args.revision !== String(data.revision)) throw Error('资产版本冲突');
          const row = { ...args.case, id: 'asset-' + ++data.revision };
          data.cases.unshift(row);
          return row;
        }
        case 'testing.assets.export':
          data.exported = args;
          return { saved: !data.cancelExport };
        case 'testing.drafts.importSelection':
          return { workspaceId: data.workspace, text: data.selection };
        case 'testing.runs.preview': {
          const { trial, browser, workers } = args.request;
          const previewId = 'preview-' + plans.size;
          const script = !!trial.script;
          plans.set(previewId, args.request);
          return {
            previewId,
            script,
            total: 1,
            plan: {
              workers,
              browser,
              model: script ? '' : 'Local Vision',
              replanningLimit: trial.replanningLimit ?? 16,
              cases: [
                {
                  url: trial.url,
                  mode: script ? 'script' : 'ai',
                  usesAI: !script,
                  login: false,
                  version: 'input-' + plans.size,
                },
              ],
            },
          };
        }
        case 'testing.runs.start': {
          if (data.cancelStart) throw Error('用户取消了操作');
          if (requests.has(args.requestId)) return { runId: requests.get(args.requestId) };
          const { trial, browser } = plans.get(args.previewId);
          const script = !!trial.script;
          if (!script) data.modelCalls += 3;
          const runId = 'trial-run-' + ++data.starts;
          const status = data.slow ? 'running' : script && trial.script.includes('错误断言') ? 'failed' : data.status;
          const row = {
            rowId: 'row-' + runId,
            mode: script ? 'script' : 'ai',
            status,
            index: 0,
            replans: script ? undefined : 1,
            tokens: script ? 0 : 685,
            category: status === 'failed' ? '断言失败' : '',
          };
          runs.set(runId, {
            runId,
            name: (script ? '脚本复跑' : '提示词试跑') + ' · ' + trial.steps,
            model: script ? '' : 'Local Vision',
            browser,
            started: Date.now(),
            duration: 3750,
            rows: [row],
            last: status === 'running' ? '正在填写待办事项' : '',
            status,
          });
          requests.set(args.requestId, runId);
          if (data.timeout) throw Error('Host timed out');
          return { runId };
        }
        case 'testing.runs.get': {
          const run = runs.get(args.runId || requests.get(args.requestId));
          if (!run) throw Error('未找到批次');
          return structuredClone(run);
        }
        case 'testing.runs.stop': {
          const run = runs.get(args.runId);
          run.status = run.rows[0].status = 'canceled';
          return true;
        }
        case 'testing.reports.list':
          return { items: [...runs.values()].reverse().slice(args.cursor, args.cursor + args.size), total: runs.size };
        case 'testing.drafts.generated':
          if (data.noDraft) throw Error('缺少草稿');
          return data.code;
        case 'testing.replay.list': {
          const run = runs.get(args.runId),
            script = run.rows[0].mode === 'script';
          if (run.rows[0].rowId !== args.rowId) throw Error('执行行不匹配');
          const items = [
            { seq: 1, title: '打开待办页', status: 'passed', source: 'playwright', duration: 240, at: 1000 },
            {
              seq: 2,
              title: '输入「准备周报」',
              status: 'passed',
              source: script ? 'playwright' : 'midscene',
              duration: 710,
              at: 1800,
            },
            {
              seq: 3,
              title: '验证待办列表',
              status: run.status,
              detail: run.status === 'failed' ? '实际结果与预期不符' : '',
              source: script ? 'playwright' : 'midscene',
              duration: 210,
              at: 2800,
            },
          ];
          return {
            items,
            total: items.length,
            error: run.status === 'failed' ? '断言失败 · 实际结果与预期不符' : '',
            failedStep: run.status === 'failed' ? 3 : undefined,
          };
        }
        case 'testing.replay.openVideo':
          return { opened: true };
        default:
          throw Error('意外调用 ' + method);
      }
    },
    ...overrides,
  };
  return data;
}

export function installApi(surface, available, dispatch) {
  const listeners = new Map();
  let enabled = available;
  function on(name, fn) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    return {
      dispose() {
        listeners.get(name)?.delete(fn);
      },
    };
  }
  const emit = (name, event) => {
    if (name === 'host.methodsChanged' && Array.isArray(event)) enabled = event;
    for (const listener of listeners.get(name) ?? []) listener(event);
  };
  const api = {
    surface,
    api: { major: 1, minor: 7 },
    locale: 'zh-CN',
    on,
    host: {
      has: (method) => enabled.includes(method) && (surface === 'panel' || method !== 'work.openPage'),
      call: dispatch,
    },
    storage: {
      get: (key) => dispatch('storage.get', { key }),
      set: (key, value) => dispatch('storage.set', { key, value }),
      delete: (key) => dispatch('storage.delete', { key }),
      keys: () => dispatch('storage.keys', {}),
      onDidChange: (listener) => on('storage.changed', listener),
    },
  };
  return { api, emit };
}
export function testingApi(f, surface = 'page') {
  const installed = installApi(surface, [...f.available], (method, params) => f.call(method, params));
  f.subscribe(installed.emit);
  return installed.api;
}
