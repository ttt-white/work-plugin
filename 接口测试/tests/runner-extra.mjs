import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { openRunner, orders, until, makeScope } from './service.mjs'
import { newRequest, randomId, active, emptyLibrary, sampleRequest } from '../ui/domain/model.ts'
import { bundleFrom, parseBundle, subset } from '../ui/domain/assets.ts'
const lib = 'testing.assets.list',
  approval = { Approved: true }
const getCase = (base, path = '/orders/1') => ({ ...newRequest(), name: '验证订单', url: base + path })
const debug = (c) => ({ debug: { case: c, id: randomId(), dataRow: 1, environmentID: 'original' } })
const jobs = 'testing.jobs.get',
  send = 'testing.api.debug'

test('备份缺少依赖时写入零条，确认后生成独立副本，重复导入不会串项目或覆盖', async (t) => {
  const { call } = await openRunner(t),
    { base, log } = await orders(t)
  const state = await call(lib)
  const row = sampleRequest('group')
  row.id = 'source-id'
  row.url = base + '/orders/{id}'
  row.hasLogin = true
  row.datasetID = 'data'
  const library = {
    ...emptyLibrary(),
    cases: [row],
    projects: [{ id: 'group', name: '订单', parentID: '' }],
    datasets: [{ id: 'data', name: '测试行', data: row.data }],
    suites: [{ browser: 'api', name: '订单回归', id: 'suite', workers: 1, caseIDs: [row.id], environmentID: '' }],
  }
  const before = JSON.stringify({ ...library, token: 'private-marker', history: ['private-marker'] })
  const backup = subset(parseBundle(JSON.stringify(bundleFrom(library))), new Set([row.id]), true)
  const request = { text: JSON.stringify({ ...backup, datasets: [] }), revision: state.revision, ids: [row.id] }
  await assert.rejects(call('testing.assets.import', request, approval), /缺失|数据集/)
  assert.deepEqual(await call(lib), state)
  request.text = JSON.stringify(backup)
  assert.ok((await call('testing.assets.import', request)).approval)
  assert.deepEqual(await call(lib), state)
  assert.equal((await call('testing.assets.import', request, approval)).cases, 1)
  const one = await call(lib)
  assert.equal(one.cases.length, 1)
  assert.notEqual(one.cases[0].id, row.id)
  assert.equal(one.cases[0].datasetID, one.datasets[0].id)
  assert.equal(one.suites[0].caseIDs[0], one.cases[0].id)
  assert.ok(!one.cases[0].hasLogin)
  assert.equal((await call('testing.reports.list')).total, 0)
  await assert.rejects(call('testing.assets.import', request, approval), /更改|刷新/)
  assert.equal((await call('testing.assets.import', { ...request, revision: one.revision }, approval)).cases, 1)
  const two = await call(lib)
  assert.equal(two.cases.length, 2)
  assert.equal(new Set(two.cases.map((c) => c.id)).size, 2)
  assert.equal(new Set(two.datasets.map((c) => c.id)).size, 2)
  assert.equal(new Set(two.suites.map((c) => c.id)).size, 2)
  assert.deepEqual((await call(lib, {}, { Scope: makeScope() })).cases, [])
  assert.equal(log.length, 0)
  assert.equal(JSON.stringify({ ...library, token: 'private-marker', history: ['private-marker'] }), before)
})
test('批准与实际地址和请求内容绑定，目标变化必须重新预览', async (t) => {
  const { call } = await openRunner(t),
    { base, log } = await orders(t),
    other = await orders(t)
  const input = debug(getCase(base))
  const { approval: review } = await call(send, input)
  assert.ok(review.previewKey)
  input.debug.previewKey = review.previewKey
  input.debug.case.url = other.base + '/orders/2'
  await assert.rejects(call(send, input, approval), /变化|预览/)
  input.debug.case.url = base + '/orders/1'
  input.debug.case.api.params = [{ in: 'query', name: 'extra', value: 'different' }]
  await assert.rejects(call(send, input, approval), /变化|预览/)
  assert.deepEqual(log, [])
  assert.deepEqual(other.log, [])
  const fresh = await call(send, debug(input.debug.case), approval)
  await until(
    () => call(jobs, fresh),
    (p) => p.status === 'done',
  )
  assert.equal(log.length, 1)
})
test('上传授权只适用于同一站点和未变更的文件，确认前后都核对', async (t) => {
  const { call, home } = await openRunner(t),
    { base, log } = await orders(t),
    other = await orders(t)
  const path = join(home, 'test-only.txt')
  writeFileSync(path, 'fixture-original')
  const grant = () => call('testing.api.file', { origin: base }, { Approved: true, File: path })
  const upload = await grant()
  assert.deepEqual(Object.keys(upload).sort(), ['bytes', 'id', 'name'])
  assert.equal(upload.name, 'test-only.txt')
  const c = getCase(base, '/upload')
  Object.assign(c.api, {
    method: 'POST',
    bodyKind: 'multipart',
    form: [{ name: 'document', required: true, value: '', file: true, upload }],
  })
  await assert.rejects(call(send, debug({ ...c, url: other.base + '/upload' })), /文件|站点/)
  const input = debug(c)
  input.debug.previewKey = (await call(send, input)).approval.previewKey
  writeFileSync(path, 'fixture-replaced')
  await assert.rejects(call(send, input, approval), /文件|站点/)
  assert.deepEqual(log, [])
  assert.deepEqual(other.log, [])
  c.api.form[0].upload = await grant()
  const job = await call(send, debug(c), approval)
  const { result } = await until(
    () => call(jobs, job),
    (p) => p.status === 'done',
  )
  assert.equal(result.stats.status, 200)
  assert.equal(log.length, 1)
  assert.match(log[0].body, /fixture-replaced/)
  assert.doesNotMatch(log[0].body, /fixture-original/)
})
test('两个并行名额已满时排队取消，释放一个会话不影响另一个，撤权使旧预览失效', async (t) => {
  const { call } = await openRunner(t),
    { base, log } = await orders(t)
  const c = getCase(base, '/slow')
  const frameA = makeScope(),
    frameB = makeScope(),
    frameC = makeScope()
  const job = (frame) => call(send, debug(c), { Approved: true, Frame: frame })
  const a = await job(frameA),
    b = await job(frameB),
    queued = await job(frameC)
  await until(
    async () => log.length,
    (n) => n === 2,
  )
  assert.equal((await call('testing.reports.list')).used, 2)
  assert.equal((await call('testing.jobs.cancel', queued, { Frame: frameC })).status, 'cancelled')
  await assert.rejects(call(jobs, b, { Frame: frameA }))
  await call('internal.detach', {}, { Frame: frameA })
  await assert.rejects(call(jobs, a, { Frame: frameA }))
  assert.equal(
    (
      await until(
        () => call(jobs, b, { Frame: frameB }),
        (p) => p.status === 'done',
      )
    ).result.stats.status,
    200,
  )
  assert.equal(log.length, 2)
  const item = await call('testing.assets.save', { case: c, revision: (await call(lib)).revision }, approval)
  const plan = await call('testing.runs.preview', { request: { caseIDs: [item.id], browser: 'api', workers: 1 } })
  await call('internal.revoke')
  await assert.rejects(call('testing.runs.start', { previewId: plan.previewId, requestId: randomId() }, approval), /失效/)
  assert.equal(log.length, 2)
})
test('正式批次保留环境和母用例名，磁盘执行历史不含调试响应或查询值', async (t) => {
  const { call, home } = await openRunner(t),
    { base, log } = await orders(t)
  const save = async (method, values) =>
    call('testing.assets.' + method, { ...values, revision: (await call(lib)).revision }, approval)
  const env = await save('environment', {
    environment: { name: '验收环境', id: '', mappings: [{ from: new URL(sampleRequest('').url).origin, to: base }] },
  })
  const row = sampleRequest('')
  row.api.params.push({ in: 'query', name: 'order', value: 'request-only-marker' })
  const c = await save('save', { case: row })
  const input = debug(c)
  input.debug.environmentID = env.id
  const out = await call(send, input, approval)
  assert.ok(
    (
      await until(
        () => call(jobs, out),
        (p) => p.status === 'done',
      )
    ).result.body.includes('response-only-marker'),
  )
  const preview = await call('testing.runs.preview', {
    request: { caseIDs: [c.id], environmentID: env.id, browser: 'api', workers: 2 },
  })
  const id = await call('testing.runs.start', { previewId: preview.previewId, requestId: randomId() }, approval)
  const result = await until(
    () => call('testing.runs.get', id),
    (v) => !active(v.status),
  )
  assert.equal(result.environmentID, env.id)
  assert.equal(result.name, row.name)
  assert.equal(log.length, 3)
  const files = readdirSync(home, { recursive: true }).filter((f) => f.includes('/runs/') && statSync(join(home, f)).isFile())
  assert.ok(files.length)
  for (const path of files)
    assert.doesNotMatch(readFileSync(join(home, path), 'utf8'), /response-only-marker|debug-only-marker|request-only-marker/)
})

test('最近通过按实际站点和数据行匹配，查看报告和预览清理不发请求', async (t) => {
  const { call } = await openRunner(t),
    { base, log } = await orders(t),
    other = await orders(t)
  const save = async (row) => call('testing.assets.save', { case: row, revision: (await call(lib)).revision }, approval)
  const c = await save(getCase(base))
  async function run() {
    const { previewId } = await call('testing.runs.preview', { request: { caseIDs: [c.id], browser: 'api', workers: 1 } })
    const id = await call('testing.runs.start', { previewId, requestId: randomId() }, approval)
    return until(
      () => call('testing.runs.get', id),
      (r) => !active(r.status),
    )
  }
  const pass = await run()
  assert.equal(pass.status, 'passed')
  c.api.assertions.push({ kind: 'equals', path: 'data.state', value: '"unpaid"' })
  await save(c)
  const fail = await run()
  assert.equal(fail.status, 'failed')
  const compare = (runId) => call('testing.reports.diagnose', { runId })
  const finding = (await compare(fail.runId))[0]
  assert.equal(finding.lastPassedId, pass.runId)
  assert.equal(finding.failure, '接口断言')
  assert.equal(finding.changed, true)
  c.url = other.base + '/orders/1'
  await save(c)
  const moved = await run()
  assert.equal((await compare(moved.runId))[0].lastPassedId, '')
  const summary = await call('testing.reports.recordings', { action: 'preview' })
  assert.equal(summary.usage.eligible, 0)
  assert.equal(log.length, 2)
  assert.equal(other.log.length, 1)
})
