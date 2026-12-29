import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, FileJson2, FlaskConical, LockKeyhole, Plus, Send, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SelectField } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/class-names'
import { apiMethods, apiWrite, formatJSON } from '../domain/api.ts'
import { responseSuggestions } from '../domain/apiSuggestions.ts'
import { rowCount } from '../domain/data.ts'
import {
  bytes,
  debugTarget,
  destination,
  duration,
  message,
  randomId,
  readyIssue,
  suggestValue,
  withURL,
} from '../domain/model.ts'
import type { APIAssertion, APIFlowLink, APIRequest, APIResponse, RequestCase } from '../domain/types.ts'
import { useSession, useTask } from '../session.tsx'
import { Blank, Block, IconButton, Modal, Notice, Status, Tabs, Verb } from './common.tsx'
import { Assertions, Auth, Body, DataFields, Extracts, Parameters, rules } from './fields.tsx'

type Tab = 'params' | 'headers' | 'body' | 'auth' | 'checks' | 'data' | 'extract'
type Result = { data: APIResponse; target: string; method: string }
function DebugResponse({
  result,
  close,
  add,
  api,
}: {
  result: Result
  close: () => void
  add: (a: APIAssertion) => void
  api: APIRequest
}) {
  const { data, target, method } = result,
    checks = data.checks ?? [],
    stats = data.stats
  const [view, setView] = useState<'body' | 'headers' | 'checks'>(data.error && checks.length ? 'checks' : 'body')
  const options = useMemo(() => responseSuggestions(data.body), [data.body])
  const [path, setPath] = useState(options.find((o) => o.path !== '$')?.path ?? '$')
  const [review, setReview] = useState<APIAssertion>()
  const field = options.find((o) => o.path === path),
    exact = useMemo(() => suggestValue(data.body, path), [data.body, path])
  const formatted = useMemo(() => (data.body?.length <= 256 * 1024 ? formatJSON(data.body) : data.body), [data.body])
  const exists =
    !!review &&
    api.assertions.some((a) => !a.disabled && a.kind === review.kind && a.path === review.path && a.value === review.value)
  return (
    <section aria-label="调试结果" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <h3 className="mr-1 text-sm font-semibold">调试结果</h3>
        <Status value={data.failureKind === '已停止' ? 'canceled' : data.error || data.failureKind ? 'failed' : 'passed'} />
        {!!stats?.status && <span className="font-mono font-semibold">HTTP {stats.status}</span>}
        <span className="text-muted-foreground tabular-nums">
          {duration(stats?.elapsed ?? 0)} · {bytes(stats?.bytes ?? 0)}
        </span>
        <IconButton className="ml-auto" label="清除调试结果" icon={X} onClick={close} />
      </div>
      <p className="text-muted-foreground font-mono text-xs wrap-anywhere">
        <Verb method={method} /> {target}
      </p>
      {data.error && <Notice error={[data.failureKind, data.error].filter(Boolean).join(' · ')} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          compact
          label="响应内容"
          value={view}
          change={setView}
          items={
            [
              ['body', '响应正文'],
              ['headers', '响应头'],
              ['checks', '检查结果', checks.length],
            ] as const
          }
        />
        <span className="text-muted-foreground flex items-center gap-1 text-xs">
          <LockKeyhole className="size-3" aria-hidden />
          仅本次调试可见
        </span>
      </div>
      {view === 'checks' ? (
        <div className="divide-y">
          {checks.length ? (
            checks.map((c, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 py-2 text-xs">
                <Status value={c.passed ? 'passed' : 'failed'} />
                <span className="wrap-anywhere">{c.text}</span>
                {c.error && <span className="text-destructive wrap-anywhere">{c.error}</span>}
              </div>
            ))
          ) : (
            <p className="text-muted-foreground text-xs">未执行断言</p>
          )}
        </div>
      ) : (
        <Block>{view === 'headers' ? data.headers || '无响应头' : formatted || '无响应正文'}</Block>
      )}
      {field && (
        <div className="flex flex-wrap items-center gap-2">
          <SelectField
            label="选择响应字段"
            className="min-w-32 flex-1 font-mono"
            size="sm"
            density="compact"
            value={path}
            change={setPath}
            options={options.map((o) => ({ value: o.path, label: o.path + ' · ' + o.value }))}
          />
          <Button size="toolbar" variant="outline" onClick={() => setReview(field)}>
            <Plus data-icon="inline-start" />
            类型断言
          </Button>
          {exact && (
            <Button size="toolbar" variant="outline" onClick={() => setReview(exact)}>
              <Plus data-icon="inline-start" />
              等值断言
            </Button>
          )}
        </div>
      )}
      {review && (
        <Modal
          onClose={() => setReview(undefined)}
          title="添加到断言草稿"
          description="核对路径和预期值。保存用例后，这条规则会成为项目资产。请移除敏感值。"
          footer={
            <>
              <Button variant="outline" size="sm" onClick={() => setReview(undefined)}>
                取消
              </Button>
              <Button
                size="sm"
                disabled={exists || !review.value.trim()}
                onClick={() => {
                  add(review)
                  setReview(undefined)
                }}
              >
                {exists ? '已有相同断言' : '添加断言'}
              </Button>
            </>
          }
        >
          <p className="text-sm wrap-anywhere">
            {rules[review.kind]} · {review.path}
          </p>
          <Input
            aria-label="断言预期值"
            variant="code"
            readOnly={review.kind === 'type'}
            value={review.value}
            onChange={(e) => setReview({ ...review, value: e.target.value })}
          />
        </Modal>
      )}
    </section>
  )
}

export function RequestEditor({
  row,
  edit,
  environment,
  flow,
  locked = false,
  onSample,
}: {
  row: RequestCase
  edit: (c: RequestCase) => void
  environment: string
  flow?: APIFlowLink
  locked?: boolean
  onSample?: () => void
}) {
  const { client, visible, epoch, lib } = useSession(),
    task = useTask()
  const [tab, setTab] = useState<Tab>('params'),
    [pick, setPick] = useState(1)
  const [job, setJob] = useState(''),
    [review, setReview] = useState(false),
    [result, setResult] = useState<Result>(),
    [info, setInfo] = useState('')
  const ref = useRef({ job: '', target: '', method: '', live: true })
  const { api } = row
  const patch = (value: Partial<APIRequest>) => edit({ ...row, api: { ...api, ...value } })
  const origin = destination(row.url, environment, lib.environments)
  const rows = useMemo(() => rowCount(row.data), [row.data]),
    index = Math.max(1, Math.min(pick, rows))
  const issue = useMemo(() => readyIssue(row) || (!origin ? '请补充环境对应的站点映射' : ''), [row, origin])
  const target = useMemo(() => (issue ? '' : debugTarget(row, origin, index)), [row, origin, index, issue])
  const supported = !!lib.revision && client.has('api.debug') && client.has('jobs.get') && client.has('jobs.cancel')
  const waiting = task.busy || !!job
  useEffect(() => {
    const r = ref.current
    r.live = true
    return () => {
      r.live = false
      if (r.job && client.visible && client.has('jobs.cancel')) void client.call('jobs.cancel', { jobId: r.job }).catch(() => {})
    }
  }, [client])
  useEffect(() => {
    setReview(false)
    setResult(undefined)
    setInfo('')
    if (!client.has('jobs.get')) {
      ref.current.job = ''
      setJob('')
    }
  }, [epoch, client])
  useEffect(() => {
    if (!job || !visible) return
    let live = true,
      timer = 0
    async function poll() {
      try {
        const reply = await client.call('jobs.get', { jobId: job })
        if (!live || ref.current.job !== job) return
        if (reply.status === 'running') {
          timer = window.setTimeout(poll, 450)
          return
        }
        if (reply.result) setResult({ data: reply.result, target: ref.current.target, method: ref.current.method })
        else setInfo('调试已取消。停止不会撤销已发出的请求。')
      } catch (e) {
        if (!live || ref.current.job !== job) return
        task.setError(message(e) + ' · 请先核对服务状态，调试不会自动重发。')
      }
      ref.current.job = ''
      setJob('')
    }
    void poll()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [job, visible, client, task.setError])
  function debug() {
    if (waiting || !target || !supported || locked) return
    setInfo('')
    setReview(false)
    setResult(undefined)
    void task.act(async () => {
      const { jobId } = await client.call('api.debug', {
        debug: {
          id: randomId(),
          case: row,
          environmentID: environment,
          previewKey: '',
          ...(api.dataDriven ? { dataRow: index } : {}),
          ...(flow ? { flow } : {}),
        },
      })
      if (!jobId) throw Error('没有收到调试任务编号，请核对 Work 版本。')
      if (!ref.current.live) {
        if (client.visible) await client.call('jobs.cancel', { jobId })
        return
      }
      ref.current = { job: jobId, target, method: api.method, live: true }
      setJob(jobId)
    })
  }
  function cancel() {
    void task.act(async () => {
      if (!job) return
      await client.call('jobs.cancel', { jobId: job })
      if (ref.current.job === job) {
        ref.current.job = ''
        setJob('')
        setInfo('已请求停止调试。服务端可能已收到请求，请先核对写入结果。')
      }
    })
  }
  const fields = { api, patch }
  const tabs: [Tab, string, number?][] = [
    ['params', '参数', api.params.filter((p) => p.in !== 'header').length],
    ['headers', '请求头', api.params.filter((p) => p.in === 'header').length],
    ['body', '请求体', api.body ? 1 : api.form?.length],
    ['auth', '认证', api.auth !== 'none' ? 1 : 0],
    ['checks', '断言', api.assertions.filter((a) => !a.disabled).length + Number(!!api.checkContract)],
  ]
  if (flow) tabs.push(['extract', '变量提取', api.extracts?.length])
  else tabs.push(['data', '数据', api.dataDriven ? rows : 0])
  return (
    <div className="@container min-w-0 space-y-5">
      <section aria-label="请求设置" className="space-y-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="border-input bg-card focus-within:ring-ring/30 flex min-w-0 grow basis-64 items-center rounded-lg border shadow-xs focus-within:ring-2">
            <SelectField
              label="请求方法"
              disabled={!!flow || waiting}
              options={apiMethods.map((value) => ({ value, label: value }))}
              className="w-25 shrink-0 rounded-r-none border-0 bg-transparent font-mono text-xs font-semibold shadow-none focus-visible:ring-inset dark:bg-transparent"
              value={api.method}
              change={(method) => patch({ method })}
            />
            <span className="bg-border h-4 w-px shrink-0" />
            <Input
              aria-label="请求地址"
              variant="code"
              readOnly={!!flow || waiting}
              spellCheck={false}
              className="h-10 min-w-0 flex-1 rounded-l-none border-0 bg-transparent text-[13px] shadow-none focus-visible:ring-0 md:text-[13px] dark:bg-transparent"
              value={row.url}
              placeholder="https://api.example.com/orders/{id}"
              onChange={(e) => edit(withURL(row, e.target.value))}
            />
          </div>
          {job ? (
            <Button variant="destructive" disabled={task.busy} onClick={cancel} className="h-10 w-full @md:w-auto">
              <Square data-icon="inline-start" />
              取消请求
            </Button>
          ) : (
            <Button
              disabled={!target || !supported || locked || waiting}
              title={!supported ? client.missing() : issue || '预览当前内容，确认后仅发送一次'}
              onClick={client.api?.host.reviewsTestRuns ? debug : () => setReview(true)}
              className="h-10 w-full @md:w-auto"
            >
              {task.busy ? <Spinner data-icon="inline-start" /> : <Send data-icon="inline-start" />}调试
            </Button>
          )}
        </div>
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 pointer-fine:gap-x-3 gap-y-2 text-xs">
          <div className="flex items-center gap-1.5">
            超时
            <Input
              aria-label="超时毫秒数"
              type="number"
              min={1}
              max={60000}
              density="compact"
              className="w-20 font-mono"
              value={api.timeoutMs || ''}
              onChange={(e) => patch({ timeoutMs: Number(e.target.value) })}
            />
            ms
          </div>
          {api.dataDriven && (
            <div className="flex items-center gap-1.5">
              调试数据行
              <Input
                aria-label="调试数据行"
                type="number"
                density="compact"
                className="w-15"
                min={1}
                max={rows}
                value={index}
                onChange={(e) => setPick(Math.trunc(Number(e.target.value)))}
              />{' '}
              / {rows}
            </div>
          )}
          {apiWrite(api.method) && (
            <Badge variant="secondary" className="text-status-warning-text">
              可能写入数据
            </Badge>
          )}
          {api.document && (
            <span className="flex min-w-0 items-center gap-1.5 truncate">
              <FileJson2 className="size-3.5 shrink-0" />
              {api.document}
            </span>
          )}
          {onSample && !row.url && !row.name && (
            <Button size="toolbar" variant="ghost-muted" className="ml-auto" onClick={onSample}>
              <FlaskConical data-icon="inline-start" />
              填入订单示例
            </Button>
          )}
        </div>
        {target && target !== row.url && (
          <p className="text-muted-foreground font-mono text-xs leading-5 wrap-anywhere">{target}</p>
        )}
      </section>
      <section className="min-w-0 space-y-4 pointer-fine:space-y-3">
        <Tabs label="请求配置" items={tabs} value={tab} change={setTab} />
        <div className="min-h-32 min-w-0">
          {(tab === 'params' || tab === 'headers') && <Parameters {...fields} fixed={!!flow} headers={tab === 'headers'} />}
          {tab === 'auth' && <Auth {...fields} origin={origin} projectID={row.projectID || ''} />}
          {tab === 'body' && <Body {...fields} origin={origin} />}
          {tab === 'checks' && <Assertions {...fields} />}
          {tab === 'extract' && <Extracts {...fields} />}
          {tab === 'data' && <DataFields row={row} edit={(c) => edit(c as RequestCase)} />}
        </div>
        {issue && !!row.url && (
          <p role="status" className="text-status-warning-text text-xs leading-5 wrap-anywhere">
            {issue}
          </p>
        )}
      </section>
      <Notice error={task.error} dismiss={() => task.setError('')} />
      {info && <Notice dismiss={() => setInfo('')}>{info}</Notice>}
      <section aria-label="调试响应" className="min-w-0 border-t pt-4">
        {result ? (
          <DebugResponse
            api={api}
            result={result}
            close={() => setResult(undefined)}
            add={(check) => {
              patch({ assertions: [...api.assertions, check] })
              setTab('checks')
            }}
          />
        ) : (
          <>
            <h3 className="text-sm font-semibold">响应</h3>
            {waiting ? (
              <p className="text-muted-foreground flex items-center gap-2 py-6 text-xs" role="status">
                <Spinner />
                {job ? '正在调试，停止不会撤销已完成的写入。' : '等待 Work 确认…'}
              </p>
            ) : (
              <Blank icon={ArrowDownToLine} title="等待调试" className={cn('py-6', flow && 'py-2')}>
                调试后可查看响应头和正文，从 JSON 字段添加断言。调试内容不会写入运行报告。
              </Blank>
            )}
          </>
        )}
      </section>
      {review && (
        <Modal
          onClose={() => setReview(false)}
          title="预览调试请求"
          description="使用当前编辑内容，无需先保存。Work 确认后只发送一次，不跟随重定向。"
          footer={
            <>
              <Button size="sm" variant="outline" onClick={() => setReview(false)}>
                取消
              </Button>
              <Button size="sm" disabled={waiting || !target || !supported} onClick={debug}>
                交给 Work 确认
              </Button>
            </>
          }
        >
          <Block>
            {api.method} {target}
          </Block>
          <p className="text-muted-foreground text-xs leading-5">
            {api.dataDriven ? '数据行 ' + index + ' · ' : ''}超时 {api.timeoutMs} ms ·{' '}
            {api.auth === 'none' ? '无需认证' : api.auth}
          </p>
          {api.form?.map(
            (f, i) =>
              !f.disabled &&
              f.upload && (
                <p key={i} className="wrap-anywhere">
                  上传 {f.upload.name} · {bytes(f.upload.bytes)}
                </p>
              ),
          )}
          {apiWrite(api.method) && <Notice warning>本次调试可能修改或删除数据。超时和取消都无法撤销已发出的写入。</Notice>}
        </Modal>
      )}
    </div>
  )
}
