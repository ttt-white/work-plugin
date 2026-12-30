import { useMemo, useState } from 'react'
import { ArrowLeft, FileJson2, FileSearch, Import } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Spinner } from '@/components/ui/spinner'
import { SelectField } from '@/components/ui/select'
import { useSession, useTask } from '../session.tsx'
import { groupOptions, site } from '../domain/model.ts'
import { documentLimit, inspectDocument, localDocument, normalizeDoc, selectedImport } from '../domain/document.ts'
import type { APIDocument, APIImportResult } from '../domain/types.ts'
import { Block, Choice, CodeField, Modal, Notice, Pager, SearchBox, Tabs, TextField, Toggle, Verb } from '../parts/common.tsx'

export function ImportDocument({
  group,
  onClose,
  done,
}: {
  group: string
  onClose: () => void
  done: (result: APIImportResult) => void
}) {
  const { client, lib, mutate, temporary } = useSession(),
    task = useTask()
  const [source, setSource] = useState<'text' | 'file' | 'url'>('text'),
    [text, setText] = useState(''),
    [url, setURL] = useState('')
  const [file, setFile] = useState<File>(),
    [doc, setDoc] = useState<APIDocument>(),
    [project, setProject] = useState(group),
    [base, setBase] = useState<string>()
  const [search, setSearch] = useState(''),
    [method, setMethod] = useState(''),
    [tag, setTag] = useState(''),
    [offset, setOffset] = useState(0),
    [sync, setSync] = useState(false)
  const [selection, setSelection] = useState<Set<number>>(),
    [detail, setDetail] = useState<number>(),
    [revision, setRevision] = useState('')
  const { rows, removed } = useMemo(
    () => (doc ? inspectDocument(doc, lib, project, base) : { rows: [], removed: [] }),
    [doc, lib, project, base],
  )
  const filtered = useMemo(() => {
    const terms = search.toLowerCase().trim().split(/\s+/)
    return rows.filter(
      ({ op }) =>
        (!method || op.request.method === method) &&
        (!tag || op.tag === tag) &&
        terms.every((t) => [op.name, op.path, op.request.method, op.tag].join(' ').toLowerCase().includes(t)),
    )
  }, [search, rows, tag, method])
  const active = (r: (typeof rows)[number]) => !r.blocked && (sync || !r.id)
  const picked = selection ?? new Set(rows.filter((r) => !r.id && !r.blocked).map((r) => r.index))
  const chosen = rows.filter((r) => active(r) && picked.has(r.index)),
    available = filtered.filter(active),
    selected = available.filter((r) => picked.has(r.index)).length
  const changed = revision !== lib.revision
  const size = 40,
    view = detail === undefined ? undefined : rows[detail]
  function select(indexes: number[], yes: boolean) {
    const next = new Set(picked)
    for (const i of indexes)
      if (yes) next.add(i)
      else next.delete(i)
    setSelection(next)
  }
  function preview() {
    void task.act(async () => {
      let raw = text
      if (source === 'file') {
        if (!file) throw Error('请选择一个 JSON 文档')
        if (file.size > 8 * 1024 * 1024) throw Error('文件不能超过 8 MiB')
        raw = await file.text()
      }
      if (source === 'url') {
        if (!site(url.trim()) || url.includes('#')) throw Error('请填写不含密码或锚点的 HTTP(S) 文档地址')
      } else documentLimit(raw)
      if (temporary && source === 'url') throw Error('在线读取需要连接 Work 测试服务')
      const data = temporary
        ? localDocument(raw)
        : normalizeDoc(await client.call('api.document', source === 'url' ? { source: url.trim() } : { text: raw }))
      setDoc(data)
      setBase(undefined)
      setSelection(undefined)
      setRevision(lib.revision)
      setOffset(0)
      setSearch('')
      setMethod('')
      setTag('')
      setSync(false)
    })
  }
  function submit() {
    if (!doc || changed) return
    void task.act(async () => {
      const apiImport = selectedImport(doc, project, base, rows, picked, sync)
      const result = await mutate('api.import', { apiImport }, revision)
      done(result)
    })
  }
  const blocked = !!doc && (!chosen.length || chosen.some((r) => !r.valid) || changed)
  return (
    <Modal
      title={doc ? '核对接口清单' : '导入接口文档'}
      wide={!!doc}
      busy={task.busy}
      onClose={onClose}
      description={
        doc
          ? '按第一个标签生成子分组。默认跳过重复项，未勾选的有效路径仅加入覆盖清单。'
          : '支持 OpenAPI 3.0–3.2 与 Swagger 2.0 的 JSON 文档。最多 8 MiB、5,000 个操作，仅解析内部引用。'
      }
      footer={
        <>
          {doc ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={task.busy}
              className="mr-auto"
              onClick={() => {
                setDoc(undefined)
                task.setError('')
              }}
            >
              <ArrowLeft data-icon="inline-start" />
              上一步
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={task.busy} onClick={onClose}>
              取消
            </Button>
          )}
          <Button
            size="sm"
            onClick={doc ? submit : preview}
            disabled={task.busy || blocked || (!doc && source === 'url' && temporary)}
          >
            {task.busy ? (
              <Spinner data-icon="inline-start" />
            ) : doc ? (
              <Import data-icon="inline-start" />
            ) : (
              <FileSearch data-icon="inline-start" />
            )}
            {doc ? '导入 ' + chosen.length + ' 项' : '预览文档'}
          </Button>
        </>
      }
    >
      {!doc ? (
        <>
          <Tabs
            compact
            label="文档来源"
            items={
              [
                ['text', '粘贴 JSON'],
                ['file', '本地文件'],
                ['url', '文档地址'],
              ] as const
            }
            value={source}
            change={(v) => {
              setSource(v)
              task.setError('')
            }}
          />
          {source === 'text' ? (
            <CodeField
              label="接口文档 JSON"
              rows={10}
              value={text}
              change={setText}
              placeholder={'{ "openapi": "3.0.3", "info": { … }, "paths": { … } }'}
            />
          ) : source === 'file' ? (
            <>
              <Input
                aria-label="选择文档文件"
                type="file"
                accept=".json,application/json"
                onChange={(e) => setFile(e.target.files?.[0])}
              />
              {file && <p className="text-muted-foreground text-xs wrap-anywhere">{file.name}</p>}
            </>
          ) : (
            <TextField
              label="返回 JSON 的文档地址"
              value={url}
              placeholder="https://api.example.com/openapi.json"
              change={setURL}
            />
          )}
          <p className="text-muted-foreground text-xs leading-5">
            {temporary
              ? '临时模式可整理请求模板。在线读取与响应契约校验需要连接 Work 测试服务。'
              : source === 'url'
                ? 'Work 确认后只读取一次文档，不调用其中列出的接口。'
                : '解析文档不会发送业务请求。'}
          </p>
        </>
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <FileJson2 aria-hidden className="size-4" />
            <strong className="min-w-0 wrap-anywhere">{doc.title || '未命名文档'}</strong>
            <Badge variant="secondary">{doc.version}</Badge>
            <span className="text-muted-foreground text-xs">{rows.length} 个操作</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-[2fr_3fr]">
            <Choice
              label="目标分组"
              value={project}
              change={(v) => {
                setProject(v)
                setSelection(undefined)
                setSync(false)
              }}
              options={groupOptions(lib.projects, '根目录')}
            />
            <TextField
              label="统一基础地址"
              value={base ?? doc.baseURL}
              placeholder="填写 HTTP(S) 地址"
              change={(v) => {
                setBase(v)
                setSelection(undefined)
                setSync(false)
              }}
            />
          </div>
          {doc.operations.some((o) => o.baseURL) && (
            <p className="text-muted-foreground text-xs">
              {base === undefined ? '使用各操作声明的地址。修改上方基础地址可统一覆盖。' : '将覆盖各操作的独立地址。'}
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_9rem]">
            <SearchBox
              label="搜索名称或路径"
              value={search}
              change={(v) => {
                setSearch(v)
                setOffset(0)
              }}
            />
            <SelectField
              label="按方法筛选"
              size="sm"
              value={method}
              change={(v) => {
                setMethod(v)
                setOffset(0)
              }}
              options={[
                { label: '全部方法', value: '' },
                ...[...new Set(rows.map((r) => r.op.request.method))].map((v) => ({ value: v, label: v })),
              ]}
            />
            <SelectField
              label="按标签筛选"
              size="sm"
              value={tag}
              change={(v) => {
                setTag(v)
                setOffset(0)
              }}
              options={[
                { value: '', label: '全部标签' },
                ...[...new Set(rows.map((r) => r.op.tag))].filter(Boolean).map((v) => ({ value: v, label: v })),
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
            <div className="flex items-center gap-2">
              <Checkbox
                aria-label="全选筛选结果"
                disabled={!available.length}
                checked={selected === 0 ? false : selected === available.length ? true : 'indeterminate'}
                onCheckedChange={(v) =>
                  select(
                    available.map((r) => r.index),
                    v === true,
                  )
                }
              />
              全选筛选结果 · {available.length}
            </div>
            <Toggle
              label="允许勾选已有用例更新契约"
              checked={sync}
              change={(v) => {
                setSync(v)
                if (!v)
                  select(
                    rows.filter((r) => r.id).map((r) => r.index),
                    false,
                  )
              }}
            />
          </div>
          <div className="scrollbar-sleek max-h-72 divide-y overflow-y-auto rounded-lg border">
            {filtered.slice(offset, offset + size).map((r) => (
              <div key={r.index} className="flex min-w-0 items-center gap-2 px-3 py-2 text-xs">
                <Checkbox
                  aria-label={'选择 ' + r.op.request.method + ' ' + r.op.path}
                  checked={active(r) && picked.has(r.index)}
                  disabled={!active(r)}
                  onCheckedChange={(v) => select([r.index], v === true)}
                />
                <Verb method={r.op.request.method} />
                <div className="min-w-0 flex-1">
                  <p className="font-mono wrap-anywhere">{r.op.path}</p>
                  <p className="text-muted-foreground mt-0.5 wrap-anywhere">
                    {[r.op.tag, r.op.name].filter(Boolean).join(' · ')}
                  </p>
                  <p className="text-status-warning-text text-[11px] leading-4 wrap-anywhere">
                    {r.op.issue || (!r.valid ? '请补充基础地址' : r.op.pending) || r.op.contractIssue}
                  </p>
                </div>
                <Button
                  size="xs"
                  variant="ghost-muted"
                  className="h-auto max-w-32 shrink px-1 text-left whitespace-normal"
                  aria-label={'查看差异 ' + r.op.path}
                  onClick={() => setDetail(r.index)}
                >
                  {r.tag}
                </Button>
              </div>
            ))}
            {!filtered.length && <p className="text-muted-foreground p-4 text-xs">没有匹配的接口</p>}
          </div>
          <Pager total={filtered.length} start={offset} size={size} change={setOffset} />
          <p className="text-muted-foreground text-xs leading-5">
            新增 {chosen.filter((r) => !r.id).length} · 更新 {chosen.filter((r) => r.id).length} · 待补充{' '}
            {chosen.filter((r) => r.op.pending).length}。
            {removed.length ? '文档中不再出现的 ' + removed.length + ' 个用例会保留。' : ''}已有的手填值、断言和认证会保留。
          </p>
          {changed && <Notice warning>测试库已变更，请返回上一步重新预览。</Notice>}
          {view && (
            <Modal title={view.op.name} description={view.tag} onClose={() => setDetail(undefined)}>
              <Block>
                {view.op.request.method} {view.url}
              </Block>
              {[lib.cases.find((c) => c.id === view.id)?.api, view.op.request].map(
                (a, i) =>
                  a && (
                    <div key={i} className="space-y-1.5">
                      <strong className="text-xs">{i ? '文档定义' : '已有用例'}</strong>
                      <Block>
                        {JSON.stringify(
                          {
                            必填参数: a.params.filter((p) => p.required).map((p) => p.name),
                            必填表单: a.form?.filter((p) => p.required).map((p) => p.name),
                            请求体必填: !!a.bodyRequired,
                            必填字段: a.requiredFields ?? [],
                            认证: a.auth,
                            响应契约: a.contract || '无',
                          },
                          null,
                          2,
                        )}
                      </Block>
                    </div>
                  ),
              )}
            </Modal>
          )}
        </>
      )}
      <Notice error={task.error} />
    </Modal>
  )
}
