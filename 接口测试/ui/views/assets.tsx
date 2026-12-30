import { useState } from 'react'
import { Database, Download, FolderOpen, Globe2, Layers, PackageOpen, Pencil, Plus, Trash2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { useSession, useTask } from '../session.tsx'
import { csvRows, rowCount, testRows } from '../domain/data.ts'
import { formatJSON } from '../domain/api.ts'
import { bundleFrom } from '../domain/assets.ts'
import { groupOptions, site } from '../domain/model.ts'
import type { SiteMapping } from '../domain/types.ts'
import { Blank, Choice, CodeField, IconButton, Modal, Notice, Section, Tabs, TextField } from '../parts/common.tsx'
import { CopyDialog, ImportAssets } from '../parts/transfer.tsx'

const names = { group: '分组', environment: '环境', dataset: '数据集', shared: '公共步骤' }
type Kind = keyof typeof names
type Editing = { kind: Kind; id: string; remove?: boolean }
export function AssetDialog({ editing, onClose, done }: { editing: Editing; onClose: () => void; done: (id: string) => void }) {
  const { lib, mutate } = useSession(),
    task = useTask()
  const { id, kind, remove } = editing
  const group = lib.projects.find((p) => p.id === id),
    env = lib.environments.find((p) => p.id === id),
    step = lib.sharedSteps.find((p) => p.id === id),
    dataset = lib.datasets.find((p) => p.id === id)
  const existing = { group, dataset, environment: env, shared: step }[kind]
  const [revision] = useState(lib.revision),
    [name, setName] = useState(existing?.name ?? ''),
    [parentID, setParent] = useState(group?.parentID ?? '')
  const [mappings, setMappings] = useState<SiteMapping[]>(env?.mappings ?? [{ from: '', to: '' }])
  const [data, setData] = useState(dataset?.data ?? step?.body ?? ''),
    [mode, setMode] = useState(step?.kind ?? 'script')
  function save() {
    void task.act(async () => {
      if (remove) {
        await mutate('assets.delete', { kind, id }, revision)
        done('')
        return
      }
      if (!name.trim()) throw Error('请填写名称')
      switch (kind) {
        case 'group':
          return done((await mutate('assets.group', { project: { id, name, parentID } }, revision)).id)
        case 'environment': {
          const clean = mappings.map((m) => ({ from: site(m.from), to: site(m.to) }))
          if (
            !clean.length ||
            mappings.some((m) => [m.from, m.to].some((v) => !site(v) || !/^https?:\/\/[^/?#\s]+\/?$/i.test(v.trim())))
          )
            throw Error('请填写完整站点，仅包含协议、域名与端口')
          if (new Set(clean.map((m) => m.from)).size !== clean.length) throw Error('同一环境内原站点不能重复')
          return done((await mutate('assets.environment', { environment: { id, name, mappings: clean } }, revision)).id)
        }
        case 'dataset':
          return done(
            (await mutate('assets.dataset', { dataset: { id, name, data: JSON.stringify(testRows(data)) } }, revision)).id,
          )
        case 'shared':
          if (!data.trim() || data.includes('{{step:')) throw Error('请填写独立步骤，不能嵌套引用')
          return done((await mutate('assets.shared', { shared: { id, name, body: data, kind: mode } }, revision)).id)
      }
    })
  }
  return (
    <Modal
      lightweight={kind === 'group' && !remove}
      title={(remove ? '移除' : id ? '编辑' : '新建') + names[kind]}
      onClose={onClose}
      busy={task.busy}
      description={
        remove
          ? '将从当前项目移除「' + name + '」。已有报告会保留。'
          : kind === 'environment'
            ? '为每个原站点指定测试站点。目标变更后需要核对认证和文件。'
            : kind === 'dataset'
              ? 'CSV 首行作为列名，转换后请核对 JSON 数据。'
              : kind === 'shared'
                ? '适用于网页采集来源。保存后可在操作脚本中引用。'
                : '分组只整理当前 Work 项目的用例。'
      }
      footer={
        <>
          <Button size="sm" variant="outline" disabled={task.busy} onClick={onClose}>
            取消
          </Button>
          <Button size="sm" disabled={task.busy} variant={remove ? 'destructive' : 'default'} onClick={save}>
            {remove ? '确认移除' : '保存' + names[kind]}
          </Button>
        </>
      }
    >
      {!remove && (
        <>
          <TextField label={names[kind] + '名称'} value={name} change={setName} />
          {kind === 'group' && (
            <Choice
              label="上级分组"
              value={parentID}
              options={groupOptions(
                lib.projects.filter((g) => !id || g.id !== id),
                '根目录',
              )}
              change={setParent}
            />
          )}
          {kind === 'environment' && (
            <>
              <div className="space-y-2">
                {mappings.map((m, i) => (
                  <div key={i} className="flex min-w-0 items-center gap-2">
                    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                      {(['from', 'to'] as const).map((k) => (
                        <Input
                          key={k}
                          variant="code"
                          placeholder={k === 'from' ? '原站点 https://…' : '目标站点 https://…'}
                          aria-label={(k === 'from' ? '原站点 ' : '目标站点 ') + (i + 1)}
                          value={m[k]}
                          onChange={(e) => setMappings(mappings.map((v, j) => (j === i ? { ...v, [k]: e.target.value } : v)))}
                        />
                      ))}
                    </div>
                    <IconButton
                      label={'移除映射 ' + (i + 1)}
                      disabled={mappings.length === 1}
                      icon={Trash2}
                      onClick={() => setMappings(mappings.filter((_, n) => n !== i))}
                    />
                  </div>
                ))}
              </div>
              <Button
                variant="outline"
                size="toolbar"
                className="w-fit"
                onClick={() => setMappings([...mappings, { from: '', to: '' }])}
              >
                <Plus data-icon="inline-start" />
                增加站点
              </Button>
            </>
          )}
          {kind === 'dataset' && (
            <>
              <CodeField label="JSON 数组或 CSV" rows={8} value={data} change={setData} />
              <Button
                size="toolbar"
                className="w-fit"
                variant="outline"
                onClick={() =>
                  task.act(async () => {
                    const s = JSON.stringify(csvRows(data))
                    testRows(s)
                    setData(formatJSON(s))
                  })
                }
              >
                将 CSV 转为 JSON
              </Button>
            </>
          )}
          {kind === 'shared' && (
            <>
              <Choice label="步骤类型" options={{ script: 'Playwright', ai: 'AI 步骤' }} value={mode} change={setMode} />
              <CodeField label="步骤内容" value={data} change={setData} />
            </>
          )}
        </>
      )}
      <Notice error={task.error} />
    </Modal>
  )
}
export function Assets() {
  const { lib, temporary, client } = useSession(),
    [kind, setKind] = useState<Kind>('group'),
    [editing, setEditing] = useState<Editing>()
  const [transfer, setTransfer] = useState<'import' | 'export'>(),
    [info, setInfo] = useState('')
  const rows = { group: lib.projects, environment: lib.environments, dataset: lib.datasets, shared: lib.sharedSteps }[kind]
  const Icon = { group: FolderOpen, environment: Globe2, dataset: Database, shared: Layers }[kind]
  const enabled =
    !!lib.revision &&
    (temporary || client.has(('assets.' + kind) as 'assets.group' | 'assets.environment' | 'assets.dataset' | 'assets.shared'))
  return (
    <div className="space-y-5">
      <Section
        title="项目资源"
        subtitle={temporary ? '仅在当前页面保留，关闭前可导出副本。' : '分组、环境和测试数据仅供当前项目使用。'}
      >
        <Button
          size="toolbar"
          variant="outline"
          disabled={!lib.revision || (!temporary && !client.has('assets.import'))}
          onClick={() => setTransfer('import')}
        >
          <Upload data-icon="inline-start" />
          导入副本
        </Button>
        <Button size="toolbar" variant="outline" disabled={!lib.cases.length} onClick={() => setTransfer('export')}>
          <Download data-icon="inline-start" />
          导出资产
        </Button>
      </Section>
      {info && <Notice dismiss={() => setInfo('')}>{info}</Notice>}
      <Tabs
        label="资源类型"
        items={
          [
            ['group', '分组', lib.projects.length],
            ['environment', '环境', lib.environments.length],
            ['dataset', '数据集', lib.datasets.length],
            ['shared', '公共步骤', lib.sharedSteps.length],
          ] as const
        }
        value={kind}
        change={setKind}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[13px] font-semibold">
          <Icon className="size-4" aria-hidden />
          {names[kind]}列表
        </h3>
        <Button size="toolbar" disabled={!enabled} onClick={() => setEditing({ kind, id: '' })}>
          <Plus data-icon="inline-start" />
          新建{names[kind]}
        </Button>
      </div>
      {rows.length ? (
        <div className="divide-y rounded-xl border px-3">
          {rows.map((row) => (
            <section key={row.id} className="flex min-w-0 items-center gap-1 py-3">
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="text-sm font-medium wrap-anywhere">{row.name}</h3>
                <p className="text-muted-foreground text-xs leading-5 wrap-anywhere">
                  {'parentID' in row
                    ? groupOptions(lib.projects, '根目录').find((o) => o.value === row.parentID)?.label
                    : 'data' in row
                      ? rowCount(row.data) + ' 行'
                      : 'mappings' in row
                        ? row.mappings.map((m) => m.from + ' → ' + m.to).join('、')
                        : '{{step:' + row.id + '}}'}
                </p>
              </div>
              {'kind' in row && <Badge variant="secondary">{row.kind}</Badge>}
              <IconButton
                label={'编辑 ' + row.name}
                icon={Pencil}
                disabled={!enabled}
                onClick={() => setEditing({ kind, id: row.id })}
              />
              <IconButton
                icon={Trash2}
                label={'移除 ' + row.name}
                disabled={!temporary && !client.has('assets.delete')}
                onClick={() => setEditing({ kind, id: row.id, remove: true })}
              />
            </section>
          ))}
        </div>
      ) : (
        <Blank icon={PackageOpen} title={'暂无' + names[kind]}>
          {
            {
              group: '按业务组织接口和网页来源。',
              environment: '将同一组接口映射到不同的测试站点。',
              dataset: '多条用例可以复用一份 CSV 或 JSON 数据。',
              shared: '把重复的网页操作保存为公共步骤。',
            }[kind]
          }
        </Blank>
      )}
      {editing && <AssetDialog editing={editing} done={() => setEditing(undefined)} onClose={() => setEditing(undefined)} />}
      {transfer === 'import' && (
        <ImportAssets
          onClose={() => setTransfer(undefined)}
          done={(n) => {
            setInfo('已导入 ' + n + ' 条用例副本')
            setTransfer(undefined)
          }}
        />
      )}
      {transfer === 'export' && (
        <CopyDialog
          kind="assets"
          title="导出项目资产"
          description="包含测试参数、脚本和数据集。请核对内容后保存为 JSON 文件。认证密钥、文件授权和运行记录不随资产导出。"
          text={JSON.stringify(bundleFrom(lib), null, 2)}
          onClose={() => setTransfer(undefined)}
        />
      )}
    </div>
  )
}
