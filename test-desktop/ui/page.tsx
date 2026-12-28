import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AlertTriangle, FolderOpen, History, ListChecks, RefreshCw, ShieldCheck, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DialogFooter } from '@/components/ui/dialog';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { getPanelAPI, type PanelAPI } from '../src/sdk.ts';
import { desktopClient, isActive, message, type Preview, type Scheme, type Support } from './client.ts';
import { Editor, useDraft, type EditorHandle } from './editor.tsx';
import { HistoryView, SaveScheme, SchemeReview, Schemes } from './library.tsx';
import { restore, targetIssue } from './plan.ts';
import { DesktopIcon, elapsed, IconButton, Modal, Notice, RunProgress, Steps, Timeline, when } from './shared.tsx';
import { TargetPane, type Target } from './target.tsx';
import { usePanelState, useRun } from './use-run.ts';
import './theme.css';

const sections = { compose: ['步骤编排', ListChecks], plans: ['方案库', FolderOpen], history: ['运行记录', History] } as const;
type Tab = keyof typeof sections;
type Dialog = { type: 'save' } | { type: 'open'; scheme?: Scheme } | { type: 'review'; preview: Preview };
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
  const canExecute = supported && support?.supported && support.platform === 'darwin' && support.authorized && support.granted;
  const view = target?.view;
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
                ? '请核对上方步骤。'
                : '';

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
      if (active()) modal({ type: 'review', preview });
    });
  }
  function start(preview: Preview) {
    if (!target || locked || !canExecute) return;
    if (preview.expires <= Date.now()) {
      modal(undefined);
      fail('预览已过期，请重新审阅。');
      return;
    }
    const requestId = client.requestId();
    void perform('start', async (active) => {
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
    });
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
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[1200px] flex-col px-4 pt-4 pb-7 sm:px-6 sm:pt-5 lg:px-8 lg:pt-7">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b pb-4 sm:mb-6">
        <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <DesktopIcon />
          本机应用测试
        </h1>
        <nav aria-label="本机应用测试" className="bg-muted inline-flex max-w-full items-center gap-0.5 rounded-lg p-0.5">
          {(Object.keys(sections) as Tab[]).map((key) => {
            const [label, Icon] = sections[key];
            return (
              <Button
                key={key}
                size="toolbar"
                variant="ghost-muted"
                aria-current={tab === key ? 'page' : undefined}
                className={cn('gap-1.5 px-2.5', tab === key && 'bg-background text-foreground hover:bg-background shadow-xs')}
                disabled={locked && tab !== key}
                onClick={() => navigate(key)}
              >
                <Icon data-icon="inline-start" className="size-3.5" />
                {label}
              </Button>
            );
          })}
        </nav>
      </header>
      {error && (
        <div className="mb-4">
          <Notice close={() => fail('')}>{error}</Notice>
        </div>
      )}
      {notice && (
        <div className="mb-4">
          <Notice error={false} close={() => notify('')}>
            {notice}
          </Notice>
        </div>
      )}
      {visible && tab === 'compose' && (
        <div className="grid min-w-0 gap-6 md:grid-cols-[minmax(15rem,30%)_minmax(0,1fr)] lg:gap-8">
          <div className="min-w-0 border-b pb-5 md:border-r md:border-b-0 md:pr-6 md:pb-0 lg:pr-8">
            <TargetPane
              {...{ support, supported, busy, target, select, read, release, refresh }}
              error={problem}
              locked={controlsLocked}
              full={plan.count >= 40}
              add={(text) => editor.current?.append(text)}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-5">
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
                client.has('testing.drafts.importSelection') ? async () => (await client.importSelection()).text : undefined
              }
              review={canExecute ? review : undefined}
            />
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
              <section className="order-first space-y-3 rounded-xl border p-4" aria-label="本次运行">
                <header className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[13px] font-semibold">本次运行</h2>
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
          </div>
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
      {dialog?.type === 'save' && (
        <SaveScheme
          client={client}
          draft={draft}
          close={() => modal(undefined)}
          saved={(s) => {
            draft.setScheme(s);
            modal(undefined);
            notify('已保存「' + s.name + '」v' + s.revision + '，不含填写值。');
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
              {busy === 'start' ? <Spinner data-icon="inline-start" /> : <ShieldCheck data-icon="inline-start" />}交给 Work 确认
            </Button>
          </DialogFooter>
        </Modal>
      )}
    </main>
  );
}

function Offline() {
  const draft = useDraft();
  const [reset, ask] = useState(false);
  return (
    <main className="mx-auto max-w-3xl space-y-5 p-4 sm:p-8">
      <h1 className="flex items-center gap-2 text-base font-semibold">
        <DesktopIcon />
        本机应用测试
      </h1>
      <Editor
        draft={draft}
        locked={false}
        reset={() => ask(true)}
        blocked={[]}
        hint="此处仅临时编辑。请在 Work 中打开插件以保存方案、读取窗口和运行。"
      />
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
