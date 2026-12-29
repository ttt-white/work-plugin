import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Eraser,
  ChartNoAxesColumn,
  Check,
  CircleAlert,
  CircleDashed,
  Clock3,
  Download,
  FileClock,
  History,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/class-names'
import { active, byteLength, bytes, duration, flowVariables, when } from '../domain/model.ts'
import type { Run, RunRow } from '../domain/types.ts'
import { analysisSummary, exportReport, timeline, type TimelineItem } from '../domain/report.ts'
import { readRun } from '../domain/client.ts'
import { useQuery, useReports, useSession, useTask } from '../session.tsx'
import { Blank, CodeField, IconButton, Modal, Notice, Pager, Section, Status, Tabs, Toggle, Verb } from '../parts/common.tsx'
import { canRun, Progress, RunLine, StopRun, type Launch } from '../parts/runs.tsx'
import { CopyDialog } from '../parts/transfer.tsx'

function Chat({ row, close }: { row: RunRow; close: () => void }) {
  const { client } = useSession(),
    task = useTask()
  const [text, setText] = useState(() => analysisSummary(row, row.mode === 'api'))
  const available = client.api?.host.has('work.openTask')
  function review() {
    void task.act(async () => {
      if (!client.visible || !client.api?.host.has('work.openTask')) throw Error('请在插件功能中启用聊天任务')
      if (!text.trim() || byteLength(text) > 64 * 1024) throw Error('请填写不超过 64 KiB 的摘要')
      await client.api.host.call('work.openTask', { command: 'review', input: text.trim(), destination: 'workbench' })
      close()
    })
  }
  return (
    <Modal
      title="核对失败分析草稿"
      description="默认只含行序和失败分类。不会附上接口地址、业务值、请求、响应或截图。请核对补充的文字，发送前还可在 Work 修改。"
      busy={task.busy}
      onClose={close}
      footer={
        <>
          <Button size="sm" variant="outline" onClick={close} disabled={task.busy}>
            取消
          </Button>
          <Button size="sm" disabled={!available || task.busy || !text.trim()} onClick={review}>
            打开 Work 草稿
          </Button>
        </>
      }
    >
      <CodeField label="脱敏摘要" value={text} rows={5} change={setText} />
      <Notice error={task.error} />
      {!available && <Notice>请在插件功能中启用「起草接口请求或断言」。</Notice>}
    </Modal>
  )
}
function FrameView({ runId, item }: { runId: string; item: TimelineItem }) {
  const session = useSession(),
    { event, row, stats } = item
  const shot = useQuery(
    session,
    [runId, row.rowId, event.seq].join(':'),
    (c) => c.call('replay.image', { runId, rowId: row.rowId, seq: event.seq }),
    !!event.image && event.source === 'midscene' && session.client.has('replay.image'),
  )
  const src = shot.data && /^data:image\/(?:png|jpe?g|webp);base64,/i.test(shot.data) ? shot.data : undefined
  return (
    <section className="bg-muted/35 min-w-0 space-y-2 rounded-lg border p-3 text-xs leading-5">
      <div className="flex flex-wrap items-center gap-2">
        <Status value={event.status} />
        {row.flow && <Badge variant="outline">调用 {row.flow.position}</Badge>}
        {!!event.at && <span>{when(event.at)}</span>}
        {!!event.duration && <span>{duration(event.duration)}</span>}
      </div>
      <p className="font-medium wrap-anywhere">{event.title}</p>
      {event.detail && (
        <p
          className={cn(
            'wrap-anywhere whitespace-pre-wrap',
            event.status === 'failed' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {event.detail}
        </p>
      )}
      {row.status === 'skipped' && !event.detail && <p>前序调用未通过，本行未发送请求。</p>}
      {stats && (
        <div className="text-muted-foreground flex flex-wrap items-center gap-2 font-mono">
          {event.title !== stats.method + ' ' + stats.url && (
            <>
              <Verb method={stats.method} />
              <span className="wrap-anywhere">{stats.url}</span>
            </>
          )}
          {stats.status > 0 && (
            <>
              HTTP {stats.status} · {duration(stats.elapsed)} · {bytes(stats.bytes)}
            </>
          )}
        </div>
      )}
      {shot.loading && <Spinner />}
      {src && <img className="max-h-80 max-w-full rounded-lg object-contain" src={src} alt={'来源步骤 ' + event.seq} />}
      {event.image && !src && !shot.loading && <p className="text-muted-foreground">来源画面不可用，已保留文本证据。</p>}
    </section>
  )
}
function Timeline({ run, row }: { run: Run; row: RunRow }) {
  const session = useSession(),
    watch = [run.runId, row.rowId, row.status, run.status].join(':')
  const events = useQuery(
    session,
    watch,
    (c) => timeline(c, run, row),
    session.client.has('replay.list'),
    active(run.status) ? 1800 : 0,
  )
  const items = events.data ?? [],
    [pick, choose] = useState<number>()
  const first = items.findIndex((x) => x.row.rowId === row.rowId && x.event.status === 'failed')
  const index = Math.max(
    0,
    Math.min(items.length - 1, pick ?? (first >= 0 ? first : items.findIndex((x) => x.row.rowId === row.rowId))),
  )
  const item = items[index]
  if (events.error) return <Notice error={events.error} retry={events.reload} />
  if (events.loading && !items.length) return <Spinner />
  if (!item)
    return (
      <Blank icon={FileClock} title="暂无回放证据">
        {session.client.has('replay.list') ? '本行没有可读取的事件。' : '需要授权读取执行行证据。'}
      </Blank>
    )
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <strong className="text-[13px]">{row.flow ? '动线时间轴' : row.mode === 'api' ? 'HTTP 时间轴' : '来源时间轴'}</strong>
        <span className="text-muted-foreground text-xs tabular-nums">
          只读 · {index + 1} / {items.length}
        </span>
      </div>
      {items.length > 1 && (
        <div className="flex min-w-0 items-center gap-2">
          <IconButton icon={ArrowLeft} label="上一事件" disabled={index === 0} onClick={() => choose(index - 1)} />
          <Input
            type="range"
            aria-label="回放位置"
            min={1}
            max={items.length}
            value={index + 1}
            onChange={(e) => choose(Number(e.target.value) - 1)}
            className="accent-primary h-5 min-w-0 flex-1 cursor-pointer appearance-auto border-0 bg-transparent p-0 shadow-none dark:bg-transparent"
          />
          <IconButton
            icon={ArrowRight}
            label="下一事件"
            disabled={index === items.length - 1}
            onClick={() => choose(index + 1)}
          />
        </div>
      )}
      <FrameView runId={run.runId} item={item} />
      <div className="scrollbar-sleek max-h-72 min-w-0 space-y-0.5 overflow-y-auto" aria-label="步骤和断言">
        {items.map(({ row: r, event: e }, i) => {
          const Icon = e.status === 'passed' ? Check : e.status === 'failed' ? CircleAlert : CircleDashed
          return (
            <Button
              key={r.rowId + ':' + e.seq}
              aria-pressed={i === index}
              variant="ghost"
              className={cn(
                'h-auto w-full min-w-0 justify-start gap-2 px-2 py-2 text-left text-xs font-normal whitespace-normal',
                i === index && 'bg-accent',
              )}
              onClick={() => choose(i)}
            >
              <Icon
                aria-hidden
                className={cn(
                  'size-3.5',
                  e.status === 'failed'
                    ? 'text-destructive'
                    : e.status === 'passed'
                      ? 'text-status-success'
                      : 'text-muted-foreground',
                )}
              />
              <span className="text-muted-foreground tabular-nums">
                {r.flow ? r.flow.position + '.' : ''}
                {e.seq || '—'}
              </span>
              <span className="min-w-0 flex-1 wrap-anywhere">{e.title}</span>
              <Status value={e.status} />
            </Button>
          )
        })}
      </div>
    </div>
  )
}
function Recordings({ close }: { close: () => void }) {
  const session = useSession(),
    task = useTask()
  const [complete, setComplete] = useState(false)
  const preview = useQuery(session, 'recordings', (c) => c.call('reports.recordings', { action: 'preview' }), !complete)
  const data = preview.data,
    usage = data?.usage
  return (
    <Modal
      title="清理网页录屏"
      description="仅清理当前项目中 30 天前已通过的网页执行行录屏。保留批次、断言、截图和失败证据。"
      busy={task.busy}
      onClose={close}
      footer={
        <>
          <Button size="sm" variant="outline" onClick={close} disabled={task.busy}>
            {usage?.eligible ? '取消清理' : '关闭'}
          </Button>
          {data && !!usage?.eligible && (
            <Button
              variant="destructive"
              size="sm"
              disabled={task.busy || preview.loading}
              onClick={() =>
                task.act(async () => {
                  await session.client.call('reports.recordings', { action: 'remove', id: data.before, key: usage.previewKey })
                  setComplete(true)
                })
              }
            >
              交给 Work 确认
            </Button>
          )}
        </>
      }
    >
      {preview.loading ? (
        <Spinner />
      ) : complete ? (
        <Notice>已清理本次确认的录屏。</Notice>
      ) : usage ? (
        <p className="text-sm">
          {usage.eligible
            ? '可清理 ' + usage.eligible + ' 个录屏，释放 ' + bytes(usage.reclaimable) + '。清理后无法恢复。'
            : '暂无符合条件的录屏。'}
        </p>
      ) : null}
      <Notice
        error={task.error || preview.error}
        retry={() => {
          task.setError('')
          preview.reload()
        }}
      />
    </Modal>
  )
}
function ReportDetail({
  id,
  focus,
  launch,
  open,
  edit,
  reload,
}: {
  id: string
  focus?: string
  launch: Launch
  open: (id: string, row?: string) => void
  edit: (id: string) => void
  reload: () => void
}) {
  const session = useSession(),
    { client, lib } = session,
    task = useTask()
  const [poll, setPoll] = useState(0),
    [selected, select] = useState(focus ?? ''),
    [mode, setMode] = useState<'all' | 'failed' | 'skipped'>('all')
  const [offset, setOffset] = useState(0),
    [exported, setExport] = useState(''),
    [draft, setDraft] = useState<RunRow>(),
    [retry, setRetry] = useState<string[]>()
  const detail = useQuery(session, id, (c) => readRun(c, id), client.has('runs.get'), poll),
    run = detail.data
  useEffect(() => {
    setPoll(run && active(run.status) ? 1500 : 0)
  }, [run])
  const rows = run?.rows ?? [],
    row = rows.find((r) => r.rowId === selected) ?? rows.find((r) => r.status === 'failed') ?? rows[0]
  const comparison = useQuery(
    session,
    id,
    (c) => c.call('reports.diagnose', { runId: id }),
    !!run && !active(run.status) && !!run.counts.failed && client.has('reports.diagnose'),
  )
  const last = row?.status === 'failed' ? comparison.data?.find((x) => x.caseId === row.rowId) : undefined
  const link = row?.flow
  const canReplay =
    run?.environmentID !== undefined &&
    (!run.environmentID || run.environmentID === 'original' || lib.environments.some((e) => e.id === run.environmentID))
  const origin = useQuery(
    session,
    JSON.stringify(link) ?? '',
    (c) => c.call('api.flow', { flow: { ref: link!.ref } }),
    !!link && row?.status === 'failed' && client.has('api.flow'),
  )
  const step = link && origin.data?.steps[link.position - 1]
  const bound = !!link && (!step || !!flowVariables(step.request).length)
  const visible = rows.filter((r) => mode === 'all' || r.status === mode)
  const finished = !!run && !active(run.status),
    runnable = finished && canRun(client)
  useEffect(() => {
    if (finished) reload()
  }, [finished, reload])
  const failed = rows.filter((r) => r.status === 'failed' && !r.flow)
  function stopRefresh() {
    detail.reload()
    reload()
  }
  if (!client.has('runs.get')) return <Notice>{client.missing()}</Notice>
  if (detail.error) return <Notice error={detail.error} retry={detail.reload} />
  if (!run) return <Spinner />
  return (
    <div className="@container min-w-0 space-y-4 pointer-fine:space-y-3">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-44 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 text-base font-semibold wrap-anywhere">{run.name || '执行批次'}</h3>
            <Status value={run.status} />
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
            <Clock3 className="size-3" aria-hidden />
            {when(run.started)} · {run.browser === 'api' ? 'HTTP' : '网页来源'} · {duration(run.duration)}
            {run.environmentName && ' · ' + run.environmentName}
            {run.parentId && (
              <Button size="xs" variant="link" onClick={() => open(run.parentId!)}>
                原批次
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StopRun client={client} run={run} reload={stopRefresh} />
          {failed.length > 0 && runnable && (
            <Button size="toolbar" variant="outline" onClick={() => setRetry(failed.map((r) => r.rowId))}>
              <RotateCcw data-icon="inline-start" />
              复测失败项
            </Button>
          )}
          {finished && (
            <Button
              size="toolbar"
              variant="outline"
              disabled={task.busy || !client.has('replay.list')}
              onClick={() => task.act(async () => setExport(await exportReport(client, run)))}
            >
              {task.busy ? <Spinner /> : <Download data-icon="inline-start" />}导出报告
            </Button>
          )}
        </div>
      </header>
      <Progress run={run} />
      <Notice error={task.error || run.error} />
      <Tabs
        label="执行行筛选"
        compact
        items={
          [
            ['all', '全部', run.total],
            ['failed', '失败', run.counts.failed],
            ['skipped', '跳过', run.counts.skipped],
          ] as const
        }
        value={mode}
        change={(v) => {
          setMode(v)
          setOffset(0)
          select(rows.find((r) => v === 'all' || r.status === v)?.rowId ?? '')
        }}
      />
      <div className="grid min-w-0 items-start gap-4 pointer-fine:gap-3 @2xl:grid-cols-[minmax(12rem,2fr)_minmax(0,3fr)]">
        <div className="min-w-0 space-y-2">
          <div className="scrollbar-sleek max-h-64 min-w-0 space-y-0.5 overflow-y-auto @2xl:max-h-120">
            {visible.slice(offset, offset + 40).map((r) => (
              <Button
                key={r.rowId}
                aria-pressed={row?.rowId === r.rowId}
                variant="ghost"
                className={cn(
                  'h-auto w-full min-w-0 justify-between p-2 text-left font-normal',
                  row?.rowId === r.rowId && 'bg-accent',
                )}
                onClick={() => select(r.rowId)}
              >
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block truncate text-[13px]" title={r.name}>
                    {r.index + 1}. {r.name}
                  </span>
                  <span className="text-muted-foreground block truncate text-[11px]">
                    {r.flow ? '调用 ' + r.flow.position + ' · ' : ''}
                    {r.category || (r.status === 'skipped' ? '未发送' : duration(r.duration))}
                  </span>
                </span>
                <Status value={r.status} />
              </Button>
            ))}
            {!visible.length && <p className="text-muted-foreground py-3 text-xs">暂无匹配的执行行</p>}
          </div>
          <Pager
            start={offset}
            total={visible.length}
            size={40}
            change={(v) => {
              setOffset(v)
              select(visible[v]?.rowId ?? '')
            }}
          />
        </div>
        {row && visible.length > 0 && (
          <div className="min-w-0 space-y-3">
            <h4 className="text-sm font-semibold wrap-anywhere">{row.name}</h4>
            <div className="flex flex-wrap items-center gap-1.5">
              {last?.lastPassedId && (
                <Button
                  variant="outline"
                  size="toolbar"
                  title={when(last.lastPassedAt)}
                  onClick={() => open(last.lastPassedId, row.rowId)}
                >
                  <History data-icon="inline-start" />
                  最近通过
                </Button>
              )}
              {row.status === 'failed' && (
                <Button size="toolbar" variant="outline" onClick={() => setDraft(row)}>
                  <MessageSquareText data-icon="inline-start" />
                  分析草稿
                </Button>
              )}
              {row.mode === 'api' && !row.flow && lib.cases.some((c) => c.id === row.baseId) && (
                <Button size="toolbar" variant="ghost" onClick={() => edit(row.baseId)}>
                  编辑用例
                </Button>
              )}
              {row.status === 'failed' && runnable && !bound && (
                <Button
                  size="toolbar"
                  variant="outline"
                  onClick={() => launch({ retryID: run.runId, caseIDs: [row.rowId] }, true)}
                >
                  单行复测
                </Button>
              )}
              {link && (
                <>
                  <Button size="toolbar" variant="outline" onClick={() => open(link.ref.runID, link.ref.rowID)}>
                    来源时间轴
                  </Button>
                  {runnable && (
                    <Button
                      variant="outline"
                      size="toolbar"
                      disabled={!canReplay}
                      onClick={() =>
                        launch(
                          { flows: [link.ref], workers: 1, browser: 'api', environmentID: run.environmentID || 'original' },
                          true,
                        )
                      }
                    >
                      重跑整条动线
                    </Button>
                  )}
                </>
              )}
            </div>
            {link && runnable && !canReplay && (
              <Notice warning>原批次的环境不可用，请在调用动线中重新选择环境并核对目标。</Notice>
            )}
            {bound && row.status === 'failed' && (
              <p className="text-muted-foreground text-xs leading-5">
                {origin.loading
                  ? '正在核对上游依赖…'
                  : step
                    ? '此行依赖上游临时变量，请重跑整条动线。'
                    : '无法核对原始动线，请先检查来源。'}
              </p>
            )}
            {last?.advice && (
              <p className="text-muted-foreground text-xs leading-5 wrap-anywhere">
                {last.changed ? '与上一次执行相比，用例版本已变更。' : ''}
                {last.advice}
              </p>
            )}
            <Timeline key={row.rowId} run={run} row={row} />
          </div>
        )}
      </div>
      {exported && (
        <CopyDialog
          kind="report"
          title="导出脱敏报告"
          description="仅包含行序、结论、检查规则、失败分类与耗时。省略站点、用例名称、业务值、请求头、正文和页面画面。"
          text={exported}
          onClose={() => setExport('')}
        />
      )}
      {draft && <Chat row={draft} close={() => setDraft(undefined)} />}
      {retry && (
        <Modal
          title="选择失败行"
          description="使用当前保存的版本，沿用每一行原批次的目标站点。动线请在对应行单独核对。"
          onClose={() => setRetry(undefined)}
          footer={
            <Button
              size="sm"
              disabled={!retry.length}
              onClick={() => {
                setRetry(undefined)
                launch({ retryID: run.runId, caseIDs: retry }, true)
              }}
            >
              预览复测 · {retry.length} 行
            </Button>
          }
        >
          {failed.map((r) => (
            <Toggle
              key={r.rowId}
              label={r.name}
              checked={retry.includes(r.rowId)}
              change={(v) => setRetry(v ? [...retry, r.rowId] : retry.filter((k) => k !== r.rowId))}
            />
          ))}
        </Modal>
      )}
    </div>
  )
}
export function Reports({
  focus,
  open,
  launch,
  edit,
}: {
  focus?: { id: string; row?: string }
  open: (id: string, row?: string) => void
  launch: Launch
  edit: (id: string) => void
}) {
  const session = useSession(),
    [offset, setOffset] = useState(0)
  const [clean, setClean] = useState<number>()
  const list = useReports(session, offset, 20, focus?.id ?? '')
  const rows = list.data?.items ?? [],
    id = focus?.id || rows[0]?.runId
  const reload = list.reload
  const supported = session.client.has('reports.list')
  return (
    <div className="min-w-0 space-y-5">
      <Section title="运行报告" subtitle="只读回放与正式检查结论。调试记录不进入批次历史。">
        {session.client.has('reports.recordings') && (
          <IconButton label="清理网页录屏" icon={Eraser} onClick={() => setClean(session.epoch)} />
        )}
        <IconButton label="刷新报告" icon={RefreshCw} disabled={list.loading || !supported} onClick={reload} />
      </Section>
      {clean === session.epoch && session.client.has('reports.recordings') && <Recordings close={() => setClean(undefined)} />}
      <Notice error={list.error} retry={list.reload} />
      {!supported ? (
        <Blank icon={ChartNoAxesColumn} title="尚未连接测试服务">
          {session.client.missing()}
        </Blank>
      ) : !rows.length && !id ? (
        list.loading ? (
          <Spinner />
        ) : (
          <Blank icon={FileClock} title="暂无运行记录">
            正式运行后，可在此定位失败、查看断言或复测。
          </Blank>
        )
      ) : (
        <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[15rem_minmax(0,1fr)]">
          <section className="min-w-0 space-y-2">
            <h3 className="text-muted-foreground flex items-center gap-1.5 text-xs">
              <History className="size-3.5" />
              批次历史<Badge variant="secondary">{list.data?.total ?? 0}</Badge>
            </h3>
            <div className="scrollbar-sleek max-h-40 space-y-1 overflow-y-auto xl:max-h-[calc(100dvh-17rem)]">
              {rows.map((r) => (
                <RunLine run={r} selected={id === r.runId} key={r.runId} onClick={() => open(r.runId)} />
              ))}
            </div>
            <Pager
              total={list.data?.total ?? 0}
              size={20}
              start={offset}
              change={(n) => {
                setOffset(n)
                open('')
              }}
            />
          </section>
          {id && (
            <ReportDetail
              key={id + ':' + (focus?.row || '')}
              id={id}
              focus={focus?.row}
              open={open}
              launch={launch}
              edit={edit}
              reload={reload}
            />
          )}
        </div>
      )}
    </div>
  )
}
