import { useEffect, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { Bookmark, CalendarClock, ChevronDown, CircleAlert, Play, RefreshCw, RotateCcw, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import {
  defaults,
  pending,
  plan,
  summary,
  type Build,
  type Definition,
  type Preset,
  type Status,
  type Target,
  type Ticket,
  type Values,
} from '../shared/builds.ts';
import { api, message, request } from './bridge.ts';
import { Latest, Loading, Problem } from './common.tsx';
import { ConfirmBuild, PresetDialog } from './confirm.tsx';
import { Fields } from './fields.tsx';

export type Selection = { target: Target; preset?: Preset; replay?: Build };
export function selectionId({ target, preset, replay }: Selection) {
  return preset?.id ?? replay?.id ?? target.kind + '/' + target.key;
}
export function Editor({
  selection,
  cache,
  browsing,
  switcher,
  browse,
  saved,
  started,
  revision,
}: {
  selection: Selection;
  cache: Map<string, Values>;
  browsing: boolean;
  switcher: Ref<HTMLButtonElement>;
  browse: () => void;
  saved: (value?: Preset) => void;
  started: (value: Build) => void;
  revision: number;
}) {
  const { target, preset, replay } = selection;
  const id = selectionId(selection);
  const body = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  // WebKit resets scrollTop when the picker hides this pane. A different
  // selection mounts a fresh Editor and always starts at the top.
  useLayoutEffect(() => {
    if (!browsing && body.current) body.current.scrollTop = position.current;
  }, [browsing]);
  const opener = useRef<HTMLButtonElement | null>(null);
  const restore = () => opener.current?.focus({ preventScroll: true });
  const [spec, setSpec] = useState<Definition>(),
    [error, fail] = useState(''),
    [reload, refresh] = useState(0);
  const [ticket, setTicket] = useState<Ticket>(),
    [reviewing, setReviewing] = useState(false),
    [problem, setProblem] = useState('');
  const [status, setStatus] = useState<Status>(),
    [statusError, statusFail] = useState(''),
    [statusVersion, refreshStatus] = useState(0);
  const [dialog, show] = useState<'save' | 'remove'>();
  const [canSchedule, setCanSchedule] = useState(() => api.host.has('work.openBuildAutomation'));
  useEffect(() => {
    const sub = api.on('host.methodsChanged', () => setCanSchedule(api.host.has('work.openBuildAutomation')));
    return () => sub.dispose();
  }, []);
  const [changes, write] = useState<Values | undefined>(() => cache.get(id) ?? preset?.values ?? replay?.values);
  const { kind, key } = target;
  function change(values: Values) {
    cache.set(id, values);
    write(values);
    setProblem('');
  }
  useEffect(() => {
    const c = new AbortController();
    setSpec(undefined);
    fail('');
    setProblem('');
    void request('describe', { kind, key }, c.signal).then(
      (v) => {
        if (!c.signal.aborted) setSpec(v);
      },
      (e) => {
        if (!c.signal.aborted) fail(message(e));
      },
    );
    return () => c.abort();
  }, [kind, key, reload]);
  useEffect(() => {
    if (!spec) return;
    const c = new AbortController();
    setStatus(undefined);
    statusFail('');
    void request('latest', { kind, key }, c.signal).then(
      (v) => {
        if (!c.signal.aborted) setStatus(v);
      },
      (e) => {
        if (!c.signal.aborted) statusFail(message(e));
      },
    );
    return () => c.abort();
  }, [spec, kind, key, statusVersion, revision]);
  if (!spec)
    return (
      <div className="grid min-w-0 gap-3 p-4 sm:p-6">
        <Button ref={switcher} size="sm" variant="outline" className="mr-auto md:hidden" onClick={browse}>
          切换流水线
        </Button>
        {error ? <Problem text={error} retry={() => refresh((v) => v + 1)} /> : <Loading text="正在读取构建参数" />}
      </div>
    );
  const initial = defaults(spec),
    values = changes ?? initial;
  const info = summary(spec, values);
  const changed =
    Object.keys(values).some((k) => values[k] !== initial[k]) ||
    Object.keys(initial).some((k) => !Object.hasOwn(values, k));
  const draft = { target, values };
  let validation = '';
  try {
    plan(spec, values);
  } catch (e) {
    validation = message(e);
  }
  const noSelection = validation === '请至少选择一个构建组件。';
  const unavailable = status && (pending(status.state) || status.state === '未创建' || status.state === '未知');
  const disabled = !!validation || reviewing;
  const review = async () => {
    if (disabled) return;
    setReviewing(true);
    setProblem('');
    try {
      setTicket(await request('review', draft));
    } catch (e) {
      setProblem(message(e));
    } finally {
      setReviewing(false);
    }
  };
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col" aria-label="流水线详情">
      <header className="mx-auto flex w-full max-w-4xl min-w-0 shrink-0 items-center gap-2 px-3 pt-4 pb-1.5 sm:px-6 sm:pt-5 lg:px-8">
        <h2
          className="line-clamp-2 min-w-0 text-base leading-6 font-semibold wrap-anywhere sm:text-lg"
          title={preset?.name ?? spec.title}
        >
          {preset?.name ?? spec.title}
        </h2>
        <Badge variant="secondary" className="hidden sm:inline-flex">
          {kind === 'project' ? '项目' : '产品'}
        </Badge>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {preset && (
            <Button
              variant="ghost-muted"
              size="icon-toolbar"
              aria-label="移除常用流水线"
              title="移除常用流水线"
              onClick={(e) => {
                opener.current = e.currentTarget;
                show('remove');
              }}
            >
              <Trash2 data-icon="inline-start" />
            </Button>
          )}
          <Button
            size="icon-toolbar"
            variant="ghost-muted"
            disabled={reviewing}
            title="刷新流水线参数"
            aria-label="刷新流水线参数"
            onClick={() => refresh((v) => v + 1)}
          >
            <RefreshCw data-icon="inline-start" />
          </Button>
          <Button
            ref={switcher}
            size="toolbar"
            variant="outline"
            className="md:hidden"
            onClick={() => {
              position.current = body.current?.scrollTop ?? 0;
              browse();
            }}
          >
            切换流水线
            <ChevronDown data-icon="inline-end" />
          </Button>
        </div>
      </header>
      <div
        ref={body}
        className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto overscroll-contain"
        role="region"
        aria-label="构建状态与参数"
      >
        <div className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-4 pointer-fine:gap-3 px-3 pb-4 sm:gap-5 sm:px-6 sm:pb-5 lg:px-8">
          <p className="text-muted-foreground text-xs leading-5 wrap-anywhere">
            <code className="text-foreground/80">{spec.key}</code>
            {spec.description && ' · ' + spec.description}
          </p>
          <Latest target={target} status={status} error={statusError} onRefresh={() => refreshStatus((v) => v + 1)} />
          <Card className="min-w-0 gap-3 [--card-spacing:--spacing(3)] sm:gap-4 sm:[--card-spacing:--spacing(5)]">
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-sm font-semibold">构建参数</CardTitle>
              {replay && <Badge variant="outline">复用{replay.number ? ' #' + replay.number : '参数'}</Badge>}
              <Button size="xs" variant="ghost-muted" disabled={!changed || reviewing} onClick={() => change(initial)}>
                <RotateCcw data-icon="inline-start" />
                恢复默认
              </Button>
            </CardHeader>
            <CardContent className="grid min-w-0 gap-3">
              {!spec.blocked && (
                <div inert={reviewing} className="min-w-0">
                  <Fields spec={spec} values={values} change={change} />
                </div>
              )}
              {validation && !noSelection && <Problem text={validation} />}
              {problem && <Problem text={problem} />}
            </CardContent>
            <CardFooter className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="grid min-w-0 gap-1 text-xs leading-5">
                <span
                  className={
                    info.deploy
                      ? 'text-status-warning-text flex items-start gap-1 wrap-anywhere'
                      : 'text-muted-foreground'
                  }
                >
                  {info.deploy && <CircleAlert className="mt-0.5 size-3.5 shrink-0" />}
                  {info.impact}
                </span>
                {unavailable ? (
                  <span>当前{status.state}，请刷新构建状态后再提交。</span>
                ) : noSelection ? (
                  <span>{validation}</span>
                ) : null}
              </div>
              <div className="ml-auto flex flex-wrap justify-end gap-2">
                {canSchedule && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={reviewing}
                    onClick={() => {
                      setProblem('');
                      void api.host
                        .call('work.openBuildAutomation', {
                          actionId: 'pipeline',
                          draft,
                          mode: validation ? 'inspect' : 'build',
                        })
                        .catch(() => setProblem('无法打开自动化，请检查本机项目、插件授权和 Worker，再重试。'));
                    }}
                  >
                    <CalendarClock data-icon="inline-start" />
                    {validation ? '添加定时巡检' : '添加到自动化'}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={(e) => {
                    opener.current = e.currentTarget;
                    show('save');
                  }}
                >
                  <Bookmark data-icon="inline-start" />
                  {preset ? '编辑常用' : '保存为常用'}
                </Button>
                <Button
                  size="sm"
                  disabled={disabled || unavailable}
                  onClick={(e) => {
                    opener.current = e.currentTarget;
                    void review();
                  }}
                >
                  {reviewing ? <Spinner /> : <Play data-icon="inline-start" />}
                  {reviewing ? '正在核对' : '预览构建'}
                </Button>
              </div>
            </CardFooter>
          </Card>
        </div>
      </div>
      {ticket && (
        <ConfirmBuild
          restore={restore}
          ticket={ticket}
          close={() => setTicket(undefined)}
          started={(run) => {
            setTicket(undefined);
            started(run);
          }}
        />
      )}
      {dialog && (
        <PresetDialog
          restore={restore}
          current={preset}
          draft={draft}
          title={spec.title}
          remove={dialog === 'remove'}
          close={() => show(undefined)}
          saved={(next) => {
            show(undefined);
            if (preset) cache.delete(preset.id);
            saved(next);
          }}
        />
      )}
    </section>
  );
}
