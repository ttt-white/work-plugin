import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Columns2, FileJson, History as HistoryIcon, Maximize2, PlugZap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { cn } from '@/lib/class-names';
import { pending, type Build, type Library, type Preset } from '../shared/builds.ts';
import jenkins from './assets/jenkins.png?inline';
import { api, message, request } from './bridge.ts';
import { Problem } from './common.tsx';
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
function ConnectionInfo({ source }: { source: string }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost-muted" size="toolbar" aria-label="MCP 连接说明" className="gap-1.5 px-1.5 font-normal">
          {source ? <span className="bg-status-success size-1.5 rounded-full" /> : <PlugZap data-icon="inline-start" />}
          <span>{source === '示例' ? '模拟数据' : 'masterlink-ops'}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="font-semibold">masterlink-ops</DialogTitle>
          <DialogDescription className="text-muted-foreground text-sm">
            {source === '示例'
              ? '离线演示不会连接运维平台。'
              : source
                ? '当前连接来自 ' + source + '。'
                : '在 Work 内启动原生 Worker 后即可连接。'}
          </DialogDescription>
        </DialogHeader>
        <ol className="grid list-decimal gap-3 pl-5 text-[13px] leading-6 wrap-anywhere">
          <li>在 Work 插件详情审查并信任「构建中心」，启动 Worker。需要 Node.js 24 或以上。</li>
          <li>Worker 从用户配置中读取已启用的 masterlink-ops，依次查找 Codex 和 Pi。无需在面板中填写令牌。</li>
          <li>选择流水线并核对参数。只有在预览窗口中确认，才会向 Jenkins 提交构建。</li>
        </ol>
      </DialogContent>
    </Dialog>
  );
}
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
    });
    return () => {
      serial.current++;
      subscription?.dispose();
    };
  }, [online, available, reload]);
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
  return (
    <main className="flex h-dvh min-w-0 flex-col overflow-clip">
      <header className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 pt-2 md:h-15 md:flex-nowrap md:gap-6 md:px-5 md:pt-0 short:gap-y-0 short:pt-0 short:md:h-10">
        <div className="mr-auto flex items-center gap-2 md:mr-0">
          <img src={jenkins} alt="Jenkins" className="h-6 w-[18px] shrink-0 object-contain" />
          <h1 className="text-[15px] font-semibold whitespace-nowrap">构建中心</h1>
        </div>
        <nav
          aria-label="构建中心导航"
          className="order-last flex min-w-0 basis-full items-stretch gap-1 md:order-none md:mr-auto md:h-full md:basis-auto md:gap-2"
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
                  'relative h-10 flex-1 gap-1.5 rounded-none border-b-2 border-transparent px-1 text-[13px] hover:bg-muted/50 md:h-full md:flex-none md:px-3 short:max-md:h-8',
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
        <div className="flex items-center gap-1">
          <ConnectionInfo source={source} />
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
      </header>
      {pageError && (
        <div className="scrollbar-sleek max-h-[25dvh] shrink-0 overflow-y-auto p-3">
          <Problem text={pageError} />
        </div>
      )}
      {online && (
        <div hidden={tab !== 'pipelines'} className="min-h-0 flex-1">
          <Pipelines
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
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<Panel />);
