import { useMemo, useRef, useState } from 'react'
import { ClipboardCopy, Download, FileUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { SelectField } from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { useSession, useTask } from '../session.tsx'
import { parseBundle, subset, type Bundle } from '../domain/assets.ts'
import { byteLength, groupOptions, message } from '../domain/model.ts'
import { CodeField, Modal, Notice, Pager, Toggle, Verb } from './common.tsx'

export function CopyDialog({
  kind,
  title,
  description,
  text,
  onClose,
}: {
  kind: 'assets' | 'request' | 'report'
  title: string
  description: string
  text: string
  onClose: () => void
}) {
  const { client } = useSession(),
    task = useTask()
  const canSave = client.has('api.export')
  function save() {
    void task.act(async () => {
      setStatus('')
      const result = await client.call('api.export', { kind, text })
      setStatus(result.saved ? '已保存 JSON 文件。' : '已取消保存。')
    })
  }
  const ref = useRef<HTMLTextAreaElement>(null),
    [status, setStatus] = useState('')
  async function copy() {
    ref.current?.focus()
    ref.current?.select()
    try {
      await navigator.clipboard.writeText(text)
      setStatus('已复制')
    } catch {
      setStatus('已选中全部内容。请按 ⌘C 或 Ctrl+C 复制。')
    }
  }
  return (
    <Modal
      wide
      title={title}
      description={description}
      onClose={onClose}
      busy={task.busy}
      footer={
        <>
          <Button disabled={task.busy} variant="outline" size="sm" onClick={onClose}>
            关闭
          </Button>
          <Button disabled={task.busy} variant={canSave ? 'outline' : 'default'} onClick={copy} size="sm">
            <ClipboardCopy data-icon="inline-start" />
            复制全部
          </Button>
          {canSave && (
            <Button disabled={task.busy} size="sm" onClick={save}>
              <Download data-icon="inline-start" />
              保存 JSON
            </Button>
          )}
        </>
      }
    >
      <Notice error={task.error} />
      <Textarea
        ref={ref}
        variant="code"
        className="min-h-56 text-xs leading-5 md:text-xs"
        rows={14}
        aria-label="导出内容"
        readOnly
        spellCheck={false}
        value={text}
      />
      <p role="status" className="text-muted-foreground text-xs">
        {status}
      </p>
    </Modal>
  )
}
export function ImportAssets({ onClose, done }: { onClose: () => void; done: (count: number) => void }) {
  const { lib, mutate, temporary } = useSession(),
    task = useTask()
  const [text, setText] = useState(''),
    [bundle, setBundle] = useState<Bundle>(),
    [includeSuites, setIncludeSuites] = useState(false)
  const [ids, setIDs] = useState(new Set<string>()),
    [type, setType] = useState('all'),
    [offset, setOffset] = useState(0),
    [group, setGroup] = useState('*'),
    [revision, setRevision] = useState('')
  const rows = (bundle?.cases ?? []).filter(
    (c) => (type === 'all' || (c.mode === 'api') === (type === 'api')) && (group === '*' || c.projectID === group),
  )
  const count = rows.filter((r) => ids.has(r.id)).length
  const plan = useMemo(() => {
    if (!bundle || !ids.size) return {}
    try {
      return { data: subset(bundle, ids, includeSuites) }
    } catch (e) {
      return { error: message(e) }
    }
  }, [bundle, ids, includeSuites])
  const data = plan.data
  function preview() {
    void task.act(async () => {
      const parsed = parseBundle(text)
      setBundle(parsed)
      setIDs(new Set(parsed.cases.filter((c) => c.mode === 'api').map((c) => c.id)))
      setRevision(lib.revision)
      setGroup('*')
      setType('all')
      setOffset(0)
    })
  }
  function submit() {
    void task.act(async () => {
      if (!data) return
      const packed = JSON.stringify(data)
      if (byteLength(packed) > 8 * 1024 * 1024) throw Error('所选资产超过 8 MiB，请缩小范围')
      await mutate('assets.import', { text: packed, ids: data.cases.map((c) => c.id) }, revision)
      done(data.cases.length)
    })
  }
  function select(keys: string[], yes: boolean) {
    const next = new Set(ids)
    for (const id of keys)
      if (yes) next.add(id)
      else next.delete(id)
    setIDs(next)
  }
  return (
    <Modal
      title="导入 Test 资产副本"
      wide
      onClose={onClose}
      busy={task.busy}
      description="为选中的用例和依赖创建独立副本。保留原 Test 数据，跳过账号、密钥、授权、定时任务、历史和动线输入。"
      footer={
        <>
          <Button variant="outline" size="sm" disabled={task.busy} onClick={() => (bundle ? setBundle(undefined) : onClose())}>
            {bundle ? '上一步' : '取消'}
          </Button>
          <Button
            size="sm"
            disabled={task.busy || (!!bundle && (!data || revision !== lib.revision))}
            onClick={bundle ? submit : preview}
          >
            <FileUp data-icon="inline-start" />
            {bundle ? '导入 ' + ids.size + ' 个副本' : '预览副本'}
          </Button>
        </>
      }
    >
      {!bundle ? (
        <>
          <Input
            type="file"
            accept=".json,application/json"
            aria-label="选择 Test 资产 JSON"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file)
                void task.act(async () => {
                  if (file.size > 8 * 1024 * 1024) throw Error('文件不能超过 8 MiB')
                  setText(await file.text())
                })
            }}
          />
          <CodeField label="或粘贴 Test 资产 JSON" value={text} rows={9} change={setText} />
        </>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            <SelectField
              label="按类型选择"
              size="sm"
              options={{ all: '全部类型', api: '独立接口', web: '网页来源' }}
              value={type}
              change={(v) => {
                setType(v)
                setOffset(0)
              }}
            />
            <SelectField
              size="sm"
              label="按分组选择"
              value={group}
              options={[{ value: '*', label: '全部分组' }, ...groupOptions(bundle.projects)]}
              change={(v) => {
                setGroup(v)
                setOffset(0)
              }}
            />
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <Checkbox
              aria-label="选择筛选后的用例"
              checked={!count ? false : count === rows.length ? true : 'indeterminate'}
              onCheckedChange={(v) =>
                select(
                  rows.map((r) => r.id),
                  v === true,
                )
              }
            />
            选择筛选结果 · {rows.length}
          </div>
          <div className="scrollbar-sleek max-h-56 space-y-3 overflow-auto rounded-lg border p-3">
            {rows.slice(offset, offset + 40).map((c) => (
              <Toggle key={c.id} label={'导入 ' + c.name} checked={ids.has(c.id)} change={(yes) => select([c.id], yes)}>
                <Verb method={c.api?.method || c.mode} />　{c.name}
              </Toggle>
            ))}
          </div>
          <Pager total={rows.length} size={40} start={offset} change={setOffset} />
          {!!bundle.suites.length && (
            <Toggle label="包含关联的 HTTP 套件及其环境" checked={includeSuites} change={setIncludeSuites} />
          )}
          {data && (
            <p className="text-muted-foreground text-xs leading-5">
              依赖包含 {data.projects.length} 个分组、{data.datasets.length} 个数据集、{data.sharedSteps.length} 个公共步骤、
              {data.suites.length} 个套件和 {data.environments.length} 个环境。网页动线需要重新采集。
              {temporary ? '副本仅保留在本页。' : ''}
            </p>
          )}
          <Notice error={plan.error || (revision !== lib.revision ? '当前库已经更新，请重新预览。' : '')} />
        </>
      )}
      <Notice error={task.error} />
    </Modal>
  )
}
