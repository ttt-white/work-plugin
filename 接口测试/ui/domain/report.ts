import type { Event, Replay, Run, RunRow, APIStats } from './types.ts'
import { apiMethods } from './api.ts'
import { flowKey, statuses } from './model.ts'
import { readEvents, type Client } from './client.ts'

export function rowGroup(rows: RunRow[], row: RunRow) {
  if (!row.flow) return [row]
  const id = flowKey(row.flow.ref)
  return rows.filter((r) => r.flow && flowKey(r.flow.ref) === id).sort((a, b) => a.flow!.position - b.flow!.position)
}
export type TimelineItem = { row: RunRow; event: Event; stats?: APIStats; missing?: boolean }
export async function timeline(client: Client, run: Run, selected: RunRow) {
  const rows = rowGroup(run.rows, selected)
  const results: TimelineItem[] = []
  // Read only this sequence. Never start a run to manufacture missing evidence.
  for (const row of rows) {
    const replay = await readEvents(client, run.runId, row.rowId)
    const stats = row.status === 'skipped' ? undefined : replay.api
    if (!replay.items.length)
      results.push({
        row,
        event: { seq: 0, source: '', status: row.status, title: '未记录步骤', detail: replay.error },
        missing: true,
        stats,
      })
    else for (const event of replay.items) results.push({ row, event, stats })
  }
  return results
}
const categories = [
  'HTTP 状态',
  '超时',
  '网络异常',
  '响应过大',
  '请求配置',
  '接口认证',
  '接口断言',
  '接口契约',
  '变量绑定',
  '变量提取',
  '已停止',
  '脚本',
  '断言',
  '环境',
  '登录',
]
export const category = (row: RunRow) =>
  categories.includes(row.category) ? row.category : row.status === 'failed' ? '测试失败' : ''
export function analysisSummary(row: RunRow, api: boolean) {
  const title = api ? '接口' : '网页来源'
  const kind = category(row)
  return (
    (row.flow ? '调用动线第 ' + row.flow.position + ' 步' : title + '测试第 ' + (row.index + 1) + ' 行') +
    '未通过。' +
    (kind && kind !== '测试失败' ? '失败分类为' + kind + '。' : '') +
    '请根据当前摘要给出排查建议。'
  )
}
const hiddenField = /token|session|secret|password|authorization|cookie|auth|credential|signature|api[_-]?key|\d{10}/i
function rule(e: Event) {
  const match =
    /^(字段存在|字段值相等|字段类型|数值范围|字段长度|包含|正则匹配|响应头|提取业务字段) · ([\p{L}\p{N}_.[\]$-]{1,128})$/u.exec(
      e.title,
    )
  if (match && !hiddenField.test(match[2]!)) return match[0]
  if (e.title === 'OpenAPI 响应结构') {
    const failure = /^响应不符合契约 · (\$[\p{L}\p{N}_.[\]*-]{0,384}) · ([\w-]{1,48})$/u.exec(e.detail || '')
    return failure && !hiddenField.test(failure[1]!) ? e.title + ' · ' + failure[1] + ' · ' + failure[2] : e.title
  }
  if (/^响应耗时 < \d+ ms$/.test(e.title)) return e.title
  if (/^(HTTP 状态|状态码)/.test(e.title)) return 'HTTP 状态码'
  if (e.status === 'skipped') return '已跳过'
  return e.seq === 1 ? 'HTTP 请求' : '检查项'
}
const safeStatus = (value: string) => (Object.hasOwn(statuses, value) ? value : 'unknown')
function safeStats(stats?: APIStats) {
  if (!stats || !apiMethods.includes(stats.method)) return undefined
  // Do not export hostnames, paths containing literal business values, or URL queries.
  return { method: stats.method, status: stats.status || undefined, elapsed: stats.elapsed, bytes: stats.bytes }
}
export function summaryReport(run: Run, entries: Map<string, Replay>) {
  return {
    format: 'work.testing/report/1',
    started: run.started,
    duration: run.duration,
    status: safeStatus(run.status),
    total: run.total,
    rows: run.rows.map((r) => {
      const data = entries.get(r.rowId),
        api = r.mode === 'api' && r.status !== 'skipped'
      return {
        row: r.index + 1,
        position: r.flow?.position,
        status: safeStatus(r.status),
        duration: r.duration,
        category: category(r) || undefined,
        http: api ? safeStats(data?.api) : undefined,
        checks: api
          ? data?.items.map((e) => ({ seq: e.seq, rule: rule(e), status: safeStatus(e.status), duration: e.duration }))
          : undefined,
      }
    }),
  }
}
export async function exportReport(client: Client, run: Run) {
  const entries = new Map<string, Replay>()
  for (const r of run.rows) {
    if (r.mode === 'api' && r.status !== 'skipped') entries.set(r.rowId, await readEvents(client, run.runId, r.rowId))
  }
  return JSON.stringify(summaryReport(run, entries), null, 2)
}
