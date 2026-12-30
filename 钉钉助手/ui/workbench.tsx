import { PanelSurface } from './panel-layout';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Spinner } from '@/components/ui/spinner';
import { Button as Control } from '@/components/ui/button';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CheckCircle2, CircleAlert, RefreshCw, X } from 'lucide-react';
import { Service, isAvailable, onDeskChanged, type Snapshot } from '@/service';
import { Navigation } from './navigation';
import { connection, DeskContext, errorText, type Desk, type Page, type Route, type Modal } from './desk';
import { Button, Empty, IconButton } from './controls';
import { InboxView, PeopleView, TasksView } from './lists';
import { RulesView, SettingsView } from './settings';
import { Modals } from './modals';
import { SheetsView } from './sheets';

type Entry = 'page' | 'panel' | 'inbox';
const shortcuts: readonly Page[] = ['tasks', 'messages', 'people', 'rules', 'sheets'];

export function mountDingTalk(entry: Entry) {
  createRoot(document.getElementById('root')!).render(<Workbench entry={entry} />);
}

function Workbench({ entry }: { entry: Entry }) {
  const [s, setData] = useState<Snapshot>();
  const [failure, fail] = useState('');
  const [working, work] = useState(0);
  const [pendingTasks, setPendingTasks] = useState<ReadonlySet<string>>(() => new Set());
  const taskRequests = useRef(new Set<string>());
  const listening = useRef(false);
  const [route, navigate] = useState<Route>({ page: entry === 'inbox' ? 'messages' : 'tasks', serial: 0 });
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
  useEffect(() => {
    if (!isAvailable()) {
      fail('请在 Work 中打开钉钉助手并启动插件服务。');
      return;
    }
    let scheduled: number | undefined;
    const off = onDeskChanged(() => {
      if (scheduled === undefined)
        scheduled = window.setTimeout(() => {
          scheduled = undefined;
          void refresh();
        }, 100);
    });
    const ticker = window.setInterval(() => setNow(Date.now()), 15000);
    void run(() => Service.refreshAccounts());
    return () => {
      off();
      clearTimeout(scheduled);
      clearInterval(ticker);
    };
  }, [run, refresh]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(undefined), notice.error ? 6500 : 2800);
    return () => clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (modal || e.isComposing || e.keyCode === 229 || e.key === 'Process' || !(e.ctrlKey || e.metaKey)) return;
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
  }, [open, modal]);
  if (!s)
    return (
      <section className="h-full">
        {failure ? (
          <Empty icon={CircleAlert} title="未连接钉钉服务" detail={failure}>
            {isAvailable() && (
              <Button icon={RefreshCw} onClick={() => void run(() => Service.refreshAccounts())}>
                重试
              </Button>
            )}
          </Empty>
        ) : (
          <div className="grid h-[80%] place-content-center">
            <Spinner className="size-6 text-muted-foreground" aria-label="正在打开钉钉助手" />
          </div>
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
    route,
    demo,
    online,
    busy: working > 0,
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
      <PanelSurface as="div" data-panel-surface={entry === 'page' ? undefined : 'sidebar'} className={entry === 'page' ? 'panel-shell h-full' : 'panel-shell'}>
        <Navigation entry={entry} />
        <main key={s.profile}>
          {failure && (
            <Alert variant="destructive" className="flex items-center justify-between gap-2">
              <AlertDescription className="wrap-anywhere">{failure}</AlertDescription>
              <Button onClick={() => void refresh()}>重试</Button>
            </Alert>
          )}
          {status.issue && !demo && route.page !== 'rules' && (
            <Control type="button" variant="plain" className="banner" onClick={() => open('rules')}>
              <CircleAlert />
              {status.issue.problem} 查看监听规则
            </Control>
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
            {notice.error ? <CircleAlert className="text-danger" /> : <CheckCircle2 className="text-ok" />}
            {notice.text}
            <IconButton label="关闭提示" icon={X} onClick={() => setNotice(undefined)} />
          </div>
        )}
      </PanelSurface>
    </DeskContext>
  );
}
