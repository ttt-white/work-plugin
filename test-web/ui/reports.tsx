import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  ChevronRight,
  Clock3,
  Copy,
  Download,
  History,
  MonitorPlay,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { Evidence } from './evidence.tsx';
import { RunRows, Stop, SummaryLine } from './inspector.tsx';
import { Blank, IconButton, Pager, Popup, Problem, Status, TextExport, choices, type Props } from './kit.tsx';
import {
  active,
  browsers,
  dateText,
  duration,
  errorText,
  json,
  type Quality,
  type Reports,
  type Stat,
  type Summary,
} from './model.ts';
import { getRow, pageSize } from './workspace.ts';

export function Batch({ run, select, selected = false }: { run: Summary; select: () => void; selected?: boolean }) {
  return (
    <Button
      variant="plain"
      className={cn(
        'hover:bg-accent grid w-full min-w-0 gap-1.5 rounded-lg p-3 text-left focus-visible:ring-inset',
        selected && 'bg-accent',
      )}
      aria-current={selected ? 'page' : undefined}
      onClick={select}
    >
      <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium">
        <span className="mr-auto truncate">{run.name || '网页用例'}</span>
        <Status value={run.status} />
      </span>
      <span className="hint flex min-w-0 flex-wrap items-center gap-x-2">
        <span>{dateText(run.started)}</span>
        <span>{run.parentId ? '复测' : browsers[run.browser]}</span>
      </span>
      <SummaryLine run={run} />
      {active(run.status) && run.last && <span className="hint truncate">{run.last}</span>}
    </Button>
  );
}
export function HistoryPage({ d, s }: Props) {
  const [offset, setOffset] = useState(0),
    [page, setPage] = useState<Reports>(),
    [issue, setIssue] = useState('');
  const [sub, setSub] = useState<'list' | 'rows' | 'evidence'>(s.run ? 'rows' : 'list');
  const [show, setShow] = useState(false);
  const [tick, refresh] = useState(0);
  useEffect(() => {
    if (!offset || !s.visible || !d.client.has('reports.list')) return;
    let live = true;
    setPage(undefined);
    setIssue('');
    void d.client
      .call('reports.list', { cursor: offset, size: pageSize })
      .then((x) => {
        if (live) setPage(x);
      })
      .catch((e) => {
        if (live) setIssue(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [d, offset, s.visible, tick]);
  const reports = offset ? page : s.reports,
    r = s.run,
    row = getRow(s);
  function load(run: Summary) {
    void d.act(async () => {
      if (await d.loadRun(run.runId)) setSub('rows');
    });
  }
  const renderEvidence = !!r && !!row;
  const backup = {
    batch: r?.runId,
    status: r?.status,
    started: r?.started,
    browser: r?.browser,
    counts: r?.counts,
    tokens: r?.tokens,
    rows: r?.rows?.map((x) => ({
      rowId: x.rowId,
      name: x.name,
      status: x.status,
      profile: x.profile,
      duration: x.duration,
      category: x.category,
      tokens: x.tokens,
    })),
  };
  return (
    <div className="history-grid min-h-0" data-sub={sub}>
      <aside className="history-list surface-col bg-muted/25 border-r">
        <div className="flex items-center justify-between p-3">
          <h2 className="section-title">历史批次 · {s.reports.total}</h2>
          <IconButton
            label="刷新历史"
            icon={RefreshCw}
            onClick={() => {
              refresh(tick + 1);
              void d.refresh();
            }}
          />
        </div>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          <Problem message={issue} />
          {reports?.items.map((run) => (
            <Batch key={run.runId} run={run} selected={run.runId === r?.runId} select={() => load(run)} />
          ))}
          {!reports && !issue && <Spinner />}
          {reports && !reports.items.length && (
            <Blank title="暂无历史批次" icon={History}>
              {d.client.canRun ? '运行后可在这里查看结果。' : d.client.unavailable}
            </Blank>
          )}
        </div>
        <Pager total={reports?.total ?? s.reports.total} offset={offset} limit={pageSize} go={setOffset} />
      </aside>
      <section className="history-rows surface-col scroll-zero">
        <div className="scrollbar-sleek min-h-0 overflow-y-auto p-4 sm:p-5">
          <Button size="toolbar" variant="ghost-muted" className="history-back mb-2" onClick={() => setSub('list')}>
            <ArrowLeft data-icon="inline-start" />
            全部批次
          </Button>
          {r ? (
            <div className="grid min-w-0 grid-cols-1 gap-3">
              <header className="flex min-w-0 items-start gap-2">
                <h1 className="mr-auto min-w-0 text-lg font-semibold wrap-anywhere">{r.name || '网页用例'}</h1>
                <IconButton label="导出本页报告" icon={Download} onClick={() => setShow(true)} />
              </header>
              <div className="flex flex-wrap items-center gap-2">
                <Status value={r.status} />
                <span className="hint">
                  {dateText(r.started)} · {browsers[r.browser]} · {duration(r.duration)}
                </span>
              </div>
              <SummaryLine run={r} />
              {!!r.model && (
                <p className="hint">
                  模型 {r.model} · {r.tokens ? r.tokens.toLocaleString() + ' Token' : '用量未知'}
                </p>
              )}
              <div className="flex flex-wrap gap-1.5">
                {active(r.status) ? (
                  <Stop d={d} s={s} run={r} />
                ) : (
                  !!r.counts.failed && (
                    <Button size="toolbar" variant="outline" onClick={() => d.preview({ retryID: r.runId })}>
                      <RotateCcw data-icon="inline-start" />
                      重跑全部失败项
                    </Button>
                  )
                )}
                {r.parentId && (
                  <Button variant="outline" size="toolbar" onClick={() => d.viewRun(r.parentId!)}>
                    <History data-icon="inline-start" />
                    原批次
                  </Button>
                )}
                {renderEvidence && (
                  <Button className="history-forward" variant="outline" size="toolbar" onClick={() => setSub('evidence')}>
                    查看执行证据
                    <ArrowRight data-icon="inline-end" />
                  </Button>
                )}
              </div>
              <div className="border-t pt-2">
                <RunRows s={s} d={d} open={() => setSub('evidence')} />
              </div>
            </div>
          ) : (
            <Blank icon={Clock3} title="选择一个批次" />
          )}
        </div>
      </section>
      <aside className="history-evidence scrollbar-sleek min-h-0 min-w-0 overflow-y-auto border-l p-4 sm:p-5">
        <Button className="history-forward mb-2" size="toolbar" variant="ghost-muted" onClick={() => setSub('rows')}>
          <ArrowLeft data-icon="inline-start" />
          执行行
        </Button>
        {renderEvidence ? (
          <Evidence key={JSON.stringify([r.runId, row.rowId])} d={d} s={s} run={r} row={row} />
        ) : (
          <Blank title="执行证据" icon={MonitorPlay}>
            选择执行行以查看回放。
          </Blank>
        )}
      </aside>
      {show && (
        <Popup
          s={s}
          d={d}
          onClose={() => setShow(false)}
          title="导出本页报告"
          description="仅包含当前页的执行行，不含截图、脚本和账号。"
          wide
        >
          <TextExport text={json(backup)} label="报告" />
        </Popup>
      )}
    </div>
  );
}
function metrics(stat: Stat) {
  const total = stat.passed + stat.failed;
  return [
    ['通过率', total ? ((stat.passed * 100) / total).toFixed(1) + '%' : '—'],
    ['首次失败', stat.firstFailed],
    ['重跑通过', stat.recovered + ' / ' + stat.retries],
    ['中位耗时', stat.samples ? duration(stat.p50) : '—'],
    ['P95 耗时', stat.samples ? duration(stat.p95) : '—'],
  ];
}
function Trend({ rows }: { rows: Stat[] }) {
  const max = Math.max(1, ...rows.map((r) => r.passed + r.failed));
  return (
    <section className="grid min-w-0 gap-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="section-title mr-auto">执行趋势</h3>
        <span className="hint flex items-center gap-1.5">
          <span className="bg-status-success size-2 rounded-sm" />
          通过
        </span>
        <span className="hint flex items-center gap-1.5">
          <span className="bg-destructive size-2 rounded-sm" />
          失败
        </span>
      </div>
      <div className="scrollbar-sleek flex h-32 items-end gap-2 overflow-x-auto" aria-label="每日执行趋势">
        {rows.map((item) => (
          <div
            className="flex h-full min-w-10 flex-1 flex-col items-center justify-end gap-1"
            key={item.name}
            title={item.name + ' 通过 ' + item.passed + ' 失败 ' + item.failed}
          >
            <span className="text-[11px] tabular-nums">
              {item.passed} / {item.failed}
            </span>
            <div
              className="flex w-2/3 max-w-12 flex-col-reverse overflow-hidden rounded-t-sm"
              style={{ height: ((item.passed + item.failed) / max) * 68 + '%' }}
            >
              <span className="bg-status-success/75" style={{ flex: item.passed }} />
              <span className="bg-destructive/85" style={{ flex: item.failed }} />
            </div>
            <span className="hint">{item.name.slice(5)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
export function QualityPage({ s, d }: Props) {
  const [filter, set] = useState({ days: 30, environmentID: '', projectID: '', failure: '', offset: 0 });
  const [page, show] = useState<Quality>(),
    [issue, problem] = useState(''),
    [loading, wait] = useState(false),
    [exporting, output] = useState(false);
  const [tick, refresh] = useState(0);
  const can = d.client.has('reports.quality');
  const update = (fields: Partial<typeof filter>) => set({ ...filter, offset: 0, ...fields });
  useEffect(() => {
    if (!s.visible || !can) return;
    let alive = true;
    wait(true);
    problem('');
    void d.client
      .call('reports.quality', { quality: { kind: 'web', ...filter } })
      .then((x) => {
        if (alive) show(x);
      })
      .catch((e) => {
        if (alive) problem(errorText(e));
      })
      .finally(() => {
        if (alive) wait(false);
      });
    return () => {
      alive = false;
    };
  }, [can, s.visible, d, filter, tick]);
  const recent = s.reports.items.filter((x) => x.tokens > 0);
  return (
    <article className="scrollbar-sleek h-full min-w-0 overflow-y-auto">
      <div className="mx-auto grid max-w-5xl min-w-0 grid-cols-1 gap-5 p-4 sm:p-7">
        <header className="flex flex-wrap items-center gap-2">
          <h1 className="mr-auto text-xl font-semibold">质量统计</h1>
          {loading && <Spinner />}
          {can && page && (
            <Button size="toolbar" variant="outline" onClick={() => output(true)}>
              <Copy data-icon="inline-start" />
              导出统计
            </Button>
          )}
          <IconButton icon={RefreshCw} label="刷新统计" onClick={() => refresh(tick + 1)} />
        </header>
        <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4">
          <SelectField
            label="统计区间"
            value={String(filter.days)}
            change={(v) => update({ days: Number(v) })}
            options={[
              { value: '7', label: '最近 7 天' },
              { value: '30', label: '最近 30 天' },
              { value: '90', label: '最近 90 天' },
              { value: '0', label: '全部时间' },
            ]}
            size="sm"
          />
          <SelectField
            label="统计分组"
            options={choices(s.assets.projects, '所有分组')}
            size="sm"
            value={filter.projectID}
            change={(projectID) => update({ projectID })}
          />
          <SelectField
            label="统计环境"
            options={choices(s.assets.environments, '所有环境')}
            size="sm"
            value={filter.environmentID}
            change={(environmentID) => update({ environmentID })}
          />
          <SelectField
            label="失败分类"
            options={[
              { value: '', label: '全部分类' },
              ...[...new Set([filter.failure, ...(page?.failures ?? []).map((x) => x.name)])]
                .filter(Boolean)
                .map((value) => ({ value, label: value })),
            ]}
            size="sm"
            value={filter.failure}
            change={(failure) => update({ failure })}
          />
        </div>
        <Problem message={issue} />
        {!can ? (
          <Blank icon={BarChart3} title="尚无质量报告">
            {d.client.unavailable}
          </Blank>
        ) : (
          page && (
            <>
              <dl className="bg-muted/30 grid grid-cols-2 gap-4 pointer-fine:gap-3 rounded-xl border p-4 sm:grid-cols-5">
                {metrics(page.summary).map(([label, value]) => (
                  <div key={label}>
                    <dt className="hint">{label}</dt>
                    <dd className="mt-1 text-xl font-semibold tracking-tight tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {page.trend?.length > 0 && <Trend rows={page.trend} />}
              <div className="grid min-w-0 gap-3">
                <h3 className="section-title">稳定性 · {page.total} 项</h3>
                {page.rows?.map((item, i) => (
                  <Button
                    key={i}
                    variant="plain"
                    className="hover:bg-accent flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2.5 text-left"
                    disabled={!item.runID}
                    onClick={() => d.viewRun(item.runID!)}
                  >
                    <span className="min-w-32 flex-1 text-[13px] font-medium wrap-anywhere">{item.name}</span>
                    <span className="hint">
                      通过 {item.passed} · 失败 {item.failed}
                    </span>
                    <span className={cn('hint', item.streak > 0 && 'text-destructive')}>连续失败 {item.streak}</span>
                    <span className="hint">P95 {item.samples ? duration(item.p95) : '—'}</span>
                    <ChevronRight data-icon="inline-end" className="text-muted-foreground size-3.5" />
                  </Button>
                ))}
                {!page.total && (
                  <Blank icon={BarChart3} title="暂无可统计的执行结果">
                    完成测试后，可查看失败分布和耗时趋势。
                  </Blank>
                )}
                <Pager total={page.total} offset={page.offset} limit={page.limit} go={(offset) => update({ offset })} />
              </div>
              <section className="grid gap-2 border-t pt-4">
                <h3 className="section-title">最近批次的模型用量</h3>
                <p className="hint">独立列出最近 {s.reports.items.length} 个批次中实际记录的 Token 用量。</p>
                {recent.map((r) => (
                  <div className="flex min-w-0 gap-2 text-[13px]" key={r.runId}>
                    <span className="min-w-0 flex-1 truncate">
                      {r.name} · {r.model}
                    </span>
                    <span>{r.tokens.toLocaleString()} Token</span>
                  </div>
                ))}
                {!recent.length && <p className="hint">没有已上报的模型用量。</p>}
              </section>
              {exporting && (
                <Popup d={d} onClose={() => output(false)} s={s} title="导出当前统计页" wide>
                  <TextExport text={json({ filter, page })} label="统计内容" />
                </Popup>
              )}
            </>
          )
        )}
      </div>
    </article>
  );
}
