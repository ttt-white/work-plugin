import { getPanelAPI, whilePanelVisible } from '../src/sdk.ts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { PageState } from '@/components/ui/page-state';
import { Button as Control } from '@/components/ui/button';
import { useCallback, useEffect, useRef, useState, type ComponentType, type PropsWithChildren } from 'react';
import { CheckCircle2, CircleAlert, RefreshCw, X } from 'lucide-react';
import { Service, onDeskChanged, type Snapshot } from '@/service';
import { connection, DeskContext, errorText, type Desk, type Page, type Route, type Modal } from './desk';
import { Button, IconButton } from './controls';
import { InboxView, PeopleView, TasksView } from './lists';
import { RulesView, SettingsView } from './settings';
import { Modals } from './modals';
import { SheetsView } from './sheets';

const shortcuts: readonly Page[] = ['tasks', 'messages', 'people', 'rules', 'sheets'];

export function Workbench({ Layout, initialPage = 'tasks' }: {
  Layout: ComponentType<PropsWithChildren>;
  initialPage?: Page;
}) {
  const [methods, setMethods] = useState({ service: false, canOpenPage: false, canOpenTask: false });
  const [visible, setVisible] = useState(false);
  const active = visible && methods.service;
  const connected = useRef(false);
  const [s, setData] = useState<Snapshot>();
  const [failure, fail] = useState('');
  const [working, work] = useState(0);
  const [pendingTasks, setPendingTasks] = useState<ReadonlySet<string>>(() => new Set());
  const taskRequests = useRef(new Set<string>());
  const listening = useRef(false);
  const [route, navigate] = useState<Route>({ page: initialPage, serial: 0 });
  const [modal, show] = useState<Modal | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [now, setNow] = useState(Date.now);
  const version = useRef(0),
    limit = useRef(350),
    profile = useRef('');
  const toast = useCallback((text: string, error = false) => setNotice({ text, error }), []);
  const open = useCallback((page: Page, id?: string, filter?: string) => {
    navigate((old) => ({ page, id, filter, serial: old.serial + 1 }));
    show(null);
  }, []);
  const refresh = useCallback(async () => {
    if (!connected.current) return;
    const v = ++version.current;
    try {
      const data = await Service.snapshot(limit.current);
      if (v === version.current) {
        if (profile.current !== data.profile) {
          limit.current = 350;
          if (profile.current) show(null);
          profile.current = data.profile;
        }
        setData(data);
        fail('');
      }
    } catch (e) {
      if (version.current === v) fail(errorText(e));
    }
  }, []);
  const run = useCallback(
    async (fn: () => Promise<unknown>, success?: string) => {
      work((v) => v + 1);
      try {
        await fn();
        if (success) toast(success);
        return true;
      } catch (e) {
        toast(errorText(e), true);
        return false;
      } finally {
        await refresh();
        work((v) => v - 1);
      }
    },
    [refresh, toast],
  );
  const runTask = useCallback(
    async (id: string, fn: () => Promise<unknown>, success?: string) => {
      if (taskRequests.current.has(id)) return false;
      taskRequests.current.add(id);
      setPendingTasks(new Set(taskRequests.current));
      try {
        return await run(fn, success);
      } finally {
        taskRequests.current.delete(id);
        setPendingTasks(new Set(taskRequests.current));
      }
    },
    [run],
  );
  // A cached page keeps its editors mounted while background reads are suspended.
  useEffect(() => {
    let api;
    try {
      api = getPanelAPI();
    } catch (error) {
      fail(errorText(error));
      return;
    }
    const update = () => {
      const service = api.host.has('plugin.request');
      setMethods({
        service,
        canOpenPage: api.host.has('work.openPage'),
        canOpenTask: api.host.has('work.openTask'),
      });
      if (!service) fail('请在 Work 中开启钉钉助手并启动插件服务。');
    };
    update();
    const methodsChanged = api.on('host.methodsChanged', update);
    const visibility = whilePanelVisible(api, () => {
      const sync = () => setVisible(!document.hidden);
      sync();
      document.addEventListener('visibilitychange', sync);
      return () => {
        document.removeEventListener('visibilitychange', sync);
        setVisible(false);
      };
    });
    return () => {
      methodsChanged.dispose();
      visibility.dispose();
    };
  }, []);
  useEffect(() => {
    if (!active) return;
    connected.current = true;
    let scheduled: number | undefined;
    const off = onDeskChanged(() => {
      if (scheduled === undefined)
        scheduled = window.setTimeout(() => {
          scheduled = undefined;
          void refresh();
        }, 100);
    });
    setNow(Date.now());
    const ticker = window.setInterval(() => setNow(Date.now()), 15000);
    if (profile.current) void refresh();
    else void run(() => Service.refreshAccounts());
    return () => {
      connected.current = false;
      version.current++;
      off();
      clearTimeout(scheduled);
      clearInterval(ticker);
    };
  }, [active, run, refresh]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(undefined), notice.error ? 6500 : 2800);
    return () => clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (!active || modal || e.isComposing || e.keyCode === 229 || e.key === 'Process' || !(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('[data-search]')?.focus();
      }
      if (key === 'n') {
        e.preventDefault();
        show({ kind: 'task' });
      }
      if (key === ',') {
        e.preventDefault();
        open('settings');
      }
      const dest = shortcuts[Number(key) - 1];
      if (dest) {
        e.preventDefault();
        open(dest);
      }
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [active, open, modal]);
  if (!s)
    return (
      <section className="mx-auto flex h-full max-w-lg flex-col justify-center-safe overflow-auto p-5">
        {failure ? (
          <PageState state="error" title="未连接钉钉服务" description={failure}>
            {methods.service && (
              <Button icon={RefreshCw} loading={working > 0} onClick={() => void run(() => Service.refreshAccounts())}>
                重试
              </Button>
            )}
          </PageState>
        ) : (
          <PageState state="loading" title="正在打开钉钉助手" />
        )}
      </section>
    );
  const demo = s.profile === '@demo';
  const account = s.accounts.find((x) => x.id === s.profile);
  const online = !!account && !!s.cli;
  const status = connection(s);
  const enabled = s.rules.filter((r) => r.enabled);
  const demoMode = () => {
    void run(() => Service.demo(!demo)).then((ok) => {
      if (ok) {
        limit.current = 350;
        open(route.page === 'tasks' ? 'tasks' : 'messages');
      }
    });
  };
  const listen = () => {
    if (listening.current) return;
    if (s.running) {
      listening.current = true;
      void run(() => Service.stop(s.profile), '监听已停止').finally(() => { listening.current = false; });
      return;
    }
    if (!online) {
      open('settings');
      return;
    }
    if (!enabled.length) {
      open('rules');
      toast('请启用至少一条监听规则');
      return;
    }
    listening.current = true;
    void run(() => Service.start(s.profile)).then((ok) => {
      if (ok) open(route.page === 'tasks' ? 'tasks' : 'messages');
    }).finally(() => { listening.current = false; });
  };
  const value: Desk = {
    state: s,
    active,
    canOpenPage: methods.canOpenPage,
    canOpenTask: methods.canOpenTask,
    route,
    demo,
    online,
    busy: !active || working > 0,
    pendingTasks,
    now,
    open,
    show,
    toast,
    run,
    runTask,
    demoMode,
    listen,
    loadMore() {
      limit.current += 500;
      void refresh();
    },
  };
  return (
    <DeskContext value={value}>
      <Layout>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" key={s.profile}>
          {failure && (
            <Alert variant="destructive" className="flex items-center justify-between gap-2">
              <AlertDescription className="wrap-anywhere">{failure}</AlertDescription>
              {active && <Button onClick={() => void refresh()}>重试</Button>}
            </Alert>
          )}
          {status.issue && !demo && route.page !== 'rules' && (
            <Alert className="flex flex-wrap items-center justify-between gap-2">
              <AlertDescription className="text-status-warning-text">{status.issue.problem}</AlertDescription>
              <Control type="button" size="toolbar" variant="outline" onClick={() => open('rules')}>查看监听规则</Control>
            </Alert>
          )}
          <section className="page" key={route.serial}>
            {route.page === 'messages' ? (
              <InboxView />
            ) : route.page === 'tasks' ? (
              <TasksView />
            ) : route.page === 'people' ? (
              <PeopleView />
            ) : route.page === 'rules' ? (
              <RulesView />
            ) : route.page === 'sheets' ? (
              <SheetsView />
            ) : (
              <SettingsView />
            )}
          </section>
        </main>
        {modal && <Modals key={modal.kind + s.profile} modal={modal} />}
        {notice && (
          <div className="notice" role={notice.error ? 'alert' : 'status'}>
            {notice.error ? <CircleAlert className="text-destructive" /> : <CheckCircle2 className="text-status-success" />}
            {notice.text}
            <IconButton label="关闭提示" icon={X} onClick={() => setNotice(undefined)} />
          </div>
        )}
      </Layout>
    </DeskContext>
  );
}
