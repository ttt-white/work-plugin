import type { JSONValue, PanelAPI } from '../../src/sdk.ts'
import type { TestingOperations, Preview, Run, RunRow, Replay, Event, RunSummary } from './types.ts'
import { sendToHost, hostPacer } from './transport.ts'
import { active, message, randomId } from './model.ts'

export type Operation = keyof TestingOperations
export type Params<K extends Operation> = TestingOperations[K][0]
export type Result<K extends Operation> = TestingOperations[K][1]
export const upgrade = '当前 Work 或插件版本尚未接入接口测试服务。可先编辑草稿。运行需要带测试服务的 Work 和接入版插件。'
export const permission = '请在 Work 的插件详情中授权当前项目的接口测试，然后重新加载。'
export const disabled = '当前页面已隐藏，请返回后重试。'

/** Only the injected host bridge may contact a service. Approval, scope and native files are never panel parameters. */
export function createClient(api?: PanelAPI) {
  let visible = true,
    generation = 0
  const pace = hostPacer()
  function has(name: Operation) {
    return !!api?.host.has('testing.' + name)
  }
  const available = () => has('assets.list') || has('reports.list') || has('api.debug') || has('runs.preview')
  let connected = available()
  function missing() {
    return !api ? '请在 Work 中打开接口测试。此处仅可临时编辑草稿。' : connected ? permission : upgrade
  }
  async function call<K extends Operation>(name: K, input: Params<K>): Promise<Result<K>> {
    if (!visible) throw Error(disabled)
    if (!api || !has(name)) throw Error(missing())
    const key = generation
    const result = await sendToHost(api, name, input as JSONValue, () => visible && key === generation && has(name), pace)
    if (key !== generation || !has(name)) throw Error('授权或工作区发生变化，请重新核对。')
    if (result && typeof result === 'object' && 'approval' in result) throw Error('请使用带原生确认窗口的 Work 完成审阅。')
    return result as Result<K>
  }
  function subscribe(update: (visible: boolean, changed: boolean) => void) {
    if (!api) return () => {}
    const changes = api.on('host.methodsChanged', () => {
      generation++
      connected ||= available()
      update(visible, true)
    })
    const visibility = api.on('visibility.changed', (e) => {
      visible = e.visible
      update(visible, false)
    })
    return () => {
      generation++
      visible = false
      changes.dispose()
      visibility.dispose()
    }
  }
  return {
    call,
    has,
    api,
    missing,
    subscribe,
    get visible() {
      return visible
    },
    get generation() {
      return generation
    },
  }
}
export type Client = ReturnType<typeof createClient>

export type Ticket = { preview: Preview; requestId: string; generation: number }
export async function planRun(client: Client, request: Params<'runs.preview'>['request']): Promise<Ticket> {
  const preview = await client.call('runs.preview', { request })
  if (!preview?.previewId || !preview.plan?.cases?.length || !preview.total) throw Error('没有可运行的测试，请检查所选用例。')
  return { preview, requestId: randomId(), generation: client.generation }
}
export async function startRun(client: Client, ticket: Ticket) {
  const { requestId, preview, generation } = ticket
  if (generation !== client.generation) throw Error('授权已变化，请重新预览。')
  try {
    const result = await client.call('runs.start', { requestId, previewId: preview.previewId })
    if (!result?.runId) throw Error('未收到批次编号')
    return result.runId
  } catch (error) {
    // A lost reply can follow a successful write. Query the original id, never resubmit it.
    if (
      !/timeout|timed out|超时|未收到批次编号|断开|失去连接|connection lost/i.test(message(error)) ||
      generation !== client.generation
    )
      throw error
    try {
      const run = await client.call('runs.get', { requestId, size: 1 })
      if (run.runId) return run.runId
    } catch {
      /* inconclusive */
    }
    throw Error('暂时无法确认结果。请先在运行报告中核对，避免重复写入。')
  }
}
export function combineEvents(before: Event[], after: Event[]) {
  const bySeq = new Map<number, Event>()
  for (const e of [...before, ...after]) if (Number.isInteger(e.seq) && e.seq > 0) bySeq.set(e.seq, e)
  return [...bySeq.values()].sort((x, y) => x.seq - y.seq)
}
export async function readEvents(client: Client, runId: string, rowId: string): Promise<Replay> {
  const page = await client.call('replay.list', { runId, rowId, cursor: 0, size: 200 })
  let items = combineEvents([], page.items ?? []),
    cursor = page.items?.length ?? 0
  while (cursor < page.total) {
    if (!cursor) throw Error('本行证据不完整，请刷新后重试')
    const chunk = await client.call('replay.list', { runId, rowId, cursor, size: 200 })
    if (!chunk.items?.length) throw Error('回放记录有变动，请刷新后重试')
    items = combineEvents(items, chunk.items)
    cursor += chunk.items.length
  }
  return { ...page, items }
}
export async function readRun(client: Client, runId: string): Promise<Run> {
  const run = await client.call('runs.get', { runId, size: 200, cursor: 0 })
  const rows: RunRow[] = [...(run.rows ?? [])]
  while (rows.length < run.total) {
    const page = await client.call('runs.get', { runId, size: 200, cursor: rows.length })
    if (!page.rows?.length || page.rows[0]?.index !== rows.length) throw Error('执行行有变动，请刷新后重试')
    rows.push(...page.rows)
  }
  return { ...run, rows }
}
export const doneCount = (r: RunSummary) =>
  Math.min(
    r.total,
    Object.entries(r.counts ?? {}).reduce((n, [status, count]) => n + (active(status) ? 0 : count), 0),
  )
