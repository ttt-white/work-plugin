import type { JSONValue, PanelAPI, WorklogEdit, WorklogEntry } from '../../src/sdk.ts';
import { createWorklog, markdown, models, prefix } from './worklog.ts';

export type Surface = 'page' | 'panel';
export type Actions = {
  openPage: () => Promise<void>;
  showSource: (entry: WorklogEntry) => void;
  download: (filename: string, text: string) => void;
};

// Serialize read/compare/write across preview tabs. No server, filesystem or Work bridge is involved.
function locked<T>(run: () => T) {
  return navigator.locks ? navigator.locks.request(prefix + 'write', run) : Promise.resolve(run());
}

export function createPreviewHost(surface: Surface, actions: Actions) {
  let storage: Storage;
  try {
    storage = window.localStorage;
    storage.getItem(prefix + 'theme');
  } catch {
    throw new Error('浏览器阻止了本地存储。请允许此地址使用网站数据，再重新加载。');
  }
  const log = createWorklog(storage);
  const changes = new EventTarget();
  const notify = () => changes.dispatchEvent(new Event('changed'));
  function subscribe(listener: () => void) {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea === storage && (event.key === null || event.key.startsWith(prefix))) listener();
    };
    changes.addEventListener('changed', listener);
    window.addEventListener('storage', onStorage);
    return () => {
      changes.removeEventListener('changed', listener);
      window.removeEventListener('storage', onStorage);
    };
  }
  const methods = new Map<string, (params: Record<string, JSONValue>) => unknown>([
    ['worklog.month', ({ month }) => log.month(String(month))],
    ['worklog.day', ({ date }) => log.day(String(date))],
    ['worklog.edit', (change) => locked(() => log.edit(change as WorklogEdit))],
    ['worklog.models', () => models],
    ['worklog.generate', ({ date, agent, model }) => locked(() => log.generate(String(date), String(agent), String(model)))],
    [
      'worklog.export',
      ({ date }) => {
        const d = log.day(String(date));
        actions.download('工作日志-' + d.date + '.md', markdown(d));
        return { saved: true };
      },
    ],
    [
      'worklog.openSource',
      ({ date, id }) => {
        const entry = log.day(String(date)).entries.find((e) => e.id === id);
        if (!entry) throw new Error('找不到该示例记录，请刷新后重试。');
        actions.showSource(entry);
        return { opened: true };
      },
    ],
  ]);
  if (surface === 'panel')
    methods.set('work.openPage', async () => {
      await actions.openPage();
      return { opened: true };
    });

  // Implement only the SDK capabilities this plugin uses. Unknown calls fail locally.
  const preferences = {
    async get(key) {
      return storage.getItem(prefix + 'setting:' + key);
    },
    async set(key, value) {
      if (typeof value !== 'string') throw new Error('预览仅支持文本设置');
      storage.setItem(prefix + 'setting:' + key, value);
    },
  } satisfies Pick<PanelAPI['storage'], 'get' | 'set'>;
  const panel = {
    api: { major: 1, minor: 0 },
    surface,
    locale: 'zh-CN',
    host: {
      has: (method: string) => methods.has(method),
      async call(method: string, params: Record<string, JSONValue> = {}) {
        const handle = methods.get(method);
        if (!handle) throw new Error('预览环境不支持 ' + method);
        return handle(params);
      },
    },
    storage: preferences,
    on(event: string, listener: () => void) {
      if (event !== 'worklog.changed') throw new Error('预览环境不支持 ' + event);
      return { dispose: subscribe(listener) };
    },
  };
  return {
    panel,
    subscribe,
    examples: () => storage.getItem(prefix + 'examples') !== 'off',
    setExamples(enabled: boolean) {
      storage.setItem(prefix + 'examples', enabled ? 'on' : 'off');
      notify();
    },
    theme: () => storage.getItem(prefix + 'theme'),
    setTheme(dark: boolean) {
      storage.setItem(prefix + 'theme', dark ? 'dark' : 'light');
      notify();
    },
    reset: () =>
      locked(() => {
        for (const key of Object.keys(storage)) {
          if (key.startsWith(prefix + 'day:') || key.startsWith(prefix + 'setting:')) storage.removeItem(key);
        }
        storage.removeItem(prefix + 'examples');
        notify();
      }),
  };
}

export type PreviewHost = ReturnType<typeof createPreviewHost>;
