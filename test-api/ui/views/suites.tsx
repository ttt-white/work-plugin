import { useState } from 'react'
import { Boxes, FolderOpen, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { useSession, useTask } from '../session.tsx'
import { apiPending } from '../domain/api.ts'
import { rowCount } from '../domain/data.ts'
import type { Suite } from '../domain/types.ts'
import {
  Blank,
  Choice,
  Confirm,
  IconButton,
  Modal,
  Notice,
  Pager,
  SearchBox,
  Section,
  Tabs,
  TextField,
  Toggle,
  Verb,
} from '../parts/common.tsx'
import { canRun, type Launch } from '../parts/runs.tsx'

function EditSuite({ initial, close }: { initial: Suite; close: () => void }) {
  const { lib, mutate } = useSession(),
    task = useTask()
  const [revision] = useState(lib.revision),
    [row, setRow] = useState(initial),
    [search, setSearch] = useState(''),
    [offset, setOffset] = useState(0)
  const list = lib.cases.filter((c) => (c.mode !== 'api') === !!row.flow),
    ids = new Set(row.caseIDs),
    shown = list.filter((c) => (c.name + ' ' + c.url).toLowerCase().includes(search.trim().toLowerCase()))
  const missing = row.caseIDs.filter((id) => !list.some((c) => c.id === id))
  const total = list.filter((c) => ids.has(c.id)).reduce((n, c) => n + rowCount(c.data), 0)
  const edit = (patch: Partial<Suite>) => setRow({ ...row, ...patch })
  function submit() {
    void task.act(async () => {
      if (!row.name.trim() || !ids.size) throw Error('请填写名称并至少选择一个成员')
      if (row.workers < 1 || row.workers > lib.limit || !Number.isInteger(row.workers))
        throw Error('并行数需在 1 至 ' + lib.limit + ' 之间')
      await mutate('assets.suite', { suite: row }, revision)
      close()
    })
  }
  return (
    <Modal
      wide
      title={row.id ? '编辑回归套件' : '新建回归套件'}
      description="独立接口与调用动线分别成套。接口套件只在手动确认后运行。"
      busy={task.busy}
      onClose={close}
      footer={
        <>
          <Button size="sm" variant="outline" disabled={task.busy} onClick={close}>
            取消
          </Button>
          <Button size="sm" disabled={task.busy || !!missing.length || !row.caseIDs.length} onClick={submit}>
            保存套件
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="套件名称" value={row.name} change={(name) => edit({ name })} />
        <Choice
          label="套件类型"
          disabled={!!row.id}
          options={{ api: '独立接口', flow: '调用动线' }}
          value={row.flow ? 'flow' : 'api'}
          change={(v) => {
            edit({ flow: v === 'flow', caseIDs: [] })
            setOffset(0)
          }}
        />
        <Choice
          label="默认环境"
          value={row.environmentID}
          options={[{ label: '用例原址', value: '' }, ...lib.environments.map((e) => ({ value: e.id, label: e.name }))]}
          change={(environmentID) => edit({ environmentID })}
        />
        <TextField
          label={'并行数 · 上限 ' + lib.limit}
          type="number"
          min={1}
          max={lib.limit}
          value={String(row.workers || '')}
          change={(v) => edit({ workers: Number(v) })}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground text-xs">
          已选 {ids.size} 个{row.flow ? '来源' : '接口'} · {total} {row.flow ? '条动线' : '行'}
        </span>
        <SearchBox
          label="搜索套件成员"
          value={search}
          change={(v) => {
            setSearch(v)
            setOffset(0)
          }}
        />
      </div>
      {row.flow && <Notice>按来源用例保存。运行时核对全部数据行的最新采集记录，缺失或过期时请先重新采集。</Notice>}
      {!!missing.length && (
        <Notice warning>
          有 {missing.length} 个成员已不存在。
          <Button variant="link" size="xs" onClick={() => edit({ caseIDs: row.caseIDs.filter((id) => !missing.includes(id)) })}>
            移除不可用成员
          </Button>
        </Notice>
      )}
      <div className="scrollbar-sleek max-h-64 min-w-0 divide-y overflow-y-auto rounded-lg border px-3">
        {shown.slice(offset, offset + 40).map((c) => (
          <div className="flex flex-wrap items-center justify-between gap-1 py-2.5" key={c.id}>
            <Toggle
              label={c.name}
              checked={ids.has(c.id)}
              change={(v) => edit({ caseIDs: v ? [...row.caseIDs, c.id] : row.caseIDs.filter((id) => id !== c.id) })}
            >
              <Verb method={c.api?.method || c.mode} />　{c.name}
            </Toggle>
            <span className="text-muted-foreground text-xs">
              {apiPending(c) ? '待补充 · ' : ''}
              {rowCount(c.data)} 行
            </span>
          </div>
        ))}
        {!shown.length && (
          <p className="text-muted-foreground p-4 text-center text-xs">
            {search ? '没有匹配的用例' : row.flow ? '请先在「调用动线」中新建网页来源' : '请先创建并保存独立接口'}
          </p>
        )}
      </div>
      <Pager start={offset} size={40} change={setOffset} total={shown.length} />
      <Notice error={task.error} />
    </Modal>
  )
}
export function Suites({ launch, environment }: { launch: Launch; environment: string }) {
  const { lib, temporary, client, mutate } = useSession(),
    task = useTask()
  const [editing, setEditing] = useState<Suite>(),
    [remove, setRemove] = useState<Suite>(),
    [kind, setKind] = useState<'all' | 'api' | 'flow'>('all')
  const list = lib.suites.filter((s) => s.browser === 'api' && (kind === 'all' || !!s.flow === (kind === 'flow')))
  function create() {
    setEditing({
      id: '',
      name: '',
      browser: 'api',
      workers: Math.min(2, lib.limit),
      environmentID: environment === 'original' ? '' : environment,
      caseIDs: [],
      flow: kind === 'flow',
    })
  }
  return (
    <div className="space-y-5">
      <Section title="回归套件" subtitle="按数据行批量执行。动线内部顺序调用，前序失败后跳过剩余请求。">
        <Button size="sm" onClick={create} disabled={!lib.revision || (!temporary && !client.has('assets.suite'))}>
          <Plus data-icon="inline-start" />
          新建套件
        </Button>
      </Section>
      <Tabs
        label="按套件类型筛选"
        value={kind}
        items={
          [
            ['all', '全部'],
            ['api', '独立接口'],
            ['flow', '调用动线'],
          ] as const
        }
        change={setKind}
      />
      <Notice error={task.error} />
      {list.length ? (
        <div className="divide-y rounded-xl border px-4">
          {list.map((s) => (
            <section key={s.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-4">
              <div className="flex min-w-0 flex-1 basis-48 items-start gap-3">
                <FolderOpen aria-hidden className="text-muted-foreground mt-1 size-4 shrink-0" />
                <div className="min-w-0 space-y-1.5">
                  <h3 className="flex flex-wrap items-center gap-2 font-semibold wrap-anywhere">
                    <span>{s.name}</span>
                    <Badge variant="secondary">{s.flow ? '调用动线' : '独立接口'}</Badge>
                  </h3>
                  <p className="text-muted-foreground text-xs wrap-anywhere">
                    {s.caseIDs.length} 个成员 · 并行 {s.workers} ·{' '}
                    {lib.environments.find((e) => e.id === s.environmentID)?.name || '用例原址'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                <IconButton label={'编辑 ' + s.name} icon={Pencil} onClick={() => setEditing(s)} />
                <IconButton label={'删除 ' + s.name} icon={Trash2} disabled={task.busy} onClick={() => setRemove(s)} />
                <Button
                  variant="outline"
                  size="toolbar"
                  disabled={temporary || !canRun(client)}
                  onClick={() => launch({ suiteID: s.id })}
                >
                  <Play data-icon="inline-start" />
                  运行套件
                </Button>
              </div>
            </section>
          ))}
        </div>
      ) : (
        <Blank icon={Boxes} title="暂无套件">
          把常用的接口或动线放进同一个套件，下次可直接核对运行范围。
        </Blank>
      )}
      {editing && <EditSuite initial={editing} close={() => setEditing(undefined)} />}
      {remove && (
        <Confirm
          title="删除套件？"
          description={'删除「' + remove.name + '」后，成员用例和运行记录仍会保留。'}
          action="删除套件"
          onClose={() => setRemove(undefined)}
          onAccept={() => {
            setRemove(undefined)
            void task.act(async () => {
              await mutate('assets.delete', { kind: 'suite', id: remove.id })
            })
          }}
        />
      )}
    </div>
  )
}
