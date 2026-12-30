import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronRight,
  Copy,
  Ellipsis,
  FileDown,
  FileUp,
  Folder,
  FolderPlus,
  History,
  Play,
  Plus,
  Save,
  Trash2,
  Undo2,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { SelectField } from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/class-names'
import { useQuery, useSession, useTask } from '../session.tsx'
import { apiPending } from '../domain/api.ts'
import { portable, validateCase, bundleFrom, subset } from '../domain/assets.ts'
import {
  clearUploads,
  destination,
  groupOptions,
  isRequest,
  newRequest,
  normalize,
  randomId,
  readyIssue,
  sampleRequest,
  when,
} from '../domain/model.ts'
import type { RequestCase, TestCase } from '../domain/types.ts'
import { Block, Confirm, IconButton, Modal, Notice, Pager, SearchBox, Verb } from '../parts/common.tsx'
import { CopyDialog } from '../parts/transfer.tsx'
import { RequestEditor } from '../parts/request-editor.tsx'
import { canRun, type Launch } from '../parts/runs.tsx'
import { AssetDialog } from './assets.tsx'
import { ImportDocument } from './import-document.tsx'

export function useRequests() {
  const session = useSession(),
    { lib, loading } = session
  const [base, setBase] = useState<RequestCase>(() => newRequest()),
    [row, setRow] = useState(base),
    [key, setKey] = useState(0)
  const [notice, tell] = useState(''),
    task = useTask()
  const [dialog, open] = useState<'import' | 'versions' | 'group' | 'delete' | 'compare' | 'export' | 'restore'>()
  const [discard, setDiscard] = useState<{ accept: () => void }>()
  const [filter, setFilter] = useState('*'),
    [search, setSearch] = useState('')
  const cases = useMemo(() => lib.cases.filter(isRequest), [lib.cases])
  const selected = cases.find((c) => c.id === row.id),
    dirty = row !== base && JSON.stringify(row) !== JSON.stringify(base)
  const conflict = !!(base.id && lib.revision && JSON.stringify(base) !== JSON.stringify(selected))
  const initial = useRef(true)
  function replace(c: RequestCase, draft = false) {
    initial.current = false
    setRow(c)
    setBase(draft ? newRequest(c.projectID) : c)
    setKey((n) => n + 1)
    tell('')
    task.setError('')
  }
  useEffect(() => {
    if (!initial.current || !lib.revision || loading) return
    initial.current = false
    if (!dirty && !row.id && cases[0]) {
      setBase(cases[0])
      setRow(cases[0])
      setKey((n) => n + 1)
    }
  }, [dirty, loading, lib.revision, row.id, cases])
  function edit(c: RequestCase) {
    initial.current = false
    tell('')
    task.setError('')
    setRow(c)
  }
  function guard(accept: () => void) {
    if (dirty) setDiscard({ accept })
    else accept()
  }
  function copy() {
    replace({ ...row, id: '', name: (row.name || '未命名请求') + ' 副本', api: clearUploads(row.api) }, true)
  }
  function pick(c?: RequestCase) {
    if (c && c.id === row.id) return
    guard(() => replace(c ?? newRequest(filter === '*' ? row.projectID : filter)))
  }
  return {
    session,
    base,
    row,
    key,
    notice,
    tell,
    task,
    dialog,
    open,
    discard,
    setDiscard,
    filter,
    setFilter,
    search,
    setSearch,
    cases,
    selected,
    dirty,
    conflict,
    replace,
    edit,
    guard,
    copy,
    pick,
  }
}
export type Requests = ReturnType<typeof useRequests>
export function Collection({ store, show }: { store: Requests; show: () => void }) {
  const {
    cases,
    filter,
    setFilter,
    search,
    setSearch,
    session: { lib, saving },
    pick,
    row,
    dirty,
    open,
  } = store
  const [offset, changeOffset] = useState(0)
  const list = useMemo(() => {
    const q = search.toLowerCase().trim().split(/\s+/)
    return cases.filter(
      (c) =>
        (filter === '*' || (c.projectID || '') === filter) &&
        q.every((word) => (c.name + ' ' + c.url + ' ' + c.api.method + ' ' + (c.tags || '')).toLowerCase().includes(word)),
    )
  }, [cases, filter, search])
  const groups = useMemo(() => groupOptions(lib.projects), [lib.projects])
  const size = 70,
    start = offset >= list.length ? 0 : offset
  const currentGroup = groups.find((g) => g.value === row.projectID)?.label || '未分组'
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2 pt-1" aria-label="接口用例列表">
      <div className="flex min-w-0 items-center gap-1 pl-1.5">
        <h2 className="text-muted-foreground mr-auto flex items-center gap-1.5 text-xs font-medium">
          接口用例<span className="tabular-nums">{cases.length}</span>
        </h2>
        <IconButton label="新建分组" icon={FolderPlus} disabled={!lib.revision || saving} onClick={() => open('group')} />
        <IconButton label="导入接口文档" icon={FileUp} onClick={() => open('import')} />
        <IconButton
          label="新建请求"
          icon={Plus}
          disabled={saving}
          onClick={() => {
            show()
            pick()
          }}
        />
      </div>
      <SearchBox
        value={search}
        change={(v) => {
          setSearch(v)
          changeOffset(0)
        }}
        label="搜索用例、方法或路径"
      />
      {lib.projects.length > 0 && (
        <SelectField
          size="xs"
          label="筛选分组"
          className="text-muted-foreground border-0 bg-transparent shadow-none dark:bg-transparent"
          options={[{ value: '*', label: '全部分组', icon: <Folder /> }, ...groups]}
          value={filter}
          change={(v) => {
            setFilter(v)
            changeOffset(0)
          }}
        />
      )}
      <div className="scrollbar-sleek min-h-0 flex-1 space-y-0.5 overflow-y-auto pb-2">
        {!row.id && (
          <Button
            variant="ghost"
            size="sm"
            className="bg-accent flex w-full min-w-0 justify-start gap-2 px-2 text-xs"
            onClick={show}
          >
            <Verb method={row.api.method} />
            <span className="min-w-0 truncate">{row.name || '未命名请求'}</span>
            {dirty && <span aria-label="未保存" className="bg-foreground size-1.5 shrink-0 rounded-full" />}
          </Button>
        )}
        {list.slice(start, start + size).map((c) => {
          const selected = c.id === row.id,
            pending = apiPending(c)
          return (
            <Button
              variant="ghost"
              className={cn(
                'h-auto w-full min-w-0 justify-start gap-2 px-2 py-2 text-left font-normal',
                selected && 'bg-accent font-medium',
              )}
              key={c.id}
              aria-pressed={selected}
              title={c.name + ' · ' + c.url + (pending ? ' · ' + pending : '')}
              onClick={() => {
                show()
                pick(c)
              }}
              disabled={saving}
            >
              <span className="w-10 shrink-0">
                <Verb method={c.api.method} />
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px]">{c.name}</span>
              {selected && dirty ? (
                <span aria-label="未保存" className="bg-foreground size-1.5 shrink-0 rounded-full" />
              ) : pending ? (
                <span className="text-status-warning-text text-[10px]">待补充</span>
              ) : null}
            </Button>
          )
        })}
        {!list.length && (!!cases.length || !dirty) && (
          <div className="text-muted-foreground space-y-2 px-2 py-4 text-xs leading-5">
            {cases.length ? '没有匹配的接口' : '可以手写第一个请求，或从接口文档批量建立用例。'}
            {!cases.length && (
              <div>
                <Button variant="outline" size="toolbar" className="w-full" onClick={() => open('import')}>
                  <FileUp data-icon="inline-start" />
                  导入 OpenAPI
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      <Pager size={size} total={list.length} start={start} change={changeOffset} />
      {row.id && (
        <p className="text-muted-foreground truncate px-2 text-[11px]" title={currentGroup}>
          当前分组 · {currentGroup}
        </p>
      )}
    </section>
  )
}
function snapshot(c: TestCase) {
  return JSON.stringify(portable(c), null, 2)
}
function Versions({ store }: { store: Requests }) {
  const { row, edit, session, open } = store
  const history = useQuery(session, row.id, async (client) =>
    session.temporary
      ? session.versions.current.filter((r) => r.case.id === row.id).reverse()
      : ((await client.call('assets.versions', { id: row.id })) ?? []),
  )
  const [version, setVersion] = useState(0),
    item = history.data?.[version]
  return (
    <Modal
      wide
      title="历史版本"
      description="选中的版本会替换当前编辑内容。核对后再次保存才会更新项目。"
      onClose={() => open(undefined)}
      footer={
        <Button
          size="sm"
          disabled={!item}
          onClick={() => {
            if (item) {
              const c = normalize(item.case)
              if (isRequest(c)) {
                edit({ ...c, api: clearUploads(c.api) })
                open(undefined)
              }
            }
          }}
        >
          载入为草稿
        </Button>
      }
    >
      <Notice error={history.error} retry={history.reload} />
      {history.loading ? (
        <Spinner />
      ) : item ? (
        <>
          <SelectField
            label="选择历史版本"
            value={String(version)}
            options={history.data!.map((r, i) => ({ value: String(i), label: when(r.at) + ' · ' + r.version.slice(0, 10) }))}
            change={(v) => setVersion(Number(v))}
          />
          <Block>{snapshot(item.case)}</Block>
        </>
      ) : (
        <p className="text-muted-foreground text-xs">暂无历史版本</p>
      )}
    </Modal>
  )
}
export function RequestDialogs({ store }: { store: Requests }) {
  const { row, session, open, dialog, replace, discard, setDiscard, selected, task, tell, guard, copy, edit } = store,
    { lib, mutate } = session
  const close = () => open(undefined)
  const [exportID] = useState(randomId)
  function exportText() {
    const data = bundleFrom(lib),
      draft = portable({ ...row, id: row.id || exportID, name: row.name || '未命名请求' })
    data.cases = [draft, ...data.cases.filter((c) => c.id !== draft.id)]
    try {
      return JSON.stringify(subset(data, new Set([draft.id]), false), null, 2)
    } catch {
      return JSON.stringify(draft, null, 2)
    }
  }
  return (
    <>
      {discard && (
        <Confirm
          title="放弃未保存的请求？"
          description="切换后，刚才编辑的内容会丢失。可以取消并先保存草稿。"
          onAccept={() => {
            setDiscard(undefined)
            discard.accept()
          }}
          onClose={() => setDiscard(undefined)}
        />
      )}
      {dialog === 'group' && (
        <AssetDialog
          editing={{ kind: 'group', id: '' }}
          onClose={close}
          done={(id) => {
            close()
            edit({ ...row, projectID: id })
            store.setFilter(id)
          }}
        />
      )}
      {dialog === 'import' && (
        <ImportDocument
          group={store.filter === '*' ? '' : store.filter}
          onClose={close}
          done={(result) => {
            close()
            store.setFilter('*')
            store.setSearch('')
            tell(
              '已新增 ' +
                result.added +
                ' 项，更新 ' +
                (result.updated || 0) +
                ' 项，跳过 ' +
                result.skipped +
                ' 项，待补充 ' +
                result.pending +
                ' 项。',
            )
            if (!store.dirty && result.firstID)
              void session.reload().then((next) => {
                const c = next?.cases.find((x) => x.id === result.firstID)
                if (c && isRequest(c)) {
                  replace(c)
                  tell(
                    '已新增 ' + result.added + ' 项，更新 ' + (result.updated || 0) + ' 项，待补充 ' + result.pending + ' 项。',
                  )
                }
              })
          }}
        />
      )}
      {dialog === 'versions' && <Versions store={store} />}
      {dialog === 'export' && (
        <CopyDialog
          kind="request"
          title="导出当前请求"
          description="包含当前编辑的测试数据，不含密钥或上传授权。请检查内容后再导出。"
          text={exportText()}
          onClose={close}
        />
      )}
      {dialog === 'restore' && (
        <Confirm
          title="撤销当前修改？"
          description="将恢复到开始编辑时的内容。"
          action="撤销修改"
          onClose={close}
          onAccept={() => {
            replace(store.base)
            close()
          }}
        />
      )}
      {dialog === 'delete' && (
        <Modal
          title="移除接口用例？"
          description="移除后原有运行报告会保留。请先确认没有套件依赖此用例。"
          onClose={close}
          busy={task.busy}
          footer={
            <>
              <Button variant="outline" size="sm" onClick={close} disabled={task.busy}>
                取消
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={task.busy}
                onClick={() =>
                  task.act(async () => {
                    await mutate('assets.delete', { kind: 'case', id: row.id })
                    close()
                    replace(newRequest(row.projectID))
                  })
                }
              >
                确认移除
              </Button>
            </>
          }
        >
          <p className="wrap-anywhere">{row.name}</p>
          <Notice error={task.error} />
        </Modal>
      )}
      {dialog === 'compare' && (
        <Modal
          title="核对项目版本"
          description="当前内容已保留。可以把编辑内容另存为副本，或载入项目中的最新版本。"
          wide
          onClose={close}
          footer={
            <>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  copy()
                  close()
                }}
              >
                另存为副本
              </Button>
              <Button
                size="sm"
                disabled={!selected}
                onClick={() => {
                  close()
                  guard(() => {
                    if (selected) replace(selected)
                  })
                }}
              >
                载入最新版本
              </Button>
            </>
          }
        >
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <section className="min-w-0 space-y-2">
              <strong>本页草稿</strong>
              <Block>{snapshot(row)}</Block>
            </section>
            <section className="min-w-0 space-y-2">
              <strong>项目当前版本</strong>
              <Block>{selected ? snapshot(selected) : '用例已被移除'}</Block>
            </section>
          </div>
        </Modal>
      )}
    </>
  )
}
export function RequestsView({ store, environment, launch }: { store: Requests; environment: string; launch: Launch }) {
  const { row, session, edit, replace, dirty, key, open, notice, tell, task, conflict } = store
  const { client, temporary, lib, saving, visible } = session
  const busy = task.busy || saving,
    canSave = !!lib.revision && (temporary || client.has('assets.save'))
  const issue = readyIssue(row) || (!destination(row.url, environment, lib.environments) ? '请检查运行环境' : '')
  function save(run = false) {
    if (busy || !canSave) return
    if (conflict) {
      open('compare')
      return
    }
    void task.act(async () => {
      validateCase(row)
      let current = row
      if (dirty || !row.id) {
        const saved = normalize(await session.mutate('assets.save', { case: row }, lib.revision))
        if (!isRequest(saved)) throw Error('没有收到有效的接口用例，请刷新测试库')
        current = saved
        replace(current)
        tell(temporary ? '已加入本页临时库，关闭页面前请导出资产。' : '已保存用例')
      }
      if (run && client.visible)
        launch({ caseIDs: [current.id], browser: 'api', environmentID: environment, workers: Math.min(session.lib.limit, 2) })
    })
  }
  const shortcut = useRef(save)
  shortcut.current = save
  useEffect(() => {
    if (!visible) return
    function onKey(e: KeyboardEvent) {
      if (
        !e.isComposing &&
        e.keyCode !== 229 &&
        (e.metaKey || e.ctrlKey) &&
        e.key.toLowerCase() === 's' &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault()
        shortcut.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible])
  return (
    <div className="min-w-0 space-y-5">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-52 items-center gap-2">
          <Input
            aria-label="用例名称"
            value={row.name}
            variant="identity"
            autoComplete="off"
            className="text-lg placeholder:text-foreground/65 focus-visible:ring-0 md:text-xl"
            placeholder="未命名请求"
            onChange={(e) => edit({ ...row, name: e.target.value })}
          />
          {dirty && (
            <Badge variant="secondary" className="font-normal">
              未保存
            </Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !canSave || (!dirty && !!row.id && !conflict)}
            title="保存用例 (⌘S / Ctrl+S)"
            onClick={() => save()}
          >
            {busy ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />}
            {temporary ? '暂存' : '保存'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !!issue || !row.name.trim() || !canRun(client) || !canSave || temporary}
            title={temporary || !canRun(client) ? client.missing() : issue || '正式执行所有数据行'}
            onClick={() => save(true)}
          >
            <Play data-icon="inline-start" />
            {dirty && !temporary ? '保存并运行' : '运行'}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost-muted" aria-label="更多用例操作">
                <Ellipsis data-icon="inline-start" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={store.copy}>
                <Copy />
                复制为新请求
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => open('export')}>
                <FileDown />
                导出请求
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!row.id || (!temporary && !client.has('assets.versions'))}
                onSelect={() => open('versions')}
              >
                <History />
                历史版本
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!dirty} onSelect={() => open('restore')}>
                <Undo2 />
                撤销修改
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                disabled={!row.id || (!temporary && !client.has('assets.delete'))}
                onSelect={() => open('delete')}
              >
                <Trash2 />
                移除用例
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <div className="text-muted-foreground -mt-3 flex min-w-0 items-center gap-1.5 text-xs">
        <Folder className="size-3.5 shrink-0" aria-hidden />
        <SelectField
          size="xs"
          className="w-fit max-w-56 min-w-0 border-none bg-transparent px-1 shadow-none dark:bg-transparent"
          label="所属分组"
          options={groupOptions(lib.projects)}
          value={row.projectID ?? ''}
          change={(projectID) => edit({ ...row, projectID })}
        />
        <ChevronRight className="size-3.5 shrink-0" aria-hidden />
        <span>HTTP 请求</span>
      </div>
      {conflict && (
        <Notice warning>
          此用例在其他页面中有变更。
          <Button size="xs" variant="link" onClick={() => open('compare')}>
            核对版本
          </Button>
        </Notice>
      )}
      {notice && <Notice dismiss={() => tell('')}>{notice}</Notice>}
      <Notice
        error={task.error}
        dismiss={() => task.setError('')}
        retry={task.error && /版本|冲突|刷新|更改/.test(task.error) ? () => void session.reload() : undefined}
      />
      <RequestEditor
        key={key}
        row={row}
        edit={edit}
        environment={environment}
        locked={busy}
        onSample={() =>
          store.guard(() => {
            replace(sampleRequest(row.projectID || ''), true)
            tell(
              temporary
                ? '示例含两行数据和两条断言。当前临时库仅供编辑。'
                : '先在插件源码目录运行 pnpm demo，或改成你的测试地址。示例中第二行会触发订单状态断言失败。',
            )
          })
        }
      />
    </div>
  )
}
