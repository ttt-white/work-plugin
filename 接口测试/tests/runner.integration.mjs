import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRunner } from '../runner/build.mjs'
import { openRunner, binary, orders, spec, until, makeScope } from './service.mjs'
import { newRequest, randomId, active } from '../ui/domain/model.ts'

before(() => {
  if (!process.env.API_LAB_PROGRAM) buildRunner(binary)
})
await import('./runner-extra.mjs')
const approval = { Approved: true }
const lib = 'testing.assets.list'
const expand = (input) => ({ debug: { case: input, dataRow: 1, environmentID: 'original', id: randomId(), previewKey: '' } })

test('本机 Go 服务 · 解析文档、单行调试、两行回归，报告不携带正文与请求值', async (t) => {
  const { call } = await openRunner(t),
    { base, log } = await orders(t)
  const start = await call(lib)
  const doc = await call('testing.api.document', { text: JSON.stringify(spec(base)) })
  assert.equal(doc.operations.length, 2)
  assert.equal(log.length, 0)
  const save = { apiImport: { projectID: '', baseURL: base, operations: doc.operations }, revision: start.revision }
  assert.ok((await call('testing.api.import', save)).approval)
  assert.equal((await call('testing.api.import', save, approval)).added, 2)
  const assets = await call(lib)
  assert.equal(assets.cases.length, 2)
  assert.equal((await call(lib, {}, { Scope: makeScope() })).cases.length, 0)
  assert.equal(log.length, 0)
  const row = assets.cases.find((c) => c.api.method === 'GET')
  assert.ok(row.api.contract)
  assert.ok(row.api.checkContract)
  row.data = '[{"id":1},{"id":2}]'
  row.api.dataDriven = true
  row.api.params[0].value = '{{data.id}}'
  row.api.params.push({ in: 'query', name: 'q', value: 'param-only-marker' })
  row.api.assertions.push({ kind: 'equals', path: 'data.state', value: '"paid"' })
  const input = expand(row)
  assert.ok((await call('testing.api.debug', input)).approval)
  assert.equal(log.length, 0)
  const j = await call('testing.api.debug', input, approval)
  const debug = await until(
    () => call('testing.jobs.get', j),
    (v) => v.status === 'done',
  )
  assert.ok(debug.result.body.includes('response-only-marker'))
  assert.equal(debug.result.error, '')
  assert.equal(log.length, 1)
  assert.equal((await call('testing.reports.list')).total, 0)
  await call('testing.assets.save', { case: row, revision: assets.revision }, approval)
  await assert.rejects(call('testing.assets.save', { case: row, revision: assets.revision }, approval), /更改|冲突|刷新/)
  const request = { caseIDs: [row.id], browser: 'api', workers: 2, environmentID: 'original' }
  const plan = await call('testing.runs.preview', { request })
  assert.equal(plan.total, 2)
  assert.equal(plan.writes, 0)
  const token = { previewId: plan.previewId, requestId: randomId() }
  assert.ok((await call('testing.runs.start', token)).approval)
  assert.equal(log.length, 1)
  const id = await call('testing.runs.start', token, approval)
  assert.ok(id.runId)
  const run = await until(
    () => call('testing.runs.get', id),
    (v) => !active(v.status),
  )
  assert.equal(run.counts.failed, 1)
  assert.equal(run.counts.passed, 1)
  assert.equal(log.length, 3)
  assert.deepEqual(await call('testing.runs.start', token, approval), id)
  assert.equal((await call('testing.runs.get', { requestId: token.requestId })).runId, id.runId)
  for (const r of run.rows) {
    const replay = await call('testing.replay.list', { ...id, rowId: r.rowId })
    assert.doesNotMatch(
      JSON.stringify({ run, replay }),
      /param-only-marker|response-only-marker|debug-only-marker|refunded|"paid"/,
    )
    assert.ok(replay.items.some((e) => e.title.includes('data.state')))
  }
  assert.equal((await call('testing.api.coverage', { id: '' })).find((c) => c.method === 'GET').last, 'failed')
  assert.equal(log.length, 3)
})

test('本机 Go 服务 · 重定向、超时、超大响应、取消均不重发', async (t) => {
  const { call } = await openRunner(t),
    { base, log } = await orders(t)
  for (const [url, status, kind] of [
    ['/redirect', 302, 'HTTP 状态'],
    ['/large', 200, '响应过大'],
    ['/slow', 0, '超时'],
  ]) {
    const c = newRequest()
    c.name = '边界'
    c.url = base + url
    if (url === '/slow') c.api.timeoutMs = 80
    const job = await call('testing.api.debug', expand(c), approval)
    const { result } = await until(
      () => call('testing.jobs.get', job),
      (v) => v.status === 'done',
    )
    assert.equal(result.stats.status, status)
    assert.equal(result.failureKind, kind)
  }
  const c = { ...newRequest(), name: '取消', url: base + '/slow' }
  const job = await call('testing.api.debug', expand(c), approval)
  await until(
    async () => log.length,
    (n) => n === 4,
  )
  assert.equal((await call('testing.jobs.cancel', job)).status, 'cancelled')
  assert.deepEqual(
    log.map((r) => r.url),
    ['/redirect', '/large', '/slow', '/slow'],
  )
})
