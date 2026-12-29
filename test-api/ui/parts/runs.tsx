import { useMemo, useState } from 'react'
import { ArrowRight, ChevronRight, LoaderCircle, Play, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/class-names'
import { doneCount, planRun, startRun, type Client, type Ticket } from '../domain/client.ts'
import { active, when } from '../domain/model.ts'
import type { LaunchRequest, RunSummary } from '../domain/types.ts'
import { useQuery, useSession, useTask } from '../session.tsx'
import { Modal, Notice, Status, Toggle, Verb } from './common.tsx'

export function canRun(client: Client) {
  return client.has('runs.preview') && client.has('runs.start') && client.has('runs.get')
}
export type Launch = (request: LaunchRequest, rerun?: boolean) => void
export function RunDialog({
  input,
  rerun,
  initialTicket,
  onClose,
  started,
}: {
  input: LaunchRequest
  rerun?: boolean
  initialTicket?: Ticket
  onClose: () => void
  started: (runId: string) => void
}) {
  const session = useSession(),
    { client, visible, epoch, lib } = session,
    task = useTask()
  const [keep, setKeep] = useState<string[]>([]),
    [spent, setSpent] = useState(false)
  const [initial] = useState({ revision: lib.revision, epoch })
  const stale = initial.epoch !== epoch || initial.revision !== lib.revision
  const request = useMemo(() => ({ ...input, keepOrigins: keep }), [input, keep])
  const original = !keep.length && initialTicket?.generation === client.generation ? initialTicket : undefined
  const query = useQuery(session, JSON.stringify(request), (c) => planRun(c, request), !original && !spent && !stale)
  const ticket = original ?? query.data,
    pv = ticket?.preview,
    plan = pv?.plan
  const issues = plan?.cases.filter((c) => c.issue) ?? []
  const ready =
    !!ticket &&
    !task.busy &&
    !spent &&
    !stale &&
    visible &&
    !query.loading &&
    !query.error &&
    !issues.length &&
    !plan?.modelIssue &&
    !plan?.unmapped?.some((s) => !keep.includes(s))
  function send() {
    if (!ready || !ticket) return
    void task.act(async () => {
      setSpent(true)
      const id = await startRun(client, ticket)
      started(id)
    })
  }
  const retry = !!input.retryID || rerun
  return (
    <Modal
      wide
      title={retry ? '核对复测范围' : '运行预览'}
      description={
        retry
          ? '请核对当前版本和原批次的目标站点。复测会创建新批次，可能重复写入。'
          : '本次预览不发送业务请求。请核对目标和数据行，再到 Work 确认执行。'
      }
      busy={task.busy}
      onClose={onClose}
      footer={
        <>
          <Button variant="outline" size="sm" disabled={task.busy} onClick={onClose}>
            {spent ? '关闭' : '取消'}
          </Button>
          {!spent && (
            <Button size="sm" disabled={!ready} onClick={send}>
              <ArrowRight data-icon="inline-start" />
              交给 Work 确认
            </Button>
          )}
        </>
      }
    >
      {(task.busy || query.loading) && (
        <p role="status" className="text-muted-foreground flex items-center gap-2 text-xs">
          <Spinner />
          {task.busy ? '正在等待 Work 审阅…' : '正在核对执行行…'}
        </p>
      )}
      <Notice error={task.error || query.error} retry={query.error && !spent ? query.reload : undefined} />
      {stale && <Notice warning>项目授权或资产版本已变更，请关闭后重新预览。</Notice>}
      {pv && plan && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant="secondary">{plan.browser === 'api' ? 'HTTP' : '网页采集'}</Badge>
            <strong>{pv.total} 行</strong>
            <span>并行 {plan.workers}</span>
            <span>环境 · {plan.environment || '用例原址'}</span>
            {plan.browser === 'api' && (
              <span className={cn('font-medium', pv.writes && 'text-status-warning-text')}>可能写入 {pv.writes} 次</span>
            )}
          </div>
          {pv.writes > 0 && (
            <Notice warning>
              {retry ? '复测可能再次创建或修改业务数据。' : ''}停止或超时都不能撤销已发出的写入。请确认使用的是测试环境。
            </Notice>
          )}
          {plan.browser !== 'api' && (
            <Notice warning>
              将打开网页并保存执行步骤和证据。{pv.script ? '脚本以本机用户权限运行，请仔细核对实际代码。' : ''}
              {plan.cases.some((c) => c.usesAI) ? ' AI 步骤将向测试模型发送截图和操作说明，可能产生费用。' : ''}
            </Notice>
          )}
          <Notice error={plan.modelIssue} />
          {!!plan.unmapped?.length && (
            <div className="space-y-2">
              <p className="text-status-warning-text text-xs">以下站点缺少映射，请逐项确认保留原址，或返回配置环境。</p>
              {plan.unmapped.map((origin) => (
                <Toggle
                  key={origin}
                  label={'保留原址 ' + origin}
                  checked={keep.includes(origin)}
                  change={(v) => setKeep((prev) => (v ? [...prev, origin] : prev.filter((x) => x !== origin)))}
                />
              ))}
            </div>
          )}
          <div className="scrollbar-sleek max-h-96 divide-y overflow-auto rounded-lg border">
            {plan.cases.map((c, i) => (
              <div key={c.id + '-' + i} className="space-y-1.5 p-3 text-xs">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground tabular-nums">{i + 1}</span>
                  <strong className="wrap-anywhere">{c.name}</strong>
                  {c.changed && <Badge variant="secondary">已修改</Badge>}
                  {c.login && <Badge variant="secondary">使用网站账号</Badge>}
                  {c.flow?.sourceStatus === 'failed' && <Badge variant="destructive">来源失败</Badge>}
                  <span className="text-muted-foreground ml-auto font-mono">{c.version?.slice(0, 10)}</span>
                </p>
                <p className="flex items-baseline gap-2 font-mono">
                  {c.method && <Verb method={c.method} />}
                  <span className="min-w-0 wrap-anywhere">{c.url}</span>
                </p>
                {!!c.uploads?.length && <p className="text-muted-foreground wrap-anywhere">上传 {c.uploads.join('、')}</p>}
                {c.issue && <p className="text-destructive wrap-anywhere">{c.issue}</p>}
              </div>
            ))}
          </div>
          {pv.total > plan.cases.length && (
            <Notice>此处展示前 {plan.cases.length} 行。完整执行清单请在 Work 确认窗口中核对。</Notice>
          )}
        </>
      )}
    </Modal>
  )
}
export function StopRun({ client, run, reload }: { client: Client; run: RunSummary; reload: () => void }) {
  const [open, setOpen] = useState(false),
    task = useTask()
  if (!active(run.status) || !client.has('runs.stop')) return null
  return (
    <>
      <Button variant="outline" size="toolbar" disabled={run.status === 'stopping' || task.busy} onClick={() => setOpen(true)}>
        <Square data-icon="inline-start" />
        {run.status === 'stopping' ? '停止中' : '停止'}
      </Button>
      {open && (
        <Modal
          title="停止此批次？"
          description="排队中的请求将取消。正在执行的请求可能已经到达服务端，已完成的写入不会撤销。"
          onClose={() => setOpen(false)}
          busy={task.busy}
          footer={
            <>
              <Button size="sm" variant="outline" disabled={task.busy} onClick={() => setOpen(false)}>
                继续运行
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={task.busy}
                onClick={() =>
                  task.act(async () => {
                    await client.call('runs.stop', { runId: run.runId })
                    setOpen(false)
                    reload()
                  })
                }
              >
                确认停止
              </Button>
            </>
          }
        >
          <div className="text-sm wrap-anywhere">{run.name}</div>
          <Notice error={task.error} />
        </Modal>
      )}
    </>
  )
}
export function Progress({ run }: { run: RunSummary }) {
  const n = doneCount(run),
    passed = run.counts?.passed || 0,
    failed = run.counts?.failed || 0,
    skipped = run.counts?.skipped || 0,
    queued = (run.counts?.pending ?? 0) + (run.counts?.queued ?? 0)
  return (
    <div className="space-y-2">
      <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
        <span>
          {n} / {run.total} 行
        </span>
        {passed > 0 && <span className="text-status-success">通过 {passed}</span>}
        {queued > 0 && <span>排队 {queued}</span>}
        <span className={cn(failed && 'text-destructive')}>失败 {failed}</span>
        {!!skipped && <span>跳过 {skipped}</span>}
      </div>
      <div
        role="progressbar"
        aria-label="批次进度"
        aria-valuenow={n}
        aria-valuemin={0}
        aria-valuemax={run.total}
        className="bg-muted flex h-1.5 overflow-hidden rounded-full"
      >
        <div className="bg-status-success" style={{ width: (passed / Math.max(run.total, 1)) * 100 + '%' }} />
        <div
          className="bg-muted-foreground/50"
          style={{ width: (Math.max(0, n - failed - passed) / Math.max(run.total, 1)) * 100 + '%' }}
        />
        <div className="bg-destructive" style={{ width: (failed / Math.max(run.total, 1)) * 100 + '%' }} />
      </div>
    </div>
  )
}
export function RunLine({ run, onClick, selected }: { run: RunSummary; onClick: () => void; selected?: boolean }) {
  const Icon = active(run.status) ? LoaderCircle : Play
  return (
    <Button
      variant="ghost"
      title={run.name + ' · ' + when(run.started)}
      aria-pressed={selected}
      className={cn(
        'h-auto w-full min-w-0 justify-start gap-2 p-2 text-left font-normal whitespace-normal',
        selected && 'bg-accent',
      )}
      onClick={onClick}
    >
      <Icon className={cn('text-muted-foreground size-3.5', active(run.status) && 'animate-spin')} aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-[13px] font-medium">{run.name || '未命名批次'}</span>
        <span className="text-muted-foreground truncate text-[11px] tabular-nums">
          {when(run.started, false)} · {run.total} 行
        </span>
      </span>
      <Status value={run.status} />
      <ChevronRight aria-hidden className="text-muted-foreground size-3.5" />
    </Button>
  )
}
