/** Shared Work testing contract. These shape examples never populate a user's library. */
import type { Library, Replay, Reports, Run } from '../../domain/types.ts'
import { newRequest, emptyLibrary } from '../../domain/model.ts'
export type {
  Library as Assets,
  CaseRevision,
  Dataset,
  SiteEnvironment,
  Suite,
  SharedStep,
  Project,
  TestCase,
  Reports,
  Run,
  RunRow,
  Replay,
  APIFlowRef,
  APIFlowSource,
  APIFlowStep,
} from '../../domain/types.ts'
export const assetContract = 'work.testing/assets/1'
export const reportContract = 'work.testing/reports/1'
const api = { ...newRequest('group-orders'), id: 'case-order', name: '订单查询', url: 'https://example.invalid/orders/{id}' }
api.api.params = [{ in: 'path', name: 'id', value: '{{data.id}}', required: true }]
api.api.assertions.push({ kind: 'exists', path: 'data.state', value: '' })
api.api.dataDriven = true
api.data = '[{"id":"1"},{"id":"2"}]'
const assets: Library = {
  ...emptyLibrary(),
  revision: 'sample-revision-1',
  limit: 2,
  projects: [{ id: 'group-orders', name: '订单', parentID: '' }],
  cases: [api],
}
const runId = 'sample-http-run',
  rowId = 'sample-http-row'
const ref = { caseID: 'source-orders', rowID: 'source-row-a', runID: 'source-batch-a' }
const row = {
  rowId,
  index: 0,
  baseId: 'case-order',
  mode: 'api',
  name: '创建订单',
  started: 1798462800000,
  duration: 70,
  status: 'failed',
  category: '变量提取',
  flow: { ref, position: 1 },
}
const summary = {
  runId,
  status: 'failed',
  name: '订单动线',
  browser: 'api',
  started: row.started,
  duration: 72,
  total: 2,
  counts: { failed: 1, skipped: 1 },
}
const detail: Run = {
  ...summary,
  firstFailed: 0,
  rows: [
    row,
    {
      rowId: 'sample-skipped',
      index: 1,
      baseId: 'case-lookup',
      mode: 'api',
      name: '查询订单',
      status: 'skipped',
      started: 0,
      duration: 0,
      category: '',
      flow: { ref, position: 2 },
    },
  ],
}
const list: Reports = { items: [summary], total: 1, used: 0, limit: 2 }
const events: Record<string, Replay> = {
  passed: {
    total: 2,
    items: [
      { seq: 1, title: 'GET /orders/{id}', source: 'http', duration: 48, status: 'passed' },
      { seq: 2, title: '字段存在 · data.state', status: 'passed', source: 'http' },
    ],
  },
  timeout: {
    total: 1,
    items: [{ seq: 1, title: 'GET /orders/{id}', source: 'http', status: 'failed', detail: '请求超时', duration: 30000 }],
  },
  extractFailed: {
    total: 2,
    items: [
      { seq: 1, title: 'POST /orders', source: 'http', duration: 70, status: 'passed' },
      { seq: 2, title: '变量提取 · data.id', source: 'http', detail: '未找到字段', status: 'failed' },
    ],
  },
  skipped: { total: 1, items: [{ seq: 1, title: '前序调用未通过，已跳过', source: 'http', status: 'skipped' }] },
  missing: { total: 0, items: [] },
}
export const assetSamples = {
  assets,
  save: { revision: assets.revision, case: api },
  list,
  detail,
  read: { runId, rowId },
  events,
  denied: { error: '当前项目未授权接口测试' },
  cancelled: { error: '用户已取消' },
  conflict: { error: '测试库已在其他页面更改' },
}
