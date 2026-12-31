import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  FileCode2,
  FolderOpen,
  History,
  ListVideo,
  PanelLeft,
  Plus,
  Settings2,
  Sparkles,
  SquarePen,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/class-names';
import { Messages, TrialIcon, type Overlay, type ScreenProps } from './common.tsx';
import { type Run } from './core/client.ts';
import { Environment, ExportDialog, ImportDialog, ReviewDialog, SaveDialog, UtilityDialog } from './dialogs.tsx';
import type { SavedCase } from './core/project.ts';
import { CaseList, LibrarySheet } from './library.tsx';
import { Results } from './result.tsx';
import { ScriptEditor } from './script.tsx';
import { TaskEditor } from './task.tsx';

type Tab = 'task' | 'replay' | 'script';
export function TrialPage(props: ScreenProps) {
  const { session, state } = props;
  const { project } = state;
  const { draft, ticket } = project;
  const [dialog, setDialog] = useState<Overlay | SavedCase>();
  const overlay = typeof dialog === 'object' ? 'cases' : dialog;
  const [collapsed, setCollapsed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(!project.latest && !ticket);
  const [viewed, setViewed] = useState<Run>();
  const [step, setStep] = useState<number>();
  const [tab, setTab] = useState<Tab>(() => (project.latest || ticket ? 'replay' : 'task'));
  const [narrow, setNarrow] = useState(() => matchMedia('(width < 820px)').matches);
  const activeTab = tab === 'task' && !narrow ? 'replay' : tab;
  const historyOpen = !!viewed && activeTab === 'replay';
  const current = viewed ?? project.latest;
  const lastId = useRef(project.latest?.runId);
  const busy = !!state.busy || !!ticket;
  const switchBlocked = busy || state.dirty || !!state.review || !!overlay;
  useEffect(() => {
    const { host } = session.api.work;
    if (host.has('work.setProjectSwitchBlocked'))
      void host.call('work.setProjectSwitchBlocked', { blocked: switchBlocked }).catch(() => {});
  }, [session, state.visible, state.revision, switchBlocked]);
  const panel = useRef<HTMLElement>(null);
  const filled = !!(
    draft.form.address ||
    draft.form.prompt ||
    draft.form.outcome ||
    draft.script.text ||
    draft.name ||
    current
  );
  const close = () => {
    setDialog(undefined);
    session.closeReview();
  };
  const choose = (next: Tab) => {
    setTab(next);
    if (panel.current) panel.current.scrollTop = 0;
  };
  const reset = () => {
    setViewed(undefined);
    setStep(undefined);
    choose('task');
  };
  const open = useCallback(
    (which: Overlay | SavedCase) => {
      session.dismiss();
      setDialog(which);
    },
    [session],
  );
  useEffect(() => {
    const query = matchMedia('(width < 820px)');
    const match = () => setNarrow(query.matches);
    query.addEventListener('change', match);
    return () => query.removeEventListener('change', match);
  }, []);
  useEffect(() => {
    if (lastId.current !== project.latest?.runId && project.latest) {
      setViewed(undefined);
      setStep(undefined);
      setSettingsOpen(false);
      choose('replay');
    }
    lastId.current = project.latest?.runId;
  }, [project.latest]);
  useEffect(() => {
    if (!state.visible) setDialog(undefined);
  }, [state.visible]);
  useEffect(() => {
    setDialog(undefined);
  }, [state.revision]);
  const modal = { ...props, close };
  const tabs = (
    <Tabs
      className="trial-tabs flex items-center gap-2 border-b"
      value={activeTab}
      onValueChange={(value) => choose(value as Tab)}
    >
      <TabsList
        aria-label="试跑工作区"
        className={cn('min-w-0 flex-1 gap-1 rounded-none bg-transparent p-0', narrow && 'grid grid-cols-3')}
      >
        {narrow && (
          <TabsTrigger value="task">
            <SquarePen className="size-3.5" />
            任务
          </TabsTrigger>
        )}
        <TabsTrigger value="replay">
          <ListVideo className="size-4" />
          {narrow ? '回放' : '执行回放'}
        </TabsTrigger>
        <TabsTrigger value="script">
          <FileCode2 className="size-3.5" />
          {narrow ? '脚本' : '脚本草稿'}
          {draft.script.source && (
            <span className="rounded bg-muted px-1 text-[11px] text-muted-foreground tabular-nums">
              V{draft.script.version}
            </span>
          )}
        </TabsTrigger>
      </TabsList>
      {current && !narrow && (
        <Button variant="ghost-muted" size="toolbar" onClick={() => open('history')}>
          <History className="size-3.5" data-icon="inline-start" />
          切换记录
        </Button>
      )}
      {!narrow && (
        <Button variant="ghost-muted" size="toolbar" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(!settingsOpen)}>
          <PanelLeft className="size-3.5" data-icon="inline-start" />
          {settingsOpen ? '收起任务设置' : '展开任务设置'}
        </Button>
      )}
    </Tabs>
  );
  return (
    <main className="trial-layout flex h-full min-h-0 flex-col overflow-hidden" data-collapsed={collapsed} lang="zh-CN">
      <header className="flex min-h-12 shrink-0 items-stretch">
        <h1 className="trial-brand flex shrink-0 items-center gap-2 border-b pl-3 text-sm font-semibold sm:pl-5">
          <TrialIcon />
          AI 测试助手
        </h1>
        <div className="flex min-w-0 flex-1 items-center gap-1 border-b px-2 sm:gap-2 sm:px-5">
          <Button
            size="icon-toolbar"
            variant="ghost-muted"
            className="hidden min-[1100px]:inline-flex"
            aria-label={collapsed ? '展开测试导航' : '收起测试导航'}
            title={collapsed ? '展开测试导航' : '收起测试导航'}
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            <PanelLeft data-icon="inline-start" />
          </Button>
          <div className="hidden min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground min-[740px]:flex">
            {state.projectName && (
              <>
                <span className="truncate" title={state.projectName}>
                  {state.projectName}
                </span>
                <ChevronRight className="size-3 shrink-0" aria-hidden />
              </>
            )}
            <span className="shrink-0 text-foreground">{historyOpen ? '运行历史' : '快速试跑'}</span>
          </div>
          <Button
            variant="ghost-muted"
            size="toolbar"
            className="ml-auto"
            title="新建试跑"
            aria-label="新建试跑"
            disabled={busy}
            onClick={() => {
              if (filled) open('new');
              else {
                reset();
                requestAnimationFrame(() => document.getElementById('address')?.focus());
              }
            }}
          >
            <Plus data-icon="inline-start" />
            <span className="hidden min-[590px]:inline">新建试跑</span>
          </Button>
          <div className="trial-shortcuts flex shrink-0 items-center sm:gap-1">
            <Button
              variant="ghost-muted"
              size="toolbar"
              title="我的用例"
              aria-label="我的用例"
              onClick={() => open('cases')}
            >
              <FolderOpen data-icon="inline-start" />
              <span className="hidden min-[455px]:inline">我的用例</span>
            </Button>
            <Button
              variant="ghost-muted"
              size="toolbar"
              title="运行历史"
              aria-label="运行历史"
              onClick={() => open('history')}
            >
              <History data-icon="inline-start" />
              <span className="hidden min-[455px]:inline">运行历史</span>
            </Button>
          </div>
          <Separator
            orientation="vertical"
            className="hidden data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center sm:block"
          />
          <Button
            variant="ghost"
            size="toolbar"
            title="运行环境"
            aria-label="运行环境"
            onClick={() => open('environment')}
          >
            <Settings2 data-icon="inline-start" />
            <span className="hidden min-[530px]:inline">运行环境</span>
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside
          className="trial-rail hidden shrink-0 flex-col gap-3 border-r bg-muted/35 p-3 pt-2"
          aria-label="测试导航"
        >
          <nav className="flex flex-col gap-0.5" aria-label="试跑导航">
            <Button
              variant={historyOpen ? 'ghost-muted' : 'ghost'}
              size="sm"
              aria-current={!historyOpen ? 'page' : undefined}
              className="trial-nav-item"
              onClick={() => {
                setViewed(undefined);
                choose('task');
              }}
            >
              <Sparkles data-icon="inline-start" />
              快速试跑
              {state.dirty && (
                <span className="ml-auto size-1.5 rounded-full bg-muted-foreground" aria-label="未保存" />
              )}
            </Button>
            <Button
              variant={historyOpen ? 'ghost' : 'ghost-muted'}
              size="sm"
              aria-current={historyOpen ? 'page' : undefined}
              className="trial-nav-item"
              onClick={() => open('history')}
            >
              <History data-icon="inline-start" />
              运行历史
            </Button>
          </nav>
          <Separator />
          <CaseList cases={state.cases} open={open} />
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {narrow && <div className="shrink-0 px-4 pt-1">{tabs}</div>}
          <div className="scrollbar-sleek mx-auto max-h-[28dvh] w-full max-w-[1400px] shrink-0 overflow-y-auto px-4 not-empty:pt-3 sm:px-6">
            <Messages {...props} open={open} />
          </div>
          <div className={cn('mx-auto grid min-h-0 w-full max-w-[1600px] flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]', settingsOpen && 'min-[820px]:grid-cols-[clamp(21rem,32%,25rem)_minmax(0,1fr)]')}>
            <section
              aria-label="任务设置"
              className={cn('task-pane trial-pane flex flex-col', (narrow ? tab !== 'task' : !settingsOpen) && 'hidden')}
            >
              <TaskEditor {...props} open={open} />
            </section>
            <article
              ref={panel}
              className={cn(
                'trial-pane px-4 pt-4 pb-6 sm:px-5 min-[820px]:border-l xl:px-6',
                activeTab === 'replay' && 'trial-replay',
                activeTab === 'task' && 'hidden',
              )}
            >
              <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-4 pointer-fine:gap-3">
                {!narrow && tabs}
                {activeTab === 'script' ? (
                  <ScriptEditor {...props} open={open} />
                ) : (
                  activeTab === 'replay' && (
                    <Results
                      {...props}
                      open={open}
                      viewed={viewed}
                      back={() => setViewed(undefined)}
                      toScript={() => choose('script')}
                      reportStep={setStep}
                    />
                  )
                )}
              </div>
            </article>
          </div>
        </div>
      </div>
      {state.review || overlay === 'review' ? (
        <ReviewDialog {...modal} />
      ) : overlay === 'environment' || overlay === 'playbackEnvironment' ? (
        <Environment {...modal} playback={overlay === 'playbackEnvironment'} />
      ) : overlay === 'import' ? (
        <ImportDialog
          {...modal}
          close={() => {
            close();
            if (draft !== session.snapshot().project.draft) reset();
          }}
        />
      ) : overlay === 'save' ? (
        <SaveDialog {...modal} />
      ) : overlay === 'export' ? (
        <ExportDialog {...modal} />
      ) : overlay === 'cases' || overlay === 'history' || overlay === 'compare' ? (
        <LibrarySheet
          {...modal}
          current={current}
          view={overlay}
          initialCase={typeof dialog === 'object' ? dialog : undefined}
          show={(row) => {
            setViewed(row);
            setStep(undefined);
            choose('replay');
            close();
          }}
          edit={(row) => {
            session.openCase(row);
            setViewed(undefined);
            choose('script');
            close();
          }}
        />
      ) : overlay ? (
        <UtilityDialog
          {...modal}
          kind={overlay}
          current={current}
          step={step}
          close={() => {
            close();
            if (overlay === 'new' && draft !== session.snapshot().project.draft) reset();
          }}
        />
      ) : null}
    </main>
  );
}
