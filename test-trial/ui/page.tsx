import { useEffect, useRef, useState } from 'react';
import { FileCode2, FolderOpen, History, ListVideo, Plus, Settings2, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/class-names';
import { Messages, mount, TrialIcon, type Overlay, type ScreenProps } from './common.tsx';
import { type Run } from './core/client.ts';
import { Environment, ExportDialog, ImportDialog, ReviewDialog, SaveDialog, UtilityDialog } from './dialogs.tsx';
import { LibrarySheet } from './library.tsx';
import { Results } from './result.tsx';
import { ScriptEditor } from './script.tsx';
import { TaskEditor } from './task.tsx';

type Tab = 'task' | 'replay' | 'script';
function Page(props: ScreenProps) {
  const { session, state } = props;
  const { project } = state;
  const { draft, ticket } = project;
  const [overlay, setOverlay] = useState<Overlay>();
  const [viewed, setViewed] = useState<Run>();
  const [step, setStep] = useState<number>();
  const [tab, setTab] = useState<Tab>(() => (project.latest || ticket ? 'replay' : 'task'));
  const [narrow, setNarrow] = useState(() => matchMedia('(width < 820px)').matches);
  const activeTab = tab === 'task' && !narrow ? 'replay' : tab;
  const current = viewed ?? project.latest;
  const lastId = useRef(project.latest?.runId);
  const busy = !!state.busy || !!ticket;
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
    setOverlay(undefined);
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
  const open = (which: Overlay) => {
    session.dismiss();
    setOverlay(which);
  };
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
      choose('replay');
    }
    lastId.current = project.latest?.runId;
  }, [project.latest]);
  useEffect(() => {
    if (!state.visible) setOverlay(undefined);
  }, [state.visible]);
  useEffect(() => {
    setOverlay(undefined);
  }, [state.revision]);
  const modal = { ...props, close };
  const tabs = (
    <Tabs className="trial-tabs" value={activeTab} onValueChange={(value) => choose(value as Tab)}>
      <TabsList aria-label="试跑工作区" className={cn(narrow && 'grid w-full grid-cols-3')}>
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
          {draft.script.source && <span className="text-[11px] text-muted-foreground">V{draft.script.version}</span>}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
  return (
    <main className="flex h-dvh min-h-0 flex-col overflow-hidden" lang="zh-CN">
      <header className="flex min-h-[54px] shrink-0 items-center gap-2 border-b px-3 sm:px-5 min-[990px]:px-7">
        <h1 className="flex shrink-0 items-center gap-2 text-[15px] font-semibold tracking-tight">
          <TrialIcon />
          AI 测试助手
        </h1>
        {state.projectName && (
          <span className="ml-1 hidden min-w-0 truncate border-l pl-3 text-xs text-muted-foreground sm:block">
            {state.projectName}
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-0.5 min-[540px]:gap-1.5">
          <Button
            variant="ghost-muted"
            size="toolbar"
            title="新建试跑"
            aria-label="新建试跑"
            disabled={busy}
            onClick={() => {
              if (filled) open('new');
              else {
                reset();
                document.getElementById('address')?.focus();
              }
            }}
          >
            <Plus data-icon="inline-start" />
            <span className="hidden min-[590px]:inline">新建</span>
          </Button>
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
          <Button
            variant="outline"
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
      {narrow && <div className="shrink-0 px-4 pt-3">{tabs}</div>}
      <div className="scrollbar-sleek mx-auto max-h-[28dvh] w-full max-w-[1500px] shrink-0 overflow-y-auto px-4 not-empty:pt-3 sm:px-6">
        <Messages {...props} open={open} />
      </div>
      <div className="mx-auto grid min-h-0 w-full max-w-[1500px] flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] min-[820px]:grid-cols-[clamp(22rem,37%,29rem)_minmax(0,1fr)]">
        <aside
          aria-label="任务设置"
          className={cn(
            'trial-pane px-4 py-5 sm:px-6 min-[820px]:border-r min-[820px]:py-6 min-[1080px]:px-7',
            narrow && tab !== 'task' && 'hidden',
          )}
        >
          <TaskEditor {...props} open={open} />
        </aside>
        <article
          ref={panel}
          className={cn(
            'trial-pane px-4 pt-4 pb-6 sm:px-6 min-[820px]:pt-6 min-[1080px]:px-8',
            activeTab === 'task' && 'hidden',
          )}
        >
          <div className="mx-auto flex w-full max-w-[870px] flex-col gap-4">
            {!narrow && (
              <div className="flex flex-wrap items-center justify-between gap-1">
                {tabs}
                {!!current && (
                  <Button variant="ghost-muted" size="toolbar" onClick={() => open('history')}>
                    <History className="size-3.5" data-icon="inline-start" />
                    切换记录
                  </Button>
                )}
              </div>
            )}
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
      {state.review || overlay === 'review' ? (
        <ReviewDialog {...modal} />
      ) : overlay === 'environment' ? (
        <Environment {...modal} />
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
mount(Page, 'page');
