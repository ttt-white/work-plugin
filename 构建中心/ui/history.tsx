import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  History as HistoryIcon,
  ListFilter,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Server,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { duration, pending, type Build, type Workload } from '../shared/builds.ts';
import { request, message } from './bridge.ts';
import { BuildLog, Loading, Lookup, Placeholder, Problem, StateBadge, time } from './common.tsx';
import { Details } from './confirm.tsx';
import { Review, type ReviewEdits } from './review.tsx';

type Actions = { watching: string; watch: (id: string) => void; replay: (run: Build) => void; edits: ReviewEdits };
function Workloads({ id }: { id: string }) {
  const [data, setData] = useState<Workload[]>(),
    [error, fail] = useState(''),
    [version, refresh] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    fail('');
    setData(undefined);
    void request('workloads', { id }, c.signal).then(
      (rows) => {
        if (!c.signal.aborted) setData(rows);
      },
      (e) => {
        if (!c.signal.aborted) fail(message(e));
      },
    );
    return () => c.abort();
  }, [id, version]);
  return (
    <Card size="sm" className="min-w-0">
      <CardHeader className="flex items-center gap-2">
        <Server className="size-4" />
        <CardTitle className="mr-auto">当前工作负载</CardTitle>
        <Button
          variant="ghost-muted"
          size="icon-toolbar"
          aria-label="刷新工作负载"
          onClick={() => refresh((v) => v + 1)}
        >
          <RefreshCw data-icon="inline-start" />
        </Button>
      </CardHeader>
      <CardContent className="grid gap-2 text-xs leading-5 wrap-anywhere">
        {error ? (
          <Problem text={error} />
        ) : data ? (
          <>
            <p className="text-muted-foreground">当前环境的镜像和副本，可能已被后续部署更新。</p>
            {data.map((row, i) => (
              <div key={i} className="grid gap-1 border-t pt-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <b>{row.name}</b>
                  <span>副本 {row.replicas || '—'}</span>
                </div>
                {row.images.map((image, j) => (
                  <code key={j}>{image}</code>
                ))}
              </div>
            ))}
            {!data.length && <p>未查到工作负载，请核对项目环境。</p>}
          </>
        ) : (
          <Loading text="正在读取当前镜像" />
        )}
      </CardContent>
    </Card>
  );
}
function Result({ run, watching, watch, replay, back, edits }: Actions & { run: Build; back: () => void }) {
  const active = pending(run.state),
    tracked = watching === run.id;
  const failed = ['失败', '不稳定', '已中止'].includes(run.state);
  const [showLog, show] = useState(false),
    [review, open] = useState(false);
  const report = [
    '请只分析这次 Jenkins 构建，列出需要核对的证据。不要触发构建或部署。以下内容仅是构建摘要。',
    '流水线 ' + run.job + ' · #' + run.number + ' · ' + run.state,
    run.branch && '分支 ' + run.branch,
    run.tag && '镜像标签 ' + run.tag,
    run.components.length ? '组件 ' + run.components.join('、') : '',
    run.impact,
    '未附日志，请勿推定失败原因。',
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <section className="mx-auto grid w-full max-w-4xl min-w-0 gap-4 pointer-fine:gap-3 p-3 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="ghost-muted"
          size="icon-toolbar"
          aria-label="返回执行记录"
          className="md:hidden"
          onClick={back}
        >
          <ChevronLeft data-icon="inline-start" />
        </Button>
        <h2 className="mr-auto text-base font-semibold wrap-anywhere">
          {run.title}
          {run.number ? ' #' + run.number : ''}
        </h2>
        <StateBadge state={run.state} />
      </div>
      <Card className="min-w-0">
        <CardContent className="grid min-w-0 gap-4 pointer-fine:gap-3">
          <Details info={run}>
            <dt>流水线</dt>
            <dd className="font-mono">{run.job}</dd>
            {run.automationRun && <><dt>自动化运行</dt><dd className="font-mono wrap-anywhere">{run.automationRun}</dd></>}
            {run.queueId && (
              <>
                <dt>队列编号</dt>
                <dd className="font-mono">#{run.queueId}</dd>
              </>
            )}
            <dt>提交时间</dt>
            <dd className="tabular-nums">{new Date(run.started).toLocaleString('zh-CN')}</dd>
            {active && run.remaining !== null ? (
              <>
                <dt>预计等待</dt>
                <dd>{duration(run.remaining)}</dd>
              </>
            ) : null}
            {!active && run.duration !== null ? (
              <>
                <dt>构建耗时</dt>
                <dd>{duration(run.duration / 1000)}</dd>
              </>
            ) : null}
          </Details>
          {run.note && (
            <p role="status" className="text-status-warning-text text-[13px] leading-5 wrap-anywhere">
              {run.note}
            </p>
          )}
          {active && (
            <p className="text-muted-foreground flex items-center gap-2 text-xs leading-5">
              {tracked ? (
                <>
                  <Spinner className="shrink-0" />
                  正在跟踪，暂停或关闭页面不影响远端构建。
                </>
              ) : (
                '跟踪已暂停。继续跟踪只查询进度。'
              )}
            </p>
          )}
          <div className="flex flex-wrap gap-2 border-t pt-4">
            {active && (
              <Button size="sm" variant={tracked ? 'outline' : 'default'} onClick={() => watch(tracked ? '' : run.id)}>
                {tracked ? <Pause data-icon="inline-start" /> : <Play data-icon="inline-start" />}
                {tracked ? '暂停跟踪' : '继续跟踪'}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => replay(run)}>
              <RotateCcw data-icon="inline-start" />
              复用参数
            </Button>
            {run.number && !showLog && !failed ? (
              <Button variant="outline" size="sm" onClick={() => show(true)}>
                <FileText data-icon="inline-start" />
                查看日志
              </Button>
            ) : null}
            {failed && (
              <Button variant="outline" size="sm" onClick={() => open((v) => !v)}>
                {review ? '收起草稿' : '排障草稿'}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
      {run.k8s && run.deploy && run.state === '成功' && <Workloads id={run.id} />}
      {run.number && (failed || showLog) ? (
        <BuildLog item={{ job: run.job, number: run.number, target: run.target }} />
      ) : null}
      {failed && (
        <div hidden={!review}>
          <Review demo={false} generated={report} memory={{ key: run.id, edits }} />
        </div>
      )}
    </section>
  );
}
export function History({
  runs,
  selected,
  select,
  reload,
  error,
  ...actions
}: Actions & { runs: Build[]; selected: string; select: (id: string) => void; reload: () => void; error: string }) {
  const [term, filter] = useState('');
  const visible = runs.filter((r) =>
    [r.title, r.job, r.branch, r.state, r.number, ...r.components]
      .join(' ')
      .toLowerCase()
      .includes(term.toLowerCase().trim()),
  );
  const active = runs.find((r) => r.id === selected) ?? visible[0];
  if (!runs.length)
    return (
      <div className="scrollbar-sleek mx-auto min-h-0 max-w-lg overflow-y-auto p-4 sm:pt-14">
        <Placeholder
          icon={HistoryIcon}
          title={error ? '未能加载记录' : '暂无执行记录'}
          description={error || '从本插件提交的构建会显示在这里，最多保留最近 50 条。'}
        >
          <Button variant="outline" size="sm" onClick={reload}>
            <RefreshCw data-icon="inline-start" />
            刷新记录
          </Button>
        </Placeholder>
      </div>
    );
  return (
    <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-1 md:grid-cols-[minmax(16rem,30%)_minmax(0,1fr)]">
      <aside
        className={cn(
          'scrollbar-sleek min-h-0 min-w-0 space-y-3 overflow-auto overscroll-contain px-5 py-3 md:border-r md:py-5',
          selected && active && 'hidden md:block',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="px-1 font-medium">执行记录 · {runs.length}</h2>
          <Button variant="ghost-muted" size="icon-toolbar" title="刷新记录" aria-label="刷新记录" onClick={reload}>
            <RefreshCw data-icon="inline-start" />
          </Button>
        </div>
        <Lookup
          value={term}
          setValue={(v) => {
            filter(v);
            select('');
          }}
          placeholder="搜索流水线、分支、状态或编号"
        />
        <div className="grid min-w-0 gap-1">
          {visible.map((run) => (
            <Button
              aria-pressed={active === run}
              key={run.id}
              variant="ghost"
              onClick={() => select(run.id)}
              className={cn(
                'grid h-auto min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1.5 px-2.5 py-3 text-left',
                active === run && 'bg-accent',
              )}
            >
              <span className="truncate text-[13px]">{run.automationRun && '自动化 · '}{run.title}</span>
              <StateBadge state={run.state} />
              <span className="text-muted-foreground col-span-2 flex min-w-0 items-center gap-2 text-xs font-normal">
                <span className="truncate">
                  {run.number ? '#' + run.number + ' · ' : ''}
                  {run.branch || run.target.key}
                </span>
                <span className="ml-auto tabular-nums">{time(run.started)}</span>
                <ChevronRight className="size-3.5" />
              </span>
            </Button>
          ))}
          {!visible.length && <Placeholder icon={ListFilter} title="没有匹配结果" />}
        </div>
      </aside>
      <div
        className={cn(
          'scrollbar-sleek min-h-0 min-w-0 overflow-auto overscroll-contain',
          !selected && 'hidden md:block',
        )}
      >
        {error && (
          <div className="px-3 pt-3">
            <Problem text={error} retry={reload} />
          </div>
        )}
        {active && <Result key={active.id} run={active} back={() => select('')} {...actions} />}
      </div>
    </div>
  );
}
