import { getPanelAPI, whilePanelVisible } from '../src/sdk.ts';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  itemKey,
  project,
  type WindowInfo,
  type Connection,
  type Filters,
  type Kind,
  type Page,
  type Saved,
  type Source,
} from '../shared/protocol.ts';
import { favoritesKey, loadLibrary, message, refreshSaved, request, toggleSaved, type Preferences } from './bridge.ts';

function subscribeMethods(update: () => void) {
  const subscription = getPanelAPI().on('host.methodsChanged', update);
  return () => subscription.dispose();
}

export function useHostMethod(name: string) {
  return useSyncExternalStore(subscribeMethods, () => getPanelAPI().host.has(name));
}

function subscribeVisibility(update: () => void) {
  const subscription = getPanelAPI().on('visibility.changed', update);
  return () => subscription.dispose();
}

export function usePanelVisible() {
  return useSyncExternalStore(subscribeVisibility, () => getPanelAPI().visible ?? true);
}

export function useLibrary() {
  const visible = usePanelVisible();
  const [preferences, setPreferences] = useState<Preferences>();
  const [saved, setSaved] = useState(new Map<string, Saved>());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [summary, setSummary] = useState('');
  const refreshingRef = useRef<AbortController | undefined>(undefined);
  const [ready, setReady] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    if (!visible) return;
    const { storage } = getPanelAPI();
    let revision = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function reload() {
      const active = ++revision;
      void loadLibrary()
        .then(({ prefs, saved }) => {
          if (active !== revision) return;
          setPreferences(prefs);
          setSaved(saved);
          setReady(true);
        })
        .catch(() => {
          if (active !== revision) return;
          setReady(false);
          setPreferences((prev) => prev ?? { source: 'auto', workspace: project.id });
          setError('无法读取本地收藏，已暂停写入。请重新打开面板。');
        });
    }
    // Ignore frequent cache writes. Batch notifications when a refresh writes
    // several favorite buckets, and discard stale reads on a surface switch.
    const subscription = storage.onDidChange(({ key }) => {
      if (!key.startsWith(favoritesKey) && key !== 'preferences') return;
      revision++;
      clearTimeout(timer);
      timer = setTimeout(reload, 60);
    });
    reload();
    return () => {
      revision++;
      clearTimeout(timer);
      subscription.dispose();
      refreshingRef.current?.abort();
    };
  }, [visible]);

  function remember(next: Preferences) {
    if (preferences?.source !== next.source) refreshingRef.current?.abort();
    setPreferences(next);
    if (ready)
      void getPanelAPI()
        .storage.set('preferences', next)
        .catch(() => setError('没有保存当前连接设置。'));
  }
  async function toggle(item: Saved) {
    if (!ready || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setSummary('');
    try {
      setSaved(await toggleSaved(saved, item));
    } catch (e) {
      setError(message(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function refresh(connection: Connection, only?: string) {
    if (!ready || pending.current || !saved.size) return;
    pending.current = true;
    setBusy(true);
    setRefreshing(true);
    setError('');
    setSummary('');
    const controller = new AbortController();
    refreshingRef.current = controller;
    try {
      const result = await refreshSaved(saved, connection, controller.signal, only);
      setSaved(result.saved);
      if (result.failed) setError('部分收藏写入失败，已保留上一次的摘要。');
      else if (result.missing) setError(`有 ${result.missing} 条收藏未能更新，已保留本机摘要。请检查连接和项目权限。`);
      else if (only) setSummary('已更新当前收藏');
      else setSummary(`已更新 ${[...result.saved.values()].filter((x) => x.workspace === project.id).length} 条收藏`);
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error));
    } finally {
      pending.current = false;
      setBusy(false);
      setRefreshing(false);
    }
  }
  return {
    preferences,
    saved,
    remember,
    toggle,
    refresh,
    refreshing,
    summary,
    busy: busy || !ready,
    error,
    clearError: () => setError(''),
  };
}

export function useConnection(source?: Source) {
  const [version, setVersion] = useState(0);
  const force = useRef(false);
  const [result, setResult] = useState<{ connection?: Connection; error?: string }>({});
  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    setResult({});
    const reuse = !force.current;
    force.current = false;
    request('tapd.connect', { source, reuse }, controller.signal)
      .then((connection) => {
        if (!controller.signal.aborted) setResult({ connection });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setResult({ error: message(e) });
      });
    return () => controller.abort();
  }, [source, version]);
  function reconnect() {
    force.current = true;
    setVersion((n) => n + 1);
  }
  return { ...result, reconnect };
}

export function useIterations(session: string) {
  const [day, setDay] = useState(() => new Date().toDateString());
  const key = [session, day].join('/');
  const [data, setData] = useState<{ key: string; info?: WindowInfo; error?: string; refreshing?: boolean }>({
    key: '',
  });
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    const refresh = () => setDay(new Date().toDateString());
    const listener = whilePanelVisible(getPanelAPI(), () => {
      refresh();
      const timer = setInterval(refresh, 60000);
      document.addEventListener('visibilitychange', refresh);
      return () => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', refresh);
      };
    });
    return () => listener.dispose();
  }, []);
  const load = useCallback(
    (refresh = false) => {
      if (!session) return;
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      const { signal } = controller;
      setData((old) => ({ key, info: old.key === key ? old.info : undefined, refreshing: true }));
      void request('tapd.iterations', { session, workspace: project.id, refresh }, signal)
        .then((info) => {
          if (!signal.aborted) setData({ key, info });
        })
        .catch((e) => {
          if (!signal.aborted) setData((old) => ({ ...old, error: message(e), refreshing: false }));
        });
    },
    [key, session],
  );
  useEffect(() => {
    load();
    return () => pending.current?.abort();
  }, [load]);
  const current = data.key === key ? data : undefined;
  const info = current?.info;
  return {
    key: key + JSON.stringify([info?.iterations, info?.statuses]),
    info,
    error: current?.error,
    refreshing: !!current?.refreshing,
    refresh: () => load(true),
  };
}
interface Results extends Page {
  loading: boolean;
  refreshFailed?: boolean;
  error?: string;
  page: number;
  key: string;
}
const initial: Results = { items: [], total: null, page: 0, hasMore: false, loading: true, key: '' };
export function useResults(session: string, kind: Kind, filters: Filters, revision: string) {
  const { query, related, iteration } = filters;
  const keys = filters.statuses.join('|');
  const key = JSON.stringify([session, kind, query, related, iteration, keys, revision]);
  const [state, setState] = useState(initial);
  const pending = useRef<AbortController | undefined>(undefined);
  const fetchPage = useCallback(
    (base: Results, refresh = false) => {
      pending.current?.abort();
      if (!session) return;
      const controller = new AbortController();
      pending.current = controller;
      const page = refresh ? 1 : base.page + 1;
      let force = refresh;
      setState({ ...base, key, loading: true, error: undefined });
      const { signal } = controller;
      async function load() {
        while (!signal.aborted) {
          const result = await request(
            'tapd.list',
            {
              session,
              workspace: project.id,
              kind,
              query,
              related,
              statuses: keys ? keys.split('|') : [],
              iteration,
              page,
              ...(force && { refresh: true }),
            },
            signal,
          );
          if (signal.aborted) return;
          force = false;
          const unique = new Map((refresh ? [] : base.items).map((row) => [itemKey(row), row]));
          for (const row of result.items) unique.set(itemKey(row), row);
          const scanning = !!result.scanning;
          setState({
            ...result,
            key,
            items: [...unique.values()],
            page,
            loading: scanning,
            hasMore: result.hasMore && (refresh || scanning || unique.size > base.items.length),
          });
          if (!scanning) return;
        }
      }
      void load().catch((e) => {
        if (!signal.aborted) setState({ ...base, key, loading: false, refreshFailed: refresh, error: message(e) });
      });
    },
    [key, session, keys, query, related, kind, iteration],
  );
  useEffect(() => {
    fetchPage(initial);
    return () => pending.current?.abort();
  }, [fetchPage]);
  const current = state.key === key ? state : initial;
  const load = useCallback(() => fetchPage(current, current.refreshFailed), [fetchPage, current]);
  return { ...current, load, refresh: () => fetchPage(current, true) };
}
