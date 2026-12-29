import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity,
  AlertTriangle,
  ChevronRight,
  FolderOpen,
  History,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { getPanelAPI, type PanelAPI } from '../src/sdk.ts';
import { desktopClient, isActive, message, type Preview, type Scheme, type Support } from './client.ts';
import { Editor, useDraft, type EditorHandle } from './editor.tsx';
import { HistoryView, SaveScheme, SchemeReview, Schemes } from './library.tsx';
import { maxSteps, restore, targetIssue } from './plan.ts';
import { DesktopIcon, elapsed, IconButton, Modal, Notice, RunProgress, Status, Steps, Timeline, when } from './shared.tsx';
import { AccessStatus, canUseWindow, TargetBar, useControlFilter, WindowControls, type Target } from './target.tsx';
import { usePanelState, useRun } from './use-run.ts';
import './theme.css';

const sections = {
  compose: ['步骤编排', ListChecks],
  plans: ['方案库', FolderOpen],
  history: ['运行记录', History],
} as const;
type Tab = keyof typeof sections;
type Dialog = { type: 'save' } | { type: 'open'; scheme?: Scheme } | { type: 'review'; preview: Preview };

// Keep a single control picker in the document, beside the editor on wide
// screens and just below the selected window on smaller Work surfaces.
const wide = window.matchMedia('(min-width: 48rem)');
function subscribeLayout(change: () => void) {
  wide.addEventListener('change', change);
  return () => wide.removeEventListener('change', change);
}

function Page({ work }: { work: PanelAPI }) {
  const client = useMemo(() => desktopClient(work), [work]);
  const { visible, generation } = usePanelState(work);
  const [tab, setTab] = useState<Tab>('compose');
  const [dialog, modal] = useState<Dialog>();
  const [support, setSupport] = useState<Support>();
  const [target, setTarget] = useState<Target>();
  const [busy, lock] = useState('');
  const [error, fail] = useState('');
  const [problem, warn] = useState('');
  const [notice, notify] = useState('');
  const [ownRun, setOwnRun] = useState<string>();
  const [resultVisible, showResult] = useState(false);
  const desktop = useSyncExternalStore(subscribeLayout, () => wide.matches);
  const content = useRef<HTMLElement>(null);
  const generationRef = useRef(0);
  const targetRef = useRef<Target | undefined>(undefined);
  const inFlight = useRef(false);
  const draft = useDraft();
  const { plan, scheme } = draft;
  const editor = useRef<EditorHandle>(null);
  const progress = useRun(work, client, visible && support?.granted === true, generation);
  const { run } = progress;
  const supported = client.supported();
  const locked = !!busy || progress.busy;
  const switchBlocked = locked || !!dialog || draft.dirty || plan.steps.some((step) => !!step.value);
  useEffect(() => {
    if (visible && work.host.has('work.setProjectSwitchBlocked'))
      void work.host.call('work.setProjectSwitchBlocked', { blocked: switchBlocked }).catch(() => {});
  }, [work, visible, generation, switchBlocked]);
  const canExecute = supported && canUseWindow(support);
  const view = target?.view;
  const filter = useControlFilter(view);
  const blocked = view
    ? plan.steps.flatMap((step) => {
        const msg = targetIssue(step, view.controls, view.truncated);
        return msg ? [{ line: step.line, message: msg }] : [];
      })
    : [];
  const hint = progress.busy
    ? '运行期间请保持整页可见，切换页面会停止后续步骤。'
    : !canExecute
      ? '可先编写步骤，填写值仅在本次草稿中保留。'
      : !target
        ? '选择应用并读取窗口后即可审阅。'
        : !view
          ? '请先读取目标窗口。'
          : !view.controls.length
            ? '没有可访问的控件，请更换窗口后重新读取。'
            : !plan.count
              ? '从窗口控件添加步骤，或直接输入中文操作。'
              : plan.issues.length || blocked.length
                ? '请先修正步骤。'
                : '';

  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [tab, resultVisible]);

  function bind(next?: Target) {
    targetRef.current = next;
    setTarget(next);
  }
  function release() {
    const session = targetRef.current?.sessionId;
    bind();
    warn('');
    if (session && visible && client.has('testing.desktop.close')) void client.close(session).catch(() => {});
  }
  async function perform(kind: string, task: (active: () => boolean) => Promise<void>) {
    if (inFlight.current || !visible) return;
    const epoch = generationRef.current;
    const active = () => epoch === generationRef.current;
    inFlight.current = true;
    lock(kind);
    fail('');
    warn('');
    notify('');
    try {
      await task(active);
    } catch (e) {
      if (!active()) return;
      if (['read', 'select', 'status'].includes(kind)) {
        release();
        warn(message(e));
      } else {
        if (kind === 'preview' && /失效|过期|权限|授权/.test(message(e))) release();
        fail(message(e));
      }
    } finally {
      if (active()) {
        inFlight.current = false;
        lock('');
      }
    }
  }
  function refresh() {
    release();
    if (!client.supported()) {
      setSupport(undefined);
      return;
    }
    void perform('status', async (active) => {
      setSupport(undefined);
      const next = await client.status();
      if (active()) setSupport(next);
    });
  }
  // The host also invalidates the native handle on its own visibility event.
  // An inactive iframe cannot call the bridge to perform cleanup itself.
  useLayoutEffect(() => {
    ++generationRef.current;
    inFlight.current = false;
    lock('');
    modal(undefined);
    if (!visible) {
      bind();
      setSupport(undefined);
      return;
    }
    if (tab === 'compose') refresh();
    return () => {
      ++generationRef.current;
    };
  }, [visible, generation, tab, client]);
  useEffect(() => {
    if (run && isActive(run)) showResult(true);
  }, [run]);
  function select() {
    void perform('select', async (active) => {
      release();
      showResult(false);
      const result = await client.select();
      if (active() && result) bind(result);
    });
  }
  function read() {
    if (!target) return;
    void perform('read', async (active) => {
      bind({ app: target.app, sessionId: target.sessionId });
      const view = await client.read(target.sessionId);
      if (active()) bind({ ...target, view });
    });
  }
  function review() {
    if (!target?.view || hint || locked || !plan.steps.length || blocked.length) return;
    void perform('preview', async (active) => {
      const preview = await client.preview(target.sessionId, plan.steps, scheme);
      if (!active()) return;
      if (work.host.reviewsTestRuns) await requestRun(preview, active);
      else modal({ type: 'review', preview });
    });
  }
  function start(preview: Preview) {
    void perform('start', (active) => requestRun(preview, active));
  }
  async function requestRun(preview: Preview, active: () => boolean) {
    if (!target || locked || !canExecute) return;
    if (preview.expires <= Date.now()) {
      modal(undefined);
      fail('预览已过期，请重新审阅。');
      return;
    }
    const requestId = client.requestId();
    // The trusted Work confirmation replaces the in-frame preview.
    modal(undefined);
    try {
      const runId = await client.start(preview.previewId, requestId);
      if (active()) {
        setOwnRun(runId);
        progress.follow({ runId });
        showResult(true);
        // Ownership has moved to the running batch. Closing would cancel it.
        bind();
      }
    } catch (cause) {
      if (!active()) return;
      if (
        /取消|拒绝|过期|失效|更改|已变化|未授权|权限|请在可见|参数无效|cancel|denied/i.test(
          cause instanceof Error ? cause.message : '',
        )
      ) {
        release();
        fail(message(cause));
      } else {
        bind();
        setOwnRun(undefined);
        showResult(true);
        progress.follow({ requestId });
        notify('未收到开始回执，正在查询原请求。不会重复运行。');
      }
    }
  }
  function cancelReview() {
    modal(undefined);
    // A cancelled preview includes transient values. Discard it immediately.
    release();
    notify('已取消审阅，未执行任何步骤。请重新选择窗口后再试。');
  }
  function navigate(next: Tab) {
    if (locked || next === tab) return;
    release();
    setTab(next);
    fail('');
    notify('');
  }
  function open(scheme?: Scheme) {
    if (!scheme && !draft.text && !draft.scheme) {
      navigate('compose');
      return;
    }
    modal({ type: 'open', scheme });
  }
  function load(scheme?: Scheme) {
    release();
    setOwnRun(undefined);
    showResult(false);
    fail('');
    modal(undefined);
    draft.replace(scheme ? restore(scheme.steps) : '', scheme);
    setTab('compose');
    if (scheme) notify('已载入方案，运行前请重新选择窗口并补齐本次输入。');
  }
  const canSave =
    (support?.granted === true && client.has('testing.assets.save')) ||
    (client.has('storage.set') && client.has('workspace.readContext'));
  const controlsLocked = locked || dialog?.type === 'review';
  const composing = visible && tab === 'compose';
  const access = composing && (
    <AccessStatus
      support={support}
      supported={supported}
      checking={busy === 'status'}
      locked={controlsLocked}
      refresh={refresh}
    />
  );
  const picker = composing && canExecute && !progress.busy && (desktop || view) && (
    <WindowControls
      filter={filter}
      disabled={controlsLocked || plan.count >= maxSteps}
      add={(text) => editor.current?.append(text)}
    />
  );
  return (
    <div className="flex h-dvh min-w-0 flex-col overflow-hidden md:flex-row">
      <aside className="bg-muted/35 scrollbar-sleek flex shrink-0 flex-col gap-1 border-b px-3 py-2 md:h-full md:w-60 md:gap-3 md:overflow-y-auto md:border-r md:border-b-0 md:p-3">
        <header className="flex h-8 shrink-0 items-center gap-2 px-1 md:px-2">
          <DesktopIcon />
          <h1 className="mr-auto text-sm font-semibold">本机应用测试</h1>
          {!desktop && access}
        </header>
        <nav aria-label="本机应用测试" className="flex gap-0.5 md:flex-col">
          {(Object.keys(sections) as Tab[]).map((key) => {
            const [label, Icon] = sections[key];
            return (
              <Button
                key={key}
                size="sm"
                variant={tab === key ? 'ghost' : 'ghost-muted'}
                aria-label={label}
                aria-current={tab === key ? 'page' : undefined}
                className={cn(
                  'min-w-0 flex-1 gap-1.5 text-xs font-normal md:w-full md:flex-none md:justify-start md:gap-2.5 md:text-[13px]',
                  tab === key && 'bg-accent text-accent-foreground font-medium',
                )}
                disabled={locked && tab !== key}
                onClick={() => navigate(key)}
              >
                <Icon data-icon="inline-start" className="size-3.5 md:size-4" />
                {label}
                {key === 'compose' && draft.dirty && (
                  <span className="bg-muted-foreground size-1.5 shrink-0 rounded-full md:ml-auto" aria-label="未保存" />
                )}
              </Button>
            );
          })}
        </nav>
        {desktop && picker && (
          <>
            <Separator />
            {picker}
          </>
        )}
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="text-muted-foreground hidden min-h-12 shrink-0 items-center gap-2 border-b px-5 text-xs md:flex">
          <span>本机应用测试</span>
          <ChevronRight className="size-3" aria-hidden />
          <span className="text-foreground mr-auto">{sections[tab][0]}</span>
          {desktop && access}
        </header>
        <main ref={content} aria-label={sections[tab][0]} className="scrollbar-sleek min-h-0 min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto min-w-0 max-w-6xl space-y-5 p-4 sm:p-6 xl:p-8">
            {error && <Notice close={() => fail('')}>{error}</Notice>}
            {notice && (
              <Notice error={false} close={() => notify('')}>
                {notice}
              </Notice>
            )}
            {composing && (
              <div className="flex min-w-0 flex-col gap-5">
                {progress.error && (
                  <Notice>
                    {progress.error}{' '}
                    <Button variant="link" size="xs" onClick={progress.refresh}>
                      刷新状态
                    </Button>
                  </Notice>
                )}
                {progress.pending && !progress.error && (
                  <p className="text-muted-foreground flex items-center gap-2 text-xs" role="status">
                    <Spinner />
                    正在查询运行状态…
                  </p>
                )}
                {run && (resultVisible || progress.busy) && (
                  <section className="space-y-4 pointer-fine:space-y-3 border-b pb-5" aria-label="本次运行">
                    <header className="flex flex-wrap items-center gap-2">
                      <h2 className="flex items-center gap-2 text-base font-semibold">
                        <Activity className="size-4" aria-hidden />
                        本次运行
                      </h2>
                      <Status status={run.status} />
                      <span className="text-muted-foreground mr-auto text-xs">
                        {when(run.started)} · {elapsed(run.duration)}
                      </span>
                      <IconButton label="刷新进度" onClick={progress.refresh}>
                        <RefreshCw data-icon="inline-start" />
                      </IconButton>
                      {isActive(run) ? (
                        <Button
                          size="toolbar"
                          variant="outline"
                          disabled={progress.stopping || run.status === 'stopping'}
                          onClick={progress.stop}
                        >
                          <Square data-icon="inline-start" />
                          停止运行
                        </Button>
                      ) : (
                        <Button size="toolbar" variant="ghost-muted" onClick={() => showResult(false)}>
                          收起
                        </Button>
                      )}
                    </header>
                    <RunProgress run={run} />
                    <Timeline
                      run={run}
                      locate={ownRun === run.runId && !isActive(run) ? (line) => editor.current?.focusLine(line) : undefined}
                    />
                    {run.unsaved && (
                      <Notice>
                        本次记录尚未保存。
                        {client.has('testing.desktop.retryRecord') && (
                          <Button
                            variant="link"
                            size="xs"
                            onClick={() =>
                              void perform('retry', async () => {
                                await client.retry(run.runId);
                                progress.refresh();
                              })
                            }
                          >
                            重试保存记录
                          </Button>
                        )}
                      </Notice>
                    )}
                    <p className="text-muted-foreground text-xs leading-5">
                      {isActive(run)
                        ? '停止不会撤销已送达的操作。'
                        : '复测会从第一步开始。请核对已送达的动作，重新选择窗口后再运行。'}
                    </p>
                  </section>
                )}
                <Editor
                  key={generation}
                  ref={editor}
                  draft={draft}
                  blocked={blocked}
                  locked={controlsLocked}
                  running={progress.busy}
                  save={canSave ? () => modal({ type: 'save' }) : undefined}
                  reset={() => open()}
                  hint={hint}
                  importText={
                    client.has('testing.drafts.importSelection')
                      ? async () => (await client.importSelection()).text
                      : undefined
                  }
                  review={canExecute ? review : undefined}
                >
                  {!progress.busy && (
                    <TargetBar
                      {...{ support, supported, busy, target, select, read, release }}
                      error={problem}
                      locked={controlsLocked}
                    />
                  )}
                  {!desktop && picker}
                </Editor>
              </div>
            )}
            {visible && tab === 'plans' && (
              <Schemes
                key={generation}
                client={client}
                visible={visible}
                load={open}
                create={() => open()}
                remove={(s) => {
                  if (s.id === scheme?.id) draft.setScheme(undefined);
                }}
              />
            )}
            {visible && tab === 'history' && <HistoryView key={generation} client={client} visible={visible} />}
          </div>
        </main>
      </div>
      {dialog?.type === 'save' && (
        <SaveScheme
          client={client}
          draft={draft}
          close={() => modal(undefined)}
          saved={(s) => {
            draft.setScheme(s);
            modal(undefined);
            const name = Array.from(s.name);
            const label = name.length > 20 ? name.slice(0, 20).join('') + '…' : s.name;
            notify('已保存「' + label + '」v' + s.revision + '，不含填写值。');
          }}
        />
      )}
      {dialog?.type === 'open' && (
        <SchemeReview
          dirty={draft.dirty || plan.steps.some((s) => !!s.value)}
          scheme={dialog.scheme}
          close={() => modal(undefined)}
          load={() => load(dialog.scheme)}
        />
      )}
      {dialog?.type === 'review' && target && (
        <Modal
          title="审阅本次运行"
          close={cancelReview}
          locked={busy === 'start'}
          hint="请确认窗口和动作顺序。下一步由 Work 单独确认，取消不会操作应用。"
        >
          <div className="bg-muted/50 space-y-1 rounded-lg px-3 py-2.5 text-[13px] wrap-anywhere">
            <p className="font-medium">
              {target.app} · {view?.window || '未命名窗口'}
            </p>
            <p className="text-muted-foreground text-xs">
              {scheme ? scheme.name + ' · v' + scheme.revision + (draft.dirty ? ' · 含未保存修改' : '') : '未保存草稿'} ·{' '}
              {plan.count} 步
            </p>
          </div>
          <Steps steps={plan.steps} />
          {plan.steps.some((s) => s.action !== 'check') && (
            <p className="text-status-warning-text flex items-start gap-2 text-xs leading-5">
              <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
              填写会覆盖原内容，点击可能提交数据。停止不会撤销操作，复测可能重复写入。
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" size="sm" disabled={locked} onClick={cancelReview}>
              取消
            </Button>
            <Button size="sm" disabled={locked} onClick={() => start(dialog.preview)}>
              {busy === 'start' ? <Spinner data-icon="inline-start" /> : <ShieldCheck data-icon="inline-start" />}交给 Work
              确认
            </Button>
          </DialogFooter>
        </Modal>
      )}
    </div>
  );
}

function Offline() {
  const draft = useDraft();
  const [reset, ask] = useState(false);
  return (
    <main>
      <header className="flex min-h-12 items-center gap-2 border-b px-4 sm:px-5">
        <DesktopIcon />
        <h1 className="mr-auto text-sm font-semibold">本机应用测试</h1>
        <Badge variant="outline" className="text-muted-foreground font-normal">
          临时编辑
        </Badge>
      </header>
      <div className="mx-auto min-w-0 max-w-4xl p-4 sm:p-6 xl:p-8">
        <Editor
          draft={draft}
          locked={false}
          reset={() => ask(true)}
          blocked={[]}
          hint="关闭页面后草稿会清空。请在 Work 中打开插件以保存方案、读取窗口和运行。"
        />
      </div>
      {reset && (
        <SchemeReview
          dirty
          close={() => ask(false)}
          load={() => {
            draft.replace('');
            ask(false);
          }}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render('work' in globalThis ? <Page work={getPanelAPI()} /> : <Offline />);
