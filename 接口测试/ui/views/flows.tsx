import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  FileClock,
  GitPullRequest,
  Globe2,
  History,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { SelectField } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/class-names'
import { useQuery, useSession, useTask } from '../session.tsx'
import { blank, cleanRequest, clearUploads, flowCase, flowIssue, flowKey, normalize, sourceIssue, when } from '../domain/model.ts'
import type { APIFlow, APIFlowSource, APIFlowStep, TestCase } from '../domain/types.ts'
import { Blank, Block, Confirm, IconButton, Modal, Notice, Section, Status, Tabs, Verb } from '../parts/common.tsx'
import { SourceEditor } from '../parts/source-editor.tsx'
import { canRun, type Launch } from '../parts/runs.tsx'
import { RequestEditor } from '../parts/request-editor.tsx'

function FlowEditor({
  source,
  environment,
  launch,
  close,
  dirty,
}: {
  source: APIFlowSource
  environment: string
  launch: Launch
  close: () => void
  dirty: (v: boolean) => void
}) {
  const session = useSession(),
    { client, lib, mutate } = session,
    task = useTask()
  const query = useQuery(session, flowKey(source.ref), async (c) => {
    const value = await c.call('api.flow', { flow: { ref: source.ref } })
    if (!value?.steps?.length || flowKey(value.ref) !== flowKey(source.ref)) throw Error('没有匹配的采集记录，请刷新来源')
    return { ...value, steps: value.steps.map((s) => ({ ...s, request: cleanRequest(s.request) })) }
  })
  const [draft, setDraft] = useState<APIFlow>(),
    [saved, setSaved] = useState<APIFlow>(),
    [step, pick] = useState(0),
    [review, show] = useState(false),
    [leaving, setLeave] = useState(false)
  const [previous, setPrevious] = useState(environment)
  const flow = draft ?? saved ?? query.data,
    selected = flow?.steps[step],
    hint = flow?.suggestions?.find((s) => s.index === step)
  const project = lib.cases.find((c) => c.id === source.ref.caseID)?.projectID || ''
  const issue = flow ? flowIssue(flow, source, environment, lib.environments) : ''
  useEffect(() => {
    dirty(!!draft)
    return () => dirty(false)
  }, [draft, dirty])
  useEffect(() => {
    if (!flow || environment === previous) return
    setPrevious(environment)
    if (flow.steps.some((s) => s.request.form?.some((f) => f.upload)))
      setDraft({ ...flow, steps: flow.steps.map((s) => ({ ...s, request: clearUploads(s.request) })) })
  }, [previous, environment, flow])
  if (query.error && !flow) return <Notice error={query.error} retry={query.reload} />
  if (!flow || !selected) return <Spinner />
  function patch(value: Partial<APIFlowStep>) {
    if (!flow) return
    setDraft({
      ...flow,
      steps: flow.steps.map((s, i) => (i === step ? { ...s, ...value } : s)),
      suggestions: flow.suggestions?.filter((s) => s.index !== step),
    })
  }
  function save(run: boolean) {
    if (!flow) return
    void task.act(async () => {
      if (draft) {
        const updated = await mutate('api.saveFlow', { flow: { ref: flow.ref, version: flow.version, steps: flow.steps } })
        setSaved(updated)
        setDraft(undefined)
      }
      if (run && client.visible) launch({ flows: [flow.ref], browser: 'api', workers: 1, environmentID: environment })
    })
  }
  return (
    <div className="min-w-0 space-y-4 pointer-fine:space-y-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button variant="ghost-muted" size="toolbar" onClick={() => (draft ? setLeave(true) : close())}>
          <ArrowLeft data-icon="inline-start" />
          来源
        </Button>
        <h3 className="min-w-0 flex-1 truncate font-semibold">{source.name}</h3>
        {draft && <Badge variant="secondary">未保存</Badge>}
        <Button
          variant="outline"
          size="toolbar"
          disabled={task.busy || !draft || !client.has('api.saveFlow')}
          onClick={() => save(false)}
        >
          <Save data-icon="inline-start" />
          保存动线
        </Button>
        <Button
          size="toolbar"
          title={issue || '顺序运行 HTTP，不打开网页'}
          disabled={!!issue || task.busy || !canRun(client) || (!!draft && !client.has('api.saveFlow'))}
          onClick={() => save(true)}
        >
          <Play data-icon="inline-start" />
          {draft ? '保存并运行' : '运行整条动线'}
        </Button>
      </div>
      {source.status === 'failed' && <Notice warning>来源用例失败，只记录了已触发的调用，请核对实际覆盖范围。</Notice>}
      <Notice error={task.error} dismiss={() => task.setError('')} />
      <div className="scrollbar-sleek flex max-h-52 min-w-0 flex-col gap-1 overflow-y-auto rounded-lg border p-1.5">
        {flow.steps.map((s, i) => (
          <Button
            variant="ghost"
            size="sm"
            key={i}
            aria-pressed={i === step}
            className={cn('h-auto min-w-0 justify-start gap-2 p-2 text-xs', i === step && 'bg-accent')}
            onClick={() => pick(i)}
          >
            <span className="text-muted-foreground w-5 shrink-0 text-left tabular-nums">{i + 1}</span>
            <Verb method={s.call.method} />
            <span className="min-w-0 flex-1 truncate text-left font-mono" title={s.call.path}>
              {s.call.path}
            </span>
            {s.disabled && <Badge variant="secondary">跳过</Badge>}
            {!!s.call.status && <span className="text-muted-foreground tabular-nums">{s.call.status}</span>}
            {s.call.failed && <Badge variant="destructive">来源调用失败</Badge>}
          </Button>
        ))}
      </div>
      <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-2 text-xs">
        <Switch aria-label="启用当前调用" checked={!selected.disabled} onCheckedChange={(v) => patch({ disabled: !v })} />
        调用 {step + 1}
        {selected.disabled ? ' · 将跳过' : ''}
        <span className="min-w-0 flex-1 truncate">
          {selected.action || (selected.call.step ? '来源步骤 ' + selected.call.step : '')} · {selected.call.elapsed} ms
        </span>
        {hint && (
          <Button size="toolbar" variant="outline" onClick={() => show(true)}>
            核对可复用配置
          </Button>
        )}
        <IconButton label="上一调用" icon={ArrowLeft} disabled={step === 0} onClick={() => pick(step - 1)} />
        <IconButton label="下一调用" icon={ArrowRight} disabled={step + 1 >= flow.steps.length} onClick={() => pick(step + 1)} />
      </div>
      {issue && <Notice warning>{issue}</Notice>}
      <RequestEditor
        key={step}
        flow={{ ref: flow.ref, position: step + 1 }}
        environment={environment}
        locked={selected.disabled || task.busy}
        row={flowCase(flow, source, project, step)}
        edit={(c) => patch({ request: c.api })}
      />
      {hint && review && (
        <Modal
          title="核对上一次的配置"
          description={'来源调用 ' + (hint.previous + 1) + ' 与当前调用 ' + (step + 1) + ' 对应。请重新确认参数、认证和断言。'}
          onClose={() => show(false)}
          footer={
            <>
              <Button size="sm" variant="outline" onClick={() => show(false)}>
                取消
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  patch({ request: cleanRequest(clearUploads(hint.request)), disabled: hint.disabled })
                  show(false)
                }}
              >
                <Check data-icon="inline-start" />
                采用配置
              </Button>
            </>
          }
        >
          <Block>{JSON.stringify(hint.request, null, 2)}</Block>
        </Modal>
      )}
      {leaving && (
        <Confirm
          title="放弃未保存的动线？"
          description="返回后将恢复到上一次保存的调用配置。"
          onClose={() => setLeave(false)}
          onAccept={close}
        />
      )}
    </div>
  )
}

export function Flows({
  environment,
  launch,
  report,
  block,
}: {
  environment: string
  launch: Launch
  report: (id: string, row?: string) => void
  block: (v: boolean) => void
}) {
  const session = useSession(),
    { client, lib, temporary } = session,
    task = useTask()
  const cases = useMemo(() => lib.cases.filter((c) => c.mode !== 'api'), [lib.cases]),
    [base, setBase] = useState<TestCase>(() => cases[0] ?? blank())
  const [draft, edit] = useState(base),
    [tab, switchTab] = useState<'editor' | 'sources'>('editor'),
    [flow, setFlow] = useState<APIFlowSource>(),
    [flowDirty, setFlowDirty] = useState(false)
  const [change, setChange] = useState<TestCase>(),
    [remove, setRemove] = useState(false),
    [reset, setReset] = useState(0)
  const [extra, setExtra] = useState<string>()
  const dirty = JSON.stringify(base) !== JSON.stringify(draft),
    changed = dirty || extra !== undefined
  const query = useQuery(
    session,
    lib.revision,
    async (c) => (await c.call('api.sources', undefined)) ?? [],
    client.has('api.sources') && !temporary && !flow,
  )
  const list = query.data ?? [],
    current = cases.find((c) => c.id === base.id)
  useEffect(() => {
    block(changed || flowDirty)
    return () => block(false)
  }, [block, changed, flowDirty])
  function select(c: TestCase) {
    setExtra(undefined)
    setReset((n) => n + 1)
    setBase(c)
    edit(c)
    setChange(undefined)
    setFlow(undefined)
    switchTab('editor')
  }
  function selectSafe(c: TestCase) {
    if (changed) setChange(c)
    else select(c)
  }
  const selected = cases.find((c) => c.id === draft.id)
  const conflict = !!(base.id && lib.revision && JSON.stringify(current) !== JSON.stringify(base))
  async function save() {
    if (conflict && draft.id) throw Error('来源已更新，请重新核对或另存副本')
    const saved = normalize(await session.mutate('assets.save', { case: draft }, lib.revision))
    setBase(saved)
    edit(saved)
    return saved
  }
  function newSource() {
    selectSafe(blank('script', draft.projectID))
  }
  return (
    <div className="min-w-0 space-y-5">
      <Section title="调用动线" subtitle="先采集网页中的请求顺序，再独立运行 HTTP。前序失败后跳过后续调用。">
        {!flow && (
          <Button size="sm" variant="outline" onClick={newSource}>
            <Plus data-icon="inline-start" />
            新建来源
          </Button>
        )}
      </Section>
      {flow ? (
        <FlowEditor
          source={flow}
          environment={environment}
          dirty={setFlowDirty}
          close={() => setFlow(undefined)}
          launch={launch}
        />
      ) : (
        <>
          <Tabs
            label="动线操作"
            items={
              [
                ['editor', '来源用例', cases.length],
                ['sources', '采集记录', list.length],
              ] as const
            }
            value={tab}
            change={switchTab}
          />
          {tab === 'editor' ? (
            <>
              {!!cases.length && (
                <div className="flex min-w-0 items-center gap-2">
                  <SelectField
                    size="sm"
                    label="选择来源用例"
                    value={draft.id}
                    options={[
                      ...(!selected ? [{ label: '新来源', value: '' }] : []),
                      ...cases.map((c) => ({ value: c.id, label: c.name, icon: <Globe2 /> })),
                    ]}
                    change={(id) => {
                      const c = cases.find((c) => c.id === id)
                      if (c) selectSafe(c)
                    }}
                  />
                  <IconButton
                    label="删除来源"
                    icon={Trash2}
                    disabled={!selected || task.busy || (!temporary && !client.has('assets.delete'))}
                    onClick={() => setRemove(true)}
                  />
                </div>
              )}
              {conflict && (
                <Notice warning>
                  来源已被修改。
                  <Button size="xs" variant="link" onClick={() => current && selectSafe(current)}>
                    重新载入
                  </Button>
                  <Button
                    size="xs"
                    variant="link"
                    onClick={() => edit({ ...draft, id: '', hasLogin: false, name: draft.name + ' 副本' })}
                  >
                    复制草稿
                  </Button>
                </Notice>
              )}
              <SourceEditor
                key={reset}
                row={draft}
                extra={extra}
                setExtra={setExtra}
                edit={(v) => {
                  if (v.id !== draft.id) setExtra(undefined)
                  edit(v)
                }}
                dirty={dirty}
                save={save}
                launch={launch}
                environment={environment}
                onSites={query.reload}
              />
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted-foreground text-xs leading-5">按来源与数据行保留最新的批次。最多 200 个调用。</span>
                <IconButton
                  label="刷新采集记录"
                  icon={RefreshCw}
                  onClick={query.reload}
                  disabled={!client.has('api.sources') || query.loading}
                />
              </div>
              <Notice error={query.error} retry={query.reload} />
              {query.loading ? (
                <Spinner />
              ) : list.length ? (
                <div className="divide-y">
                  {list.map((s) => {
                    const problem = sourceIssue(s),
                      row = cases.find((c) => c.id === s.ref.caseID)
                    return (
                      <section key={flowKey(s.ref)} className="flex min-w-0 flex-wrap items-center gap-3 py-3">
                        <div className="min-w-0 flex-1 basis-52 space-y-1.5">
                          <h3 className="flex flex-wrap items-center gap-2 text-sm font-medium wrap-anywhere">
                            {s.name}
                            {s.status && <Status value={s.status} />}
                          </h3>
                          <p className="text-muted-foreground text-xs leading-5 wrap-anywhere">
                            {when(s.started)} · {s.origin || '尚无站点'} · {s.count} 次调用
                          </p>
                          {(problem || s.status === 'failed') && (
                            <p className="text-status-warning-text text-xs">{problem || '来源失败，请核对实际覆盖范围'}</p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {s.ref.runID && (
                            <IconButton
                              icon={History}
                              label={'来源时间轴 ' + s.name}
                              onClick={() => report(s.ref.runID, s.ref.rowID)}
                            />
                          )}
                          {row && (
                            <Button size="toolbar" variant="ghost-muted" onClick={() => selectSafe(row)}>
                              编辑来源
                            </Button>
                          )}
                          <Button size="toolbar" disabled={!!problem || !client.has('api.flow')} onClick={() => setFlow(s)}>
                            <GitPullRequest data-icon="inline-start" />
                            配置动线
                          </Button>
                        </div>
                      </section>
                    )
                  })}
                </div>
              ) : (
                <Blank
                  icon={FileClock}
                  title="暂无采集记录"
                  action={
                    <Button size="toolbar" variant="outline" onClick={() => switchTab('editor')}>
                      编辑来源
                    </Button>
                  }
                >
                  {temporary || !client.has('api.sources') ? client.missing() : '请先运行网页来源，完成后回到此处查看调用。'}
                </Blank>
              )}
            </div>
          )}
        </>
      )}
      <Notice error={task.error} />
      {change && (
        <Confirm
          title="放弃来源修改？"
          description="切换来源会清空尚未保存的内容。"
          onAccept={() => select(change)}
          onClose={() => setChange(undefined)}
        />
      )}
      {remove && (
        <Confirm
          title="移除网页来源？"
          description="关联动线将失去来源。之前的测试报告会保留。"
          action="确认移除"
          onClose={() => setRemove(false)}
          onAccept={() => {
            setRemove(false)
            void task.act(async () => {
              await session.mutate('assets.delete', { kind: 'case', id: draft.id })
              select(blank())
            })
          }}
        />
      )}
    </div>
  )
}
