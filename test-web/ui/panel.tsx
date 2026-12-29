import { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, ChevronDown, ChevronRight, Expand, FlaskConical, LoaderCircle, RefreshCw, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Client, desktop } from './client.ts';
import { Blank, IconButton, Problem, Status, type Props } from './kit.tsx';
import { active, browsers, dateText, duration, errorText, type Run, type Summary } from './model.ts';
import { Workspace } from './workspace.ts';
import webIcon from '../src/test-web.svg?inline';
import './theme.css';
import './workspace.css';

function Row({ d, s, run }: Props & { run: Summary }) {
  const [open, toggle] = useState(false),
    [detail, set] = useState<Run>(),
    [issue, setIssue] = useState('');
  useEffect(() => {
    if (!open || !s.visible) return;
    let live = true;
    setIssue('');
    void d.client
      .call('runs.get', { runId: run.runId, size: 10, cursor: 0 })
      .then((x) => {
        if (live) set(x);
      })
      .catch((e) => {
        if (live) setIssue(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [open, d, run.runId, run.status, run.last, s.visible]);
  const isActive = active(run.status),
    count = run.counts ?? {};
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <article className="grid min-w-0 grid-cols-1 gap-1 py-3">
      <Button
        size="toolbar"
        variant="ghost"
        className="h-auto min-h-7 min-w-0 shrink justify-start px-1 py-1 text-left text-[13px]"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <Chevron data-icon="inline-start" className="text-muted-foreground size-3.5" />
        <span className="mr-auto min-w-0 truncate">{run.name || '网页测试'}</span>
        <Status value={run.status} />
      </Button>
      <div className="hint flex min-w-0 flex-wrap items-center gap-x-2 pl-5">
        <span>{browsers[run.browser]}</span>
        <span>{dateText(run.started)}</span>
      </div>
      <div className="hint flex flex-wrap items-center gap-2 pl-5 tabular-nums">
        <span>
          通过 {count.passed ?? 0} / {run.total}
        </span>
        <span>失败 {count.failed ?? 0}</span>
        {isActive && (
          <Button
            size="xs"
            variant="outline"
            className="ml-auto"
            onClick={() => d.stop(run.runId)}
            disabled={s.busy || run.status === 'stopping' || !d.client.has('runs.stop')}
          >
            <Square data-icon="inline-start" />
            停止
          </Button>
        )}
      </div>
      {isActive && run.last && (
        <p className="hint flex items-center gap-1 pl-5">
          <LoaderCircle className="size-3 motion-safe:animate-spin" />
          {run.last}
        </p>
      )}
      {open && (
        <div className="bg-muted/40 mt-1 ml-4 grid gap-2 rounded-md p-2">
          <Problem message={issue} />
          {!issue && !detail ? (
            <Spinner />
          ) : (
            detail?.rows.map((row) => (
              <div className="flex min-w-0 items-start gap-1 text-xs" key={row.rowId}>
                <span className="min-w-0 flex-1 wrap-anywhere">{row.name}</span>
                <Status value={row.status} />
              </div>
            ))
          )}
          {detail && (
            <p className="hint">
              {duration(detail.duration)}
              {detail.total > detail.rows.length ? ' · 仅显示前 10 行' : ''}
            </p>
          )}
        </div>
      )}
    </article>
  );
}
export function SidePanel() {
  const [d] = useState(() => new Workspace(new Client(desktop()), true));
  const s = useSyncExternalStore(d.subscribe, d.snapshot);
  useEffect(d.start, [d]);
  const a = s.reports,
    activeRuns = a.items.filter((r) => active(r.status));
  const pending = activeRuns.reduce((n, r) => n + (r.counts.pending ?? 0) + (r.counts.queued ?? 0), 0);
  const failed = a.items.reduce((n, r) => n + (r.counts.failed ?? 0), 0);
  const open = () => void d.act(() => d.client.openPage());
  return (
    <main className="scrollbar-sleek mx-auto flex h-dvh max-w-xl flex-col gap-4 pointer-fine:gap-3 overflow-y-auto p-4">
      <header className="flex flex-wrap items-center gap-1">
        <img src={webIcon} className="mr-1 size-5" alt="" />
        <h1 className="mr-auto text-sm font-semibold">网页测试</h1>
        <IconButton label="刷新队列" icon={RefreshCw} onClick={() => void d.refresh()} />
        {d.client.canOpen && <IconButton label="打开网页测试整页" icon={Expand} onClick={open} />}
      </header>
      {s.loading ? (
        <Spinner />
      ) : (
        <>
          <Problem
            message={s.error || s.syncIssue}
            action={
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  d.patch({ error: '' });
                  void d.refresh();
                }}
              >
                重试
              </Button>
            }
          />
          {d.client.has('reports.list') ? (
            <>
              <dl className="bg-muted/30 grid grid-cols-3 divide-x rounded-lg border py-3 text-center">
                {[
                  ['占用', a.used + ' / ' + (a.limit || s.assets.limit)],
                  ['排队', pending],
                  ['失败', failed],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="hint">{label}</dt>
                    <dd className="mt-1 text-[17px] font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <section className="min-w-0">
                <h2 className="section-title">{activeRuns.length ? '执行中' : '最近批次'}</h2>
                <div className="divide-y">
                  {activeRuns.map((run) => (
                    <Row d={d} s={s} run={run} key={run.runId} />
                  ))}
                </div>
                {activeRuns.length > 0 && <h2 className="section-title mt-3">最近批次</h2>}
                <div className="divide-y">
                  {a.items
                    .filter((x) => !active(x.status))
                    .slice(0, 8)
                    .map((run) => (
                      <Row d={d} s={s} run={run} key={run.runId} />
                    ))}
                </div>
                {!a.items.length ? (
                  <Blank icon={FlaskConical} title="队列空闲">
                    从整页选择用例，运行后可在这里查看进度。
                  </Blank>
                ) : (
                  <p className="hint">占用为共享名额。失败数统计当前项目最近 {a.items.length} 个批次。</p>
                )}
              </section>
            </>
          ) : (
            <Blank icon={FlaskConical} title={s.assets.cases.length ? `${s.assets.cases.length} 个本地用例` : '暂未连接测试服务'}>
              {d.client.unavailable}
            </Blank>
          )}
          {d.client.canOpen && (
            <Button size="sm" variant="outline" className="mt-auto w-full" onClick={open}>
              打开用例库
              <ArrowUpRight data-icon="inline-end" />
            </Button>
          )}
          <span className="hint" role="status">
            {s.notice}
          </span>
        </>
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<SidePanel />);
