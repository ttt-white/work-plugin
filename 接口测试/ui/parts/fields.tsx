import { useState, type ReactNode } from 'react'
import { Braces, FileUp, KeyRound, Plus, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SelectField } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/class-names'
import { useQuery, useSession, useTask } from '../session.tsx'
import { bytes, dataIssue, message } from '../domain/model.ts'
import { formatJSON } from '../domain/api.ts'
import { csvRows, rowCount, testRows } from '../domain/data.ts'
import type { APIAssertion, APIFormField, APIParam, APIRequest, TestCase } from '../domain/types.ts'
import { Block, Choice, CodeField, Confirm, IconButton, Modal, Notice, TextField, Toggle } from './common.tsx'

export type Fields = { api: APIRequest; patch: (value: Partial<APIRequest>) => void }
function changeAt<T>(rows: T[], index: number, patch: Partial<T>) {
  return rows.map((item, i) => (i === index ? { ...item, ...patch } : item))
}
function Add({ label, add }: { label: string; add: () => void }) {
  return (
    <Button variant="ghost-muted" size="toolbar" className="-ml-1 w-fit" onClick={add}>
      <Plus data-icon="inline-start" />
      {label}
    </Button>
  )
}
function Row({
  label,
  remove,
  children,
  enabled,
  enable,
  locked,
}: {
  label: string
  remove?: () => void
  children: ReactNode
  enabled?: boolean
  enable?: (value: boolean) => void
  locked?: boolean
}) {
  return (
    <div className="flex min-w-0 items-center gap-2 border-b border-border/60 py-2 last:border-0">
      {enable && (
        <Checkbox aria-label={'启用' + label} checked={enabled} disabled={locked} onCheckedChange={(v) => enable(v === true)} />
      )}
      <div
        className={cn('grid min-w-0 flex-1 grid-cols-1 items-center gap-2 @lg:grid-cols-2', enabled === false && 'opacity-60')}
      >
        {children}
      </div>
      {remove ? (
        <IconButton label={'移除' + label} icon={Trash2} onClick={remove} />
      ) : (
        <span className="text-muted-foreground w-7 text-center text-[11px]">必填</span>
      )}
    </div>
  )
}
export function Parameters({ api, patch, headers, fixed }: { headers: boolean; fixed: boolean } & Fields) {
  const items = api.params,
    add = (place: string) => patch({ params: [...items, { in: place, name: '', value: '' }] })
  const update = (i: number, v: Partial<APIParam>) => patch({ params: changeAt(items, i, v) })
  function list(place: string, kind: string) {
    const path = place === 'path'
    const fields = items.map((p, i) => ({ p, i })).filter((x) => x.p.in === place)
    if (path && !fields.length) return null
    return (
      <section className="min-w-0">
        <div className="text-muted-foreground mb-1 flex items-center justify-between gap-2 text-xs">
          <h3 className="font-medium">
            {kind} <span className="font-mono opacity-75">{place === 'query' ? 'Query' : path ? 'Path' : 'Headers'}</span>
          </h3>
          {!path && <Add label={'添加' + kind} add={() => add(place)} />}
        </div>
        {fields.map(({ p, i }, n) => {
          const id = kind + ' ' + (n + 1),
            lock = path || !!(fixed && p.required)
          return (
            <Row
              key={i}
              label={id}
              locked={lock}
              enabled={!p.disabled}
              enable={(v) => update(i, { disabled: !v })}
              remove={lock ? undefined : () => patch({ params: items.filter((_, j) => i !== j) })}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Input
                  aria-label={id + ' 名称'}
                  readOnly={lock}
                  variant="code"
                  className="h-8"
                  value={p.name}
                  placeholder="名称"
                  onChange={(e) => update(i, { name: e.target.value })}
                />
                {p.required && !lock && (
                  <Badge variant="secondary" className="rounded-md text-[11px]">
                    必填
                  </Badge>
                )}
              </div>
              <Input
                variant="code"
                className="h-8"
                aria-label={id + ' 值'}
                value={p.value}
                placeholder={p.required ? '填写必填值' : '值'}
                onChange={(e) => update(i, { value: e.target.value })}
              />
            </Row>
          )
        })}
        {!fields.length && (
          <p className="text-muted-foreground bg-muted/35 mt-2 rounded-lg border border-dashed px-3 py-4 text-xs leading-5">
            {headers
              ? '可添加 Accept 等请求头。密钥请在「认证」中配置。'
              : '在地址中输入 {id} 自动生成路径参数。查询参数可以重名。'}
          </p>
        )}
      </section>
    )
  }
  return (
    <div className="@container space-y-4 pointer-fine:space-y-3">
      {headers ? (
        list('header', '请求头')
      ) : (
        <>
          {list('path', '路径参数')}
          {list('query', '查询参数')}
        </>
      )}
    </div>
  )
}

export function Body({ api, patch, origin }: Fields & { origin: string }) {
  const form = api.form ?? [],
    kind = api.bodyKind || 'json',
    multi = kind === 'multipart'
  const [switchTo, setSwitchTo] = useState('')
  const { client } = useSession(),
    task = useTask()
  function change(value: string) {
    patch({
      bodyKind: value,
      body: '',
      form: value === 'json' ? [] : form.map((f) => (value === 'multipart' ? f : { ...f, file: false, upload: undefined })),
    })
    setSwitchTo('')
  }
  function choose(value: string) {
    if (
      (kind === 'json' && api.body.trim()) ||
      (value === 'json' && form.length) ||
      (value === 'form' && form.some((p) => p.file))
    )
      setSwitchTo(value)
    else change(value)
  }
  function edit(i: number, v: Partial<APIFormField>) {
    patch({ form: changeAt(form, i, v) })
  }
  return (
    <div className="@container space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SelectField
          label="请求体格式"
          value={kind}
          change={choose}
          size="sm"
          className="max-w-52"
          options={{ json: 'JSON', form: 'URL 编码表单', multipart: 'multipart/form-data' }}
        />
        {api.bodyRequired && <Badge variant="secondary">必填</Badge>}
        {kind === 'json' ? (
          <Button variant="ghost-muted" size="toolbar" onClick={() => patch({ body: formatJSON(api.body) })} disabled={!api.body}>
            <Braces data-icon="inline-start" />
            格式化
          </Button>
        ) : (
          <Add label="添加字段" add={() => patch({ form: [...form, { name: '', value: '' }] })} />
        )}
      </div>
      {kind === 'json' ? (
        <>
          <CodeField
            label="JSON 正文"
            rows={7}
            value={api.body}
            change={(body) => patch({ body })}
            placeholder={'{\n  "orderId": "{{data.id}}"\n}'}
          />
          <p className="text-muted-foreground text-xs wrap-anywhere">
            {bytes(new TextEncoder().encode(api.body).length)} / 2 MiB
            {api.requiredFields?.length ? ' · 必填 ' + api.requiredFields.join('、') : ''}
          </p>
        </>
      ) : (
        <div>
          {form.map((p, i) => {
            const id = '表单字段 ' + (i + 1)
            return (
              <Row
                key={i}
                label={id}
                enabled={!p.disabled}
                enable={(v) => edit(i, { disabled: !v })}
                remove={() => patch({ form: form.filter((_, j) => j !== i) })}
              >
                <div className="flex items-center gap-2">
                  <Input
                    className="h-8"
                    variant="code"
                    value={p.name}
                    aria-label={id + ' 名称'}
                    placeholder={p.required ? '必填名称' : '名称'}
                    onChange={(e) => edit(i, { name: e.target.value })}
                  />
                  {multi && (
                    <SelectField
                      label={id + ' 类型'}
                      value={p.file ? 'file' : 'text'}
                      size="xs"
                      className="w-20 shrink-0"
                      options={{ text: '文本', file: '文件' }}
                      change={(v) => edit(i, { file: v === 'file', value: '', upload: undefined })}
                    />
                  )}
                </div>
                {p.file ? (
                  <div className="flex min-w-0 items-center gap-1">
                    <Button
                      size="toolbar"
                      variant="outline"
                      className="min-w-0 shrink"
                      disabled={!origin || task.busy || !client.has('api.file')}
                      onClick={() =>
                        task.act(async () => {
                          const upload = await client.call('api.file', { origin })
                          if (upload?.id) edit(i, { upload })
                        })
                      }
                    >
                      <FileUp data-icon="inline-start" />
                      <span className="truncate">{p.upload ? p.upload.name + ' · ' + bytes(p.upload.bytes) : '选择文件'}</span>
                    </Button>
                    {p.upload && <IconButton label="解除文件" icon={X} onClick={() => edit(i, { upload: undefined })} />}
                  </div>
                ) : (
                  <Input
                    variant="code"
                    className="h-8"
                    value={p.value}
                    placeholder={p.required ? '必填值' : '值'}
                    aria-label={id + ' 值'}
                    onChange={(e) => edit(i, { value: e.target.value })}
                  />
                )}
              </Row>
            )
          })}
          <p className="text-muted-foreground mt-3 text-xs leading-5">
            Content-Type 自动生成。
            {multi &&
              (!client.has('api.file')
                ? client.missing()
                : origin
                  ? '文件仅授权到 ' + origin + '，合计最多 10 MiB。文件有变动时请重新选择。'
                  : '请先填写有效地址。')}
          </p>
        </div>
      )}
      <Notice error={task.error} />
      {switchTo && (
        <Confirm
          title="切换请求体格式？"
          description="不兼容的正文或文件选择将被清除。"
          action="切换格式"
          onClose={() => setSwitchTo('')}
          onAccept={() => change(switchTo)}
        />
      )}
    </div>
  )
}
export function Auth({ api, patch, origin, projectID }: Fields & { origin: string; projectID: string }) {
  const session = useSession(),
    { client } = session,
    task = useTask()
  const secret = { origin, projectID, auth: api.auth, authHeader: api.authHeader }
  const enabled = !!origin && (api.auth === 'bearer' || (api.auth === 'apiKey' && !!api.authHeader.trim()))
  const result = useQuery(
    session,
    JSON.stringify(secret),
    (c) => c.call('api.secret', { action: 'status', secret }),
    enabled && client.has('api.secret'),
  )
  const update = (action: 'save' | 'delete') =>
    task.act(async () => {
      await client.call('api.secret', { action, secret })
      result.reload()
    })
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Choice
          label="认证方式"
          value={api.auth}
          options={[
            ...(api.auth === 'pending' ? [{ value: 'pending', label: '待确认' }] : []),
            { value: 'none', label: '无需认证' },
            { value: 'bearer', label: 'Bearer Token' },
            { value: 'apiKey', label: 'API Key' },
          ]}
          change={(auth) => patch({ auth, authHeader: auth === 'apiKey' ? 'X-API-Key' : '' })}
        />
        {api.auth === 'apiKey' && (
          <TextField label="API Key 请求头名称" value={api.authHeader} change={(authHeader) => patch({ authHeader })} />
        )}
      </div>
      {enabled && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground wrap-anywhere">
            {origin} · {result.data ? '已配置' : result.loading ? '正在检查' : result.data === false ? '未配置' : '状态未知'}
          </span>
          <Button
            variant="outline"
            size="toolbar"
            disabled={task.busy || !client.has('api.secret')}
            onClick={() => update('save')}
          >
            <KeyRound data-icon="inline-start" />
            {result.data ? '替换密钥' : '在 Work 配置密钥'}
          </Button>
          {result.data && (
            <Button size="toolbar" variant="ghost" disabled={task.busy} onClick={() => update('delete')}>
              移除密钥
            </Button>
          )}
        </div>
      )}
      <p className="text-muted-foreground text-xs leading-5">
        密钥由 Work 按分组、目标站点和认证方式保管。请勿把密钥写进地址、参数、请求体或数据集。
        {api.auth !== 'none' && !origin ? '请先填写请求地址。' : ''}
      </p>
      <Notice error={task.error || result.error} />
      {enabled && !client.has('api.secret') && <Notice>{client.missing()}</Notice>}
    </div>
  )
}
export const rules: Record<string, string> = {
  status: '状态码',
  exists: '字段存在',
  equals: '字段等于',
  type: '字段类型',
  length: '字段长度',
  contains: '包含',
  range: '数值范围',
  matches: '正则匹配',
  header: '响应头',
  time: '耗时小于',
}
const examples: Record<string, string> = {
  status: '200,201 或 2xx',
  time: '毫秒',
  range: '[0,100]',
  equals: '"paid" 或 0',
  length: '长度',
  header: '预期值',
  matches: 'Go 正则表达式',
  contains: '文本或数组元素',
}
const defaults: Record<string, string> = { status: '2xx', type: 'string', time: '1000' }
export function Assertions({ api, patch }: Fields) {
  const list = api.assertions
  const edit = (i: number, v: Partial<APIAssertion>) => patch({ assertions: changeAt(list, i, v) })
  return (
    <div className="@container space-y-2">
      {list.map((a, i) => {
        const id = '断言 ' + (i + 1)
        return (
          <Row
            key={i}
            label={id}
            enabled={!a.disabled}
            enable={(v) => edit(i, { disabled: !v })}
            remove={() => patch({ assertions: list.filter((_, j) => j !== i) })}
          >
            <div className="flex min-w-0 flex-wrap gap-2">
              <SelectField
                size="sm"
                label={id + ' 规则'}
                className="min-w-32 flex-1"
                value={a.kind}
                options={rules}
                change={(kind) =>
                  edit(i, { kind, path: ['time', 'status'].includes(kind) ? '' : a.path, value: defaults[kind] ?? '' })
                }
              />
              {!['time', 'status'].includes(a.kind) && (
                <Input
                  aria-label={id + ' 路径'}
                  variant="code"
                  className="h-8 min-w-24 flex-1"
                  placeholder={a.kind === 'header' ? 'Content-Type' : 'data.state'}
                  value={a.path}
                  onChange={(e) => edit(i, { path: e.target.value })}
                />
              )}
            </div>
            {a.kind === 'type' ? (
              <SelectField
                size="sm"
                label={id + ' 类型'}
                options={['string', 'number', 'boolean', 'array', 'object', 'null'].map((value) => ({ label: value, value }))}
                value={a.value}
                change={(value) => edit(i, { value })}
              />
            ) : (
              a.kind !== 'exists' && (
                <Input
                  aria-label={id + ' 预期值'}
                  className="h-8"
                  variant="code"
                  placeholder={examples[a.kind]}
                  value={a.value}
                  onChange={(e) => edit(i, { value: e.target.value })}
                />
              )
            )}
          </Row>
        )
      })}
      <Add label="添加断言" add={() => patch({ assertions: [...list, { kind: 'equals', path: '', value: '' }] })} />
      {api.contract && (
        <div className="mt-3 space-y-2 border-t pt-3">
          <Toggle
            label="检查文档中的响应契约"
            checked={!!api.checkContract}
            change={(checkContract) => patch({ checkContract })}
          />
          <Block className="max-h-40">{formatJSON(api.contract)}</Block>
        </div>
      )}
      <p className="text-muted-foreground text-xs leading-5">
        字段路径支持 data.items[0].id，根节点用 $ 表示。等值断言会区分字符串与数字。
      </p>
    </div>
  )
}
export function Extracts({ api, patch }: Fields) {
  const extracts = api.extracts ?? []
  return (
    <div className="@container space-y-2">
      <p className="text-muted-foreground text-xs leading-5">
        从 JSON 响应中读取业务字段。下游使用完整值 <code>{'{{flow.orderId}}'}</code>，仅本次动线、数据行和同一站点可用。
      </p>
      {extracts.map((x, i) => (
        <Row key={i} label={'提取 ' + (i + 1)} remove={() => patch({ extracts: extracts.filter((_, j) => i !== j) })}>
          <Input
            placeholder="data.id"
            aria-label={'提取路径 ' + (i + 1)}
            variant="code"
            className="h-8"
            value={x.path}
            onChange={(e) => patch({ extracts: changeAt(extracts, i, { path: e.target.value }) })}
          />
          <Input
            placeholder="orderId"
            aria-label={'变量名 ' + (i + 1)}
            variant="code"
            className="h-8"
            value={x.name}
            onChange={(e) => patch({ extracts: changeAt(extracts, i, { name: e.target.value }) })}
          />
        </Row>
      ))}
      <Add label="添加提取" add={() => patch({ extracts: [...extracts, { name: '', path: '' }] })} />
    </div>
  )
}
export function DataFields({ row, edit }: { row: TestCase; edit: (v: TestCase) => void }) {
  const { lib } = useSession(),
    [csv, setCSV] = useState<string>(),
    [error, setError] = useState('')
  const [editingData, setEditingData] = useState(false)
  const enabled = row.api ? !!row.api.dataDriven : editingData || !!row.data
  const [drop, setDrop] = useState(false)
  function update(data: string, datasetID = '', on = true) {
    setEditingData(on)
    edit({ ...row, data, datasetID, ...(row.api ? { api: { ...row.api, dataDriven: on } } : {}) })
  }
  function convert() {
    try {
      const data = JSON.stringify(csvRows(csv ?? ''))
      testRows(data)
      update(formatJSON(data))
      setCSV(undefined)
    } catch (e) {
      setError(message(e))
    }
  }
  const count = rowCount(row.data)
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Switch
          aria-label="数据驱动"
          checked={enabled}
          onCheckedChange={(v) => (v ? update('[\n  {"id":""}\n]') : setDrop(true))}
        />
        数据驱动{enabled && <Badge variant="secondary">{count} 行</Badge>}
        {enabled && (
          <Button
            variant="outline"
            size="toolbar"
            className="ml-auto"
            onClick={() => {
              setCSV('')
              setError('')
            }}
          >
            粘贴 CSV
          </Button>
        )}
      </div>
      {enabled && (
        <>
          <SelectField
            label="选择数据集"
            size="sm"
            value={row.datasetID || ''}
            options={[{ value: '', label: '当前用例数据' }, ...lib.datasets.map((d) => ({ value: d.id, label: d.name }))]}
            change={(id) => update(lib.datasets.find((d) => d.id === id)?.data ?? row.data ?? '', id)}
          />
          <CodeField
            label="JSON 数据行"
            rows={6}
            value={row.data ?? ''}
            readOnly={!!row.datasetID}
            change={(data) => update(data)}
          />
          <Notice error={dataIssue(row)} />
        </>
      )}
      <p className="text-muted-foreground text-xs leading-5">
        {row.api ? (
          <>
            在路径、查询参数、表单或 JSON 值中使用 <code>{'{{data.id}}'}</code>。调试只发选中行，正式批次执行全部数据行。
          </>
        ) : (
          '每行单独采集，Playwright 脚本中使用 data.id 读取当前数据。'
        )}{' '}
        数据会随用例保存。
      </p>
      {drop && (
        <Confirm
          title="关闭数据驱动？"
          description="当前用例的数据和关联将被移除，项目中的数据集会保留。"
          action="确认关闭"
          onAccept={() => {
            update('', '', false)
            setDrop(false)
          }}
          onClose={() => setDrop(false)}
        />
      )}
      {csv !== undefined && (
        <Modal
          title="从 CSV 导入数据"
          description="首行作为列名。转换后替换当前草稿中的数据，每列按文本读取。"
          onClose={() => setCSV(undefined)}
          footer={
            <Button size="sm" onClick={convert}>
              转换并填入
            </Button>
          }
        >
          <CodeField label="CSV 内容" placeholder={'id,state\n1001,paid'} value={csv} change={setCSV} />
          <Notice error={error} />
        </Modal>
      )}
    </div>
  )
}
