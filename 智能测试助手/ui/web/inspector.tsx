import { screenshotText } from '../shared/evidence-policy.tsx';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Cog,
  Database,
  ExternalLink,
  Globe,
  History,
  Monitor,
  MonitorPlay,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Square,
  UserRound,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/class-names';
import { Engine } from './editor.tsx';
import { Evidence } from './evidence.tsx';
import { Blank, IconButton, Pager, Pick, Status, Tabs, choices, workers, type Props } from './kit.tsx';
import { active, browsers, dateText, duration, errorText, modes, profileLabel, videos, type Summary } from './model.ts';
import { mappedURL, parseData } from './planning.ts';
import { current, dirty, getRow, pageSize } from './workspace.ts';

export function Stop({ d, s, run }: Props & { run: Summary }) {
  return (
    <Button
      disabled={s.busy || run.status === 'stopping' || !d.client.has('runs.stop')}
      size="xs"
      variant="outline"
      aria-label={'停止批次 ' + run.name}
      onClick={() => d.stop(run.runId)}
    >
      <Square data-icon="inline-start" />
      停止
    </Button>
  );
}
export function SummaryLine({ run }: { run: Summary }) {
  const counts = run.counts ?? {};
  return (
    <div className="hint flex flex-wrap items-center gap-x-2 tabular-nums">
      <span>共 {run.total} 项</span>
      {!!counts.running && <span>运行 {counts.running}</span>}
      {!!counts.pending && <span>排队 {counts.pending}</span>}
      <span className={counts.passed ? 'text-status-success' : ''}>通过 {counts.passed ?? 0}</span>
      <span className={counts.failed ? 'text-destructive' : ''}>失败 {counts.failed ?? 0}</span>
    </div>
  );
}
function Setup({ d, s }: Props) {
  const c = current(s),
    a = s.assets,
    env = a.environments.find((x) => x.id === s.environmentID);
  const model = a.providers
    .flatMap((p) => (p.models ?? []).map((m) => ({ id: p.id + ':' + m.id, name: m.id })))
    .find((m) => m.id === a.selected);
  let target = '',
    warning = '',
    rows = 0;
  try {
    if (c.url) target = mappedURL(c, env);
    rows = parseData(c.data).length;
  } catch (e) {
    warning = errorText(e);
  }
  const canOpen = d.client.canRun;
  return (
    <div className="scrollbar-sleek min-h-0 overflow-y-auto px-4 pb-5">
      <section className="grid gap-3.5 pt-1 pb-4">
        <div className="grid gap-2">
          <h3 className="caption">执行器</h3>
          <Engine d={d} s={s} />
        </div>
        {s.browser !== 'ego' ? (
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[13px]">
              <Monitor className="text-muted-foreground size-3.5" />
              显示浏览器窗口
            </span>
            <Switch
              aria-label="显示浏览器窗口"
              checked={s.browser === 'headed'}
              onCheckedChange={(v) => d.patch({ browser: v ? 'headed' : 'headless' })}
            />
          </div>
        ) : (
          <p className="hint">使用可视化任务空间和实际窗口尺寸。同站点可能共享登录状态。</p>
        )}
        <div className="flex min-w-0 items-end gap-1.5">
          <Pick
            label="运行环境"
            options={choices(a.environments, '原始站点')}
            value={s.environmentID}
            change={(environmentID) => d.patch({ environmentID, error: '' })}
          />
          <IconButton icon={Plus} label="新建环境" size="icon-sm" variant="outline" onClick={() => d.resource('environment')} />
        </div>
        {warning ? (
          <p className="text-destructive text-xs leading-5">{warning}</p>
        ) : env && target ? (
          <p className="hint wrap-anywhere">
            {target === c.url ? '原址' : '映射至'} {target}
          </p>
        ) : null}
        <div className="flex items-center justify-between gap-2 text-[13px]">
          <span>并行数</span>
          <SelectField
            label="并行数"
            size="xs"
            className="w-auto"
            options={workers(a.limit)}
            value={String(s.workers)}
            change={(v) => d.patch({ workers: Number(v) })}
          />
        </div>
        <div className="hint flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            <Database className="size-3.5" />
            数据行
          </span>
          <span>{c.data ? rows + ' 行' : '无独立数据'}</span>
        </div>
        <Button size="toolbar" variant="outline" className="w-full" onClick={() => d.resource('suite')}>
          <LayersIcon />
          配置套件与视口
        </Button>
      </section>
      <section className="grid gap-2.5 border-t py-4">
        <div className="flex items-center justify-between">
          <h3 className="section-title">运行选项</h3>
          <IconButton icon={Settings2} label="运行设置" onClick={() => d.show({ kind: 'settings', revision: a.revision })} />
        </div>
        <Button
          variant="ghost"
          size="toolbar"
          className="h-7 min-w-0 justify-between px-1.5 font-normal"
          onClick={() => d.show({ kind: 'account' })}
        >
          <span className="flex items-center gap-1.5 text-[13px]">
            <UserRound className="text-muted-foreground size-3.5" />
            网站账号
          </span>
          <span className="text-muted-foreground inline-flex items-center gap-1">
            {c.hasLogin ? '已绑定' : '未绑定'}
            <ArrowRight className="size-3" />
          </span>
        </Button>
        <div className="hint flex min-w-0 items-center justify-between gap-2">
          <span>截图</span><span>{screenshotText(a.screenshotPolicy)}</span>
        </div>
        <div className="hint flex min-w-0 items-center justify-between gap-2">
          <span>录屏</span>
          <span>{videos[a.video]}</span>
        </div>
        <div className="hint flex min-w-0 items-center justify-between gap-2">
          <span className="shrink-0">测试模型</span>
          <span className="truncate" title={model?.name}>
            {c.mode === 'script' ? '脚本无需模型' : (model?.name ?? (c.mode === 'yaml' ? '按操作检查' : '尚未配置'))}
          </span>
        </div>
        <Button size="toolbar" variant="ghost-muted" className="justify-start px-1.5" onClick={() => d.show({ kind: 'runtime' })}>
          <Cog data-icon="inline-start" className="size-3.5" />
          检查运行组件
          <ArrowRight data-icon="inline-end" className="ml-auto size-3" />
        </Button>
      </section>
      {s.run && (
        <section className="grid min-w-0 gap-1.5 border-t pt-4">
          <div className="flex items-center justify-between">
            <h3 className="section-title">当前批次</h3>
            <Status value={s.run.status} />
          </div>
          <Button
            variant="ghost"
            size="toolbar"
            className="min-w-0 justify-start px-1.5 text-[13px] font-normal"
            onClick={() => d.patch({ inspect: 'evidence' })}
          >
            <span className="truncate">{s.run.name}</span>
            <ExternalLink data-icon="inline-end" className="ml-auto size-3.5" />
          </Button>
          <SummaryLine run={s.run} />
          <p className="hint">{dateText(s.run.started)}</p>
        </section>
      )}
      {!canOpen && <p className="hint border-t pt-4">{d.client.unavailable}</p>}
    </div>
  );
}
function LayersIcon() {
  return <SlidersHorizontal data-icon="inline-start" className="size-3.5" />;
}
export function Inspector(props: Props) {
  const { d, s } = props;
  const row = getRow(s);
  return (
    <aside aria-label="检查区" className="inspector surface-col border-l">
      <div className="shrink-0 px-3 py-3">
        <Tabs
          label="检查区内容"
          value={s.inspect}
          options={[
            { id: 'setup', label: '运行配置', icon: SlidersHorizontal },
            { id: 'evidence', label: '执行证据', icon: MonitorPlay },
          ]}
          change={(inspect) => d.patch({ inspect })}
        />
      </div>
      {s.inspect === 'setup' ? (
        <Setup {...props} />
      ) : row && s.run ? (
        <div className="scrollbar-sleek min-h-0 overflow-y-auto px-3 pb-4">
          <Evidence key={JSON.stringify([s.run.runId, row.rowId])} {...props} run={s.run} row={row} />
        </div>
      ) : (
        <Blank icon={MonitorPlay} title="暂无执行证据">
          运行后，从队列中选择一行查看步骤和截图。
        </Blank>
      )}
    </aside>
  );
}
export function RunRows({ d, s, open }: Props & { open?: () => void }) {
  const r = s.run;
  if (!r) return null;
  return (
    <div className="grid min-w-0 gap-0.5">
      {r.error && <p className="text-destructive p-2 text-xs wrap-anywhere">{r.error}</p>}
      {r.rows.map((row) => (
        <Button
          key={row.rowId}
          variant="plain"
          className={cn(
            'hover:bg-accent grid w-full min-w-0 grid-cols-[1.4rem_minmax(0,1fr)_auto] items-center gap-x-2 rounded-md p-2 text-left text-[13px] focus-visible:ring-inset',
            s.rowId === row.rowId && 'bg-accent',
          )}
          aria-current={s.rowId === row.rowId ? 'true' : undefined}
          title={row.name}
          onClick={() => {
            if (d.selectRow(row)) open?.();
          }}
        >
          <span className="text-muted-foreground row-span-2 text-center text-xs tabular-nums">{row.index + 1}</span>
          <span className="truncate">{row.name}</span>
          <Status value={row.status} />
          <span className="hint truncate">
            {row.category || modes[row.mode]}
            {row.profile ? ' · ' + profileLabel(row.profile) : ''}
          </span>
          <span className="hint text-right tabular-nums">{row.duration ? duration(row.duration) : '—'}</span>
        </Button>
      ))}
      <Pager offset={s.cursor} total={r.total} limit={pageSize} go={(i) => void d.act(() => d.loadRun(r.runId, i))} />
    </div>
  );
}
export function Queue({ d, s }: Props) {
  const r = s.run;
  const selected = current(s);
  const pending = s.reports.items.filter((x) => active(x.status));
  return (
    <section aria-label="执行队列" className={cn('queue surface-col border-t', s.queueOpen && 'queue-open')}>
      <header className="queue-bar flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
        <Button
          variant="ghost"
          size="toolbar"
          aria-expanded={s.queueOpen}
          className="queue-toggle px-1 text-[13px]"
          onClick={() => d.patch({ queueOpen: !s.queueOpen })}
        >
          {s.queueOpen ? <ChevronDown data-icon="inline-start" /> : <ChevronUp data-icon="inline-start" />}执行队列
        </Button>
        <span className="hint flex items-center gap-1 tabular-nums">
          <Clock3 className="size-3.5" />
          {s.reports.limit ? `占用 ${s.reports.used} / ${s.reports.limit}` : '未运行'}
        </span>
        {r && <SummaryLine run={r} />}
        {!r && (
          <span className="hint flex min-w-0 flex-1 items-center gap-1.5 truncate">
            <Globe className="size-3.5" />
            {browsers[s.browser]}
            {dirty(s, s.focus) ? ' · 编辑未保存' : selected.name ? ' · ' + selected.name : ''}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {r && active(r.status) && <Stop d={d} s={s} run={r} />}
          {r && !active(r.status) && !!r.counts.failed && (
            <Button size="xs" variant="outline" onClick={() => d.preview({ retryID: r.runId })}>
              <RefreshCw data-icon="inline-start" />
              重跑失败项
            </Button>
          )}
          <IconButton label="查看全部历史" icon={History} onClick={() => d.changeView('history')} />
        </div>
      </header>
      <div className="queue-body scrollbar-sleek min-h-0 overflow-y-auto px-3 pb-3">
        {pending
          .filter((x) => x.runId !== r?.runId)
          .map((x) => (
            <div key={x.runId} className="flex min-w-0 items-center gap-2 border-b py-1.5">
              <Button
                size="toolbar"
                variant="ghost"
                className="min-w-0 shrink justify-start"
                onClick={() => void d.act(() => d.loadRun(x.runId))}
              >
                <Pause data-icon="inline-start" />
                <span className="truncate">{x.name}</span>
              </Button>
              <span className="hint min-w-0 flex-1 truncate">{x.last}</span>
              <Stop d={d} s={s} run={x} />
            </div>
          ))}
        {r ? (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-2 px-1 py-1">
              <span className="min-w-0 truncate text-xs font-medium">{r.name}</span>
              <Status value={r.status} />
              <span className="hint min-w-0 truncate">{r.last || dateText(r.started)}</span>
            </div>
            <RunRows d={d} s={s} />
          </>
        ) : (
          <Blank
            icon={CheckCircle2}
            title="暂无执行批次"
            action={
              selected.id ? (
                <Button variant="outline" size="toolbar" onClick={() => d.previewCases()}>
                  <Play data-icon="inline-start" />
                  预览当前用例
                </Button>
              ) : undefined
            }
          >
            保存用例后，在运行预览中核对站点和执行条件。
          </Blank>
        )}
      </div>
    </section>
  );
}
