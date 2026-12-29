import { useEffect, useState } from 'react'
import { Braces, Check, ChevronDown, FileUp, Globe2, KeyRound, MonitorPlay, RefreshCw, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { SelectField } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { useQuery, useSession, useTask } from '../session.tsx'
import { groupOptions, site } from '../domain/model.ts'
import { validateCase } from '../domain/assets.ts'
import { observedMethods } from '../domain/responseCheck.ts'
import { checkPatch, importSource, selectedClicks } from '../domain/source.ts'
import type { RuntimeInstall, TestCase } from '../domain/types.ts'
import { Block, Choice, CodeField, Confirm, IconButton, Modal, Notice, Tabs, TextField } from './common.tsx'
import { canRun, type Launch } from './runs.tsx'
import { DataFields } from './fields.tsx'

function JointCheck({ row, close, apply }: { row: TestCase; close: () => void; apply: (v: string) => void }) {
  const clicks = selectedClicks(row.script),
    [line, pick] = useState(clicks[0]?.index ?? -1)
  const [fields, setFields] = useState({ method: 'GET', path: '', status: '200', query: '', field: '', target: '' })
  const [review, setReview] = useState<ReturnType<typeof checkPatch>>(),
    task = useTask()
  const change = (key: keyof typeof fields, value: string) => setFields({ ...fields, [key]: value })
  return (
    <Modal
      wide
      title="联合验证"
      description="用响应监听包裹脚本中已有的一次点击，并比较响应字段和页面文本。只生成修改草稿，不发出新的接口请求。"
      onClose={close}
      footer={
        <>
          <Button variant="outline" size="sm" onClick={() => (review ? setReview(undefined) : close())}>
            {review ? '返回修改' : '取消'}
          </Button>
          <Button
            size="sm"
            disabled={!clicks.length}
            onClick={() => (review ? apply(review.script) : void task.act(async () => setReview(checkPatch(row, line, fields))))}
          >
            {review ? '应用到脚本草稿' : '生成待审修改'}
          </Button>
        </>
      }
    >
      {!clicks.length ? (
        <Notice>请先在 Playwright 脚本中添加一行独立点击，如 await page.locator('#submit').click()。</Notice>
      ) : review ? (
        <>
          <strong className="text-xs">原操作</strong>
          <Block>{review.before}</Block>
          <strong className="text-xs">替换为</strong>
          <Block>{review.after}</Block>
        </>
      ) : (
        <>
          <Choice
            label="已有点击操作"
            value={String(line)}
            options={clicks.map((c) => ({ value: String(c.index), label: c.index + 1 + ' · ' + c.line.trim() }))}
            change={(v) => pick(Number(v))}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Choice
              label="监听方法"
              options={observedMethods.map((value) => ({ label: value, value }))}
              value={fields.method}
              change={(v) => change('method', v)}
            />
            <TextField label="同站点路径" value={fields.path} placeholder="/orders" change={(v) => change('path', v)} />
            <TextField label="查询条件（可选）" placeholder="page=1" value={fields.query} change={(v) => change('query', v)} />
            <TextField label="预期状态码" value={fields.status} change={(v) => change('status', v)} />
            <TextField label="响应字段" value={fields.field} placeholder="data.state" change={(v) => change('field', v)} />
            <TextField
              label="页面元素选择器"
              value={fields.target}
              placeholder="#order-state"
              change={(v) => change('target', v)}
            />
          </div>
        </>
      )}
      <Notice error={task.error} />
    </Modal>
  )
}
export function BrowserSetup({ close }: { close: () => void }) {
  const session = useSession(),
    { client } = session,
    task = useTask()
  const [job, setJob] = useState<RuntimeInstall>(),
    [message, setMessage] = useState('')
  const status = useQuery(session, 'runtime', (c) => c.call('runtime.status', undefined), client.has('runtime.status'))
  const progress = useQuery(
    session,
    job?.id ?? '',
    (c) => c.call('runtime.progress', { id: job!.id }),
    !!job?.id && client.has('runtime.progress'),
    900,
  )
  const current = progress.data ?? job,
    info = status.data
  const refresh = status.reload
  useEffect(() => {
    if (progress.data && progress.data.status !== 'running') {
      setJob(undefined)
      setMessage(progress.data.error || '组件准备已结束，请核对当前状态。')
      refresh()
    }
  }, [progress.data, refresh])
  function prepare(component: string) {
    void task.act(async () => {
      const result = await client.call('runtime.ensure', { component })
      if (result && 'id' in result && result.status === 'running') setJob(result)
      else refresh()
    })
  }
  return (
    <Modal
      title="网页采集组件"
      description="独立 HTTP 和动线回归不需要浏览器。首次采集前，可由 Work 准备测试工具和 Chromium。"
      onClose={close}
    >
      {!client.has('runtime.status') && <Notice>{client.missing()}</Notice>}
      {status.loading && <Spinner />}
      {info && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs">
              Playwright {info.playwright} · Node {info.node}
            </p>
            <Badge variant="secondary">{info.tools ? '工具已就绪' : '待准备'}</Badge>
            <IconButton icon={RefreshCw} label="检查采集组件" onClick={refresh} />
          </div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(info.browsers ?? {}).map(([k, ok]) => (
              <Badge key={k} variant="outline">
                {k} · {ok ? '可用' : '待准备'}
              </Badge>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {[
              ['tools', '准备测试工具'],
              ['chromium', '准备 Chromium'],
              ['chromium-headless-shell', '准备无头浏览器'],
            ].map(([key, label]) => (
              <Button
                key={key}
                size="toolbar"
                variant="outline"
                disabled={!!job || task.busy || !client.has('runtime.ensure')}
                onClick={() => prepare(key!)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
      )}
      {current && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Spinner />
          {current.stage} · {current.progress ?? 0}%
          <Button
            variant="outline"
            size="toolbar"
            disabled={!client.has('runtime.cancel')}
            onClick={() =>
              task.act(async () => {
                await client.call('runtime.cancel', { id: current.id })
                setJob(undefined)
                refresh()
              })
            }
          >
            取消准备
          </Button>
        </div>
      )}
      {message && <Notice>{message}</Notice>}
      <Notice error={task.error || status.error || progress.error} />
    </Modal>
  )
}
export function SourceEditor({
  row,
  edit,
  dirty,
  save,
  launch,
  environment,
  onSites,
  extra,
  setExtra,
}: {
  extra: string | undefined
  setExtra: (value: string | undefined) => void
  row: TestCase
  edit: (v: TestCase) => void
  dirty: boolean
  save: () => Promise<TestCase>
  launch: Launch
  environment: string
  onSites: () => void
}) {
  const session = useSession(),
    { client, lib, mutate, temporary } = session,
    task = useTask()
  const [view, setView] = useState<'steps' | 'data' | 'scope'>('steps'),
    [joint, setJoint] = useState(false),
    [setup, setSetup] = useState(false)
  const [raw, setRaw] = useState<string>(),
    [mode, setMode] = useState(''),
    [status, setStatus] = useState('')
  const [browser, setBrowser] = useState('headless')
  const originalSites = lib.flowSites.find((s) => s.caseID === row.id)?.sites ?? []
  const sites = extra ?? originalSites.join('\n')
  const origin = site(row.url),
    patch = (v: Partial<TestCase>) => {
      edit({ ...row, ...v })
      setStatus('')
    }
  const [model, setModel] = useState(lib.selected === 'env' ? '' : lib.selected || '')
  const hasAI = row.mode === 'ai' || (row.mode === 'yaml' && /\bai\w*\s*:/.test(row.yaml))
  const busy = task.busy || session.saving
  const enabled = !!lib.revision && (temporary || client.has('assets.save'))
  function submit(capture: boolean) {
    void task.act(async () => {
      validateCase(row)
      if (capture && extra !== undefined) throw Error('请先保存采集范围')
      const c = dirty || !row.id ? await save() : row
      setStatus(temporary ? '已暂存在当前页面' : '已保存网页来源')
      if (capture && client.visible)
        launch({ caseIDs: [c.id], browser, environmentID: environment, workers: Math.min(2, lib.limit) })
    })
  }
  function saveSites() {
    void task.act(async () => {
      if (!row.id || dirty) throw Error('请先保存来源用例')
      const values = sites
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
      if (values.length > 16 || values.some((s) => !site(s) || !/^https?:\/\/[^/?#*\s]+\/?$/i.test(s)))
        throw Error('每行填写一个完整站点，最多 16 个，不含路径或通配符')
      await mutate('api.sites', { sites: { caseID: row.id, projectID: row.projectID || '', origin, sites: values } })
      setExtra(undefined)
      setStatus('已更新采集范围，请重新采集。')
      onSites()
    })
  }
  function changeMode(value: string) {
    patch({ mode: value, steps: '', expected: '', script: '', egoScript: '', yaml: '' })
    setMode('')
  }
  return (
    <div className="min-w-0 space-y-4 pointer-fine:space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Globe2 className="size-4" />
          网页来源{(dirty || extra !== undefined) && <Badge variant="secondary">未保存</Badge>}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          <Button size="toolbar" variant="ghost-muted" onClick={() => setRaw('')}>
            <FileUp data-icon="inline-start" />
            导入来源
          </Button>
          <Button
            size="toolbar"
            variant="outline"
            disabled={!enabled || busy || (!dirty && !!row.id)}
            onClick={() => submit(false)}
          >
            <Save data-icon="inline-start" />
            {temporary ? '暂存来源' : '保存来源'}
          </Button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="来源名称" value={row.name} placeholder="例如，创建并查询订单" change={(name) => patch({ name })} />
        <Choice
          label="来源分组"
          value={row.projectID || ''}
          options={groupOptions(lib.projects)}
          change={(projectID) => patch({ projectID })}
        />
      </div>
      <TextField
        label="入口网址"
        variant="code"
        value={row.url}
        change={(url) => patch({ url })}
        placeholder="https://example.com/orders"
      />
      <Tabs
        label="来源设置"
        items={
          [
            ['steps', '网页操作'],
            ['data', '数据'],
            ['scope', '采集范围', originalSites.length],
          ] as const
        }
        value={view}
        change={setView}
      />
      {view === 'steps' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              size="sm"
              className="w-fit"
              label="操作方式"
              options={{ script: 'Playwright 脚本', ai: 'AI 步骤', yaml: 'Midscene YAML' }}
              value={row.mode}
              change={(v) => (row.script || row.steps || row.yaml || row.expected ? setMode(v) : changeMode(v))}
            />
            {row.mode === 'script' && (
              <Button size="toolbar" variant="outline" onClick={() => setJoint(true)}>
                <Braces data-icon="inline-start" />
                联合验证
              </Button>
            )}
            {lib.sharedSteps.some((s) => s.kind === (row.mode === 'script' ? 'script' : 'ai')) && (
              <SelectField
                className="w-fit max-w-52"
                size="xs"
                label="插入公共步骤"
                value=""
                placeholder="插入公共步骤"
                options={lib.sharedSteps
                  .filter((s) => s.kind === (row.mode === 'script' ? 'script' : 'ai'))
                  .map((s) => ({ value: s.id, label: s.name }))}
                change={(id) => {
                  const key = row.mode === 'script' ? 'script' : row.mode === 'ai' ? 'steps' : 'yaml'
                  patch({ [key]: (row[key] + '\n{{step:' + id + '}}').trim() })
                }}
              />
            )}
          </div>
          {row.mode === 'script' ? (
            <CodeField
              label="操作脚本"
              value={row.script}
              change={(script) => patch({ script })}
              rows={7}
              placeholder={'// Work 打开入口网址后执行\nawait page.getByRole("button", { name: "查询" }).click()'}
            />
          ) : row.mode === 'yaml' ? (
            <CodeField label="Midscene YAML" rows={7} value={row.yaml} change={(yaml) => patch({ yaml })} />
          ) : (
            <>
              <CodeField label="操作步骤" value={row.steps} change={(steps) => patch({ steps })} placeholder="每行一个操作" />
              <TextField label="预期结果" value={row.expected} change={(expected) => patch({ expected })} />
            </>
          )}
          {hasAI && (
            <div className="space-y-2">
              <Notice warning>AI 步骤会向测试模型发送截图与任务内容。请使用测试账号并核对费用。</Notice>
              <div className="flex flex-wrap items-center gap-2">
                <SelectField
                  className="max-w-64"
                  size="sm"
                  label="测试模型"
                  value={model}
                  change={setModel}
                  placeholder="选择模型"
                  options={(lib.providers ?? []).flatMap((p) =>
                    (p.models ?? []).map((m) => ({ value: p.id + ':' + m.id, label: p.name + ' / ' + m.id })),
                  )}
                />
                <Button
                  size="toolbar"
                  variant="outline"
                  disabled={!client.has('models.select') || busy}
                  onClick={() =>
                    task.act(async () => {
                      await mutate('models.select', { id: model })
                    })
                  }
                >
                  {model ? '使用模型' : '在 Work 配置模型'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
      {view === 'data' && <DataFields row={row} edit={edit} />}
      {view === 'scope' && (
        <div className="space-y-3">
          <p className="text-xs wrap-anywhere">入口站点 · {origin || '请先填写网址'}</p>
          <CodeField
            label="附加站点，每行一个"
            value={sites}
            change={(v) => setExtra(v === originalSites.join('\n') ? undefined : v)}
            placeholder="https://api.example.com"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="toolbar"
              variant="outline"
              disabled={busy || dirty || !row.id || !client.has('api.sites') || extra === undefined}
              onClick={saveSites}
            >
              <Check data-icon="inline-start" />
              保存采集范围
            </Button>
            <Button
              size="toolbar"
              variant="outline"
              disabled={busy || dirty || !row.id || !client.has('assets.login')}
              onClick={() =>
                task.act(async () => {
                  await mutate('assets.login', { id: row.id, action: row.hasLogin ? 'delete' : 'save' })
                  onSites()
                })
              }
            >
              <KeyRound data-icon="inline-start" />
              {row.hasLogin ? '解除网站账号' : '在 Work 绑定网站账号'}
            </Button>
          </div>
          <p className="text-muted-foreground text-xs leading-5">
            登录完成后才开始采集。附加站点变更后请重新运行。HTTP 动线使用独立认证。
          </p>
        </div>
      )}
      <p className="text-muted-foreground text-xs leading-5 wrap-anywhere">
        仅记录授权站点的 Fetch 与 XHR 方法、脱敏路径、查询键名、顺序、时间和状态。不会复制 Cookie、请求头、正文或参数值。
        {originalSites.length > 0 && '附加站点 · ' + originalSites.join('、')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="toolbar" variant="ghost-muted" onClick={() => setSetup(true)}>
          采集组件
          <ChevronDown data-icon="inline-end" />
        </Button>
        <SelectField
          className="w-fit"
          size="xs"
          label="采集浏览器"
          value={browser}
          change={setBrowser}
          options={{ headless: '无头 Chromium', headed: '显示浏览器' }}
        />
        <Button
          className="ml-auto"
          size="sm"
          disabled={busy || !enabled || temporary || !canRun(client)}
          onClick={() => submit(true)}
        >
          <MonitorPlay data-icon="inline-start" />
          {dirty ? '保存并预览采集' : '预览采集'}
        </Button>
      </div>
      {status && <Notice dismiss={() => setStatus('')}>{status}</Notice>}
      <Notice error={task.error} dismiss={() => task.setError('')} />
      {setup && <BrowserSetup close={() => setSetup(false)} />}
      {joint && (
        <JointCheck
          row={row}
          close={() => setJoint(false)}
          apply={(script) => {
            patch({ script })
            setJoint(false)
          }}
        />
      )}
      {mode && (
        <Confirm
          title="更改操作方式？"
          description="不同操作方式使用不同的脚本。切换会清空当前操作内容。"
          action="确认切换"
          onClose={() => setMode('')}
          onAccept={() => changeMode(mode)}
        />
      )}
      {raw !== undefined && (
        <Modal
          title="导入网页来源"
          description="仅填入网页用例的内容，替换当前草稿。不会复制登录授权、执行记录或原用例 ID。"
          onClose={() => setRaw(undefined)}
          footer={
            <Button
              size="sm"
              onClick={() =>
                task.act(async () => {
                  const c = importSource(raw, row.projectID || '')
                  edit(c)
                  setRaw(undefined)
                })
              }
            >
              载入为新草稿
            </Button>
          }
        >
          <CodeField
            label="网页用例 JSON"
            value={raw}
            change={setRaw}
            placeholder={'{"name":"查询订单","url":"https://example.com","mode":"script","script":"await page.title()"}'}
          />
          <Notice error={task.error} />
        </Modal>
      )}
    </div>
  )
}
