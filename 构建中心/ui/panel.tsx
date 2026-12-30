import { PanelSurface, PanelToolbar } from './panel-layout';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Columns2, FileJson, History as HistoryIcon, Maximize2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/class-names';
import { pending, type Build, type Library, type Preset } from '../shared/builds.ts';
import jenkins from './assets/jenkins.png?inline';
import { api, message, request } from './bridge.ts';
import { Problem } from './common.tsx';
import { ConnectionSettings } from './connection.tsx';
import { connectionKey } from '../shared/connection.ts';
import { History } from './history.tsx';
import { Pipelines } from './pipelines.tsx';
import { Offline } from './offline.tsx';
import type { ReviewEdits } from './review.tsx';
import './theme.css';

const tabs = {
  pipelines: { label: '流水线', icon: Columns2 },
  history: { label: '执行记录', icon: HistoryIcon },
  offline: { label: '离线对照', icon: FileJson },
};
type Tab = keyof typeof tabs;
function Panel() {
  const available = api.host.has('plugin.request');
  const [tab, setTab] = useState<Tab>(available ? 'pipelines' : 'offline'),
    [source, connect] = useState('');
  const [online, loadOnline] = useState(available),
    [library, setLibrary] = useState<Library>({ presets: [], runs: [] });
  const [selected, select] = useState(''),
    [error, fail] = useState(''),
    [pageError, report] = useState('');
  const [watching, watch] = useState(''),
    [replay, reuse] = useState<Build>(),
    [revision, refresh] = useState(0);
  const serial = useRef(0);
  const edits = useRef<ReviewEdits>(new Map());
  const [connectionVersion, resetConnection] = useState(0);
  const configured = useCallback(() => {
    connect('');
    watch('');
    reuse(undefined);
    resetConnection((v) => v + 1);
  }, []);
  const reload = useCallback(async () => {
    const stamp = ++serial.current;
    try {
      const value = await request('library', {});
      if (stamp === serial.current) {
        setLibrary(value);
        fail('');
      }
    } catch (e) {
      if (stamp === serial.current) fail(message(e));
    }
  }, []);
  useEffect(() => {
    if (!online || !available) return;
    const subscription = api.storage?.onDidChange(({ key }) => {
      if (key === 'build-center.library.v1') void reload();
      if (key === connectionKey) configured();
    });
    return () => {
      serial.current++;
      subscription?.dispose();
    };
  }, [online, available, reload, configured]);
  useEffect(() => {
    if (source) void reload();
  }, [source, reload]);
  const merge = useCallback((run: Build) => {
    setLibrary((old) => ({
      ...old,
      runs: [...old.runs.filter((v) => v.id !== run.id), run].sort((a, b) => b.started - a.started).slice(0, 50),
    }));
  }, []);
  useEffect(() => {
    if (!watching) return;
    const controller = new AbortController(),
      { signal } = controller;
    const start = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    fail('');
    async function follow() {
      try {
        const before = Date.now();
        const run = await request('follow', { id: watching }, signal);
        if (signal.aborted) return;
        merge(run);
        if (!pending(run.state)) {
          watch('');
          refresh((v) => v + 1);
          return;
        }
        if (Date.now() - start > 45 * 60_000) throw Error('已暂停长时间跟踪，可点击「继续跟踪」再次查看。');
        // A queued job may still report its previous finished build immediately.
        timer = setTimeout(follow, Math.max(0, 3000 - (Date.now() - before)));
      } catch (e) {
        if (!signal.aborted) {
          watch('');
          fail(message(e));
        }
      }
    }
    void follow();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [watching, merge]);
  function open(tab: Tab) {
    setTab(tab);
    report('');
    if (tab === 'pipelines') loadOnline(true);
    if (tab === 'history') {
      void reload();
      select('');
    }
  }
  function saved(next?: Preset, previous?: Preset) {
    setLibrary((old) => ({
      ...old,
      presets: next
        ? [next, ...old.presets.filter((p) => p.id !== next.id)]
        : old.presets.filter((p) => p.id !== previous?.id),
    }));
  }
  function started(run: Build) {
    merge(run);
    fail('');
    select(run.id);
    setTab('history');
    if (pending(run.state)) watch(run.id);
    else refresh((v) => v + 1);
  }
  const sidebar = api.surface === 'panel';
  const Surface = sidebar ? PanelSurface : 'main';
  const Toolbar = sidebar ? PanelToolbar : 'header';
  const navigation = (
        <nav
          aria-label="构建中心导航"
          className={sidebar ? 'flex min-w-0 shrink-0 items-stretch gap-1 border-b px-5' : 'order-last flex min-w-0 basis-full items-stretch gap-1 md:order-none md:mr-auto md:h-full md:basis-auto md:gap-2'}
        >
          {(Object.keys(tabs) as Tab[]).map((key) => {
            const Icon = tabs[key].icon;
            return (
              <Button
                key={key}
                variant="ghost"
                size="toolbar"
                aria-pressed={tab === key}
                onClick={() => open(key)}
                className={cn(
                  'relative h-10 flex-1 gap-1.5 rounded-none border-b-2 border-transparent px-1 text-[13px] hover:bg-muted/50 md:flex-none md:px-3 short:max-md:h-8',
                  !sidebar && 'md:h-full',
                  tab === key ? 'border-primary text-foreground' : 'text-muted-foreground font-normal',
                )}
              >
                <Icon data-icon="inline-start" className="hidden size-3.5 min-[350px]:block" />
                {tabs[key].label}
                {key === 'history' && watching && (
                  <span aria-label="正在跟踪" className="bg-status-warning size-1.5 rounded-full" />
                )}
              </Button>
            );
          })}
        </nav>
  );
  return (
    <Surface className="flex h-dvh min-w-0 flex-col overflow-clip">
      <Toolbar className={sidebar ? '' : 'flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 pt-2 md:h-15 md:flex-nowrap md:gap-6 md:px-5 md:pt-0 short:gap-y-0 short:pt-0 short:md:h-10'}>
        <div className={sidebar ? 'mr-auto flex min-w-0 items-center gap-2' : 'mr-auto flex items-center gap-2 md:mr-0'}>
          <img src={jenkins} alt="Jenkins" className="h-6 w-[18px] shrink-0 object-contain" />
          <h1 data-panel-heading className={sidebar ? 'text-sm leading-6 font-semibold' : 'text-[15px] font-semibold whitespace-nowrap'}>构建中心</h1>
        </div>
        {!sidebar && navigation}
        <div className="flex items-center gap-1">
          <ConnectionSettings source={source} saved={configured} />
          {api.surface === 'panel' && api.host.has('work.openPage') && (
            <Button
              variant="ghost-muted"
              size="icon-toolbar"
              title="打开整页"
              aria-label="打开整页"
              onClick={() =>
                void api.host
                  .call('work.openPage')
                  .catch(() => report('无法打开整页，请在 Work 左侧菜单进入构建中心。'))
              }
            >
              <Maximize2 data-icon="inline-start" />
            </Button>
          )}
        </div>
      </Toolbar>
      {sidebar && navigation}
      {pageError && (
        <div className="scrollbar-sleek max-h-[25dvh] shrink-0 overflow-y-auto p-3">
          <Problem text={pageError} />
        </div>
      )}
      {online && (
        <div hidden={tab !== 'pipelines'} className="min-h-0 flex-1">
          <Pipelines
            key={connectionVersion}
            presets={library.presets}
            started={started}
            saved={saved}
            replay={replay}
            connected={connect}
            revision={revision}
            offline={() => open('offline')}
          />
        </div>
      )}
      {tab === 'history' && (
        <History
          runs={library.runs}
          edits={edits.current}
          selected={selected}
          select={select}
          watching={watching}
          watch={watch}
          error={error}
          reload={() => void reload()}
          replay={(run) => {
            reuse({ ...run });
            open('pipelines');
          }}
        />
      )}
      <div hidden={tab !== 'offline'} className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <Offline />
      </div>
    </Surface>
  );
}
createRoot(document.getElementById('root')!).render(<Panel />);
