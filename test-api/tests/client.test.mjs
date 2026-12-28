import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient, planRun, startRun, readRun, combineEvents, doneCount } from '../ui/domain/client.ts'
import { analysisSummary, exportReport, timeline } from '../ui/domain/report.ts'
import { sendToHost } from '../ui/domain/transport.ts'
import { assetSamples as samples } from '../ui/shared/contracts/assets.ts'

function host(call) {
  const handlers = new Map(),
    names = new Set(['runs.preview', 'runs.start', 'runs.get', 'replay.list', 'assets.list'])
  const log = []
  const api = {
    api: { minor: 7 },
    host: {
      has: (k) => names.has(k.slice(8)),
      call: async (k, input) => {
        log.push({ op: k.slice(8), input })
        return call(k.slice(8), input)
      },
    },
    on(key, fn) {
      handlers.set(key, fn)
      return { dispose: () => handlers.delete(key) }
    },
  }
  const client = createClient(api),
    close = client.subscribe(() => {})
  return { client, names, handlers, log, close }
}
const preview = { previewId: 'one-plan', plan: { cases: [{}] }, total: 1 }
test('启动回复超时只查询一次原请求号，拒绝不会查询或重发', async () => {
  for (const fault of ['响应超时', '已取消', '连接断开']) {
    const { client, log, close } = host((op) => {
      if (op === 'runs.preview') return preview
      if (op === 'runs.start') throw Error(fault)
      return { runId: 'existing' }
    })
    const ticket = await planRun(client, { caseIDs: ['c'] })
    if (fault === '已取消') await assert.rejects(startRun(client, ticket), /已取消/)
    else {
      assert.equal(await startRun(client, ticket), 'existing')
      assert.deepEqual(log[2].input, { requestId: log[1].input.requestId, size: 1 })
    }
    assert.deepEqual(
      log.map((x) => x.op),
      ['runs.preview', 'runs.start', ...(fault === '已取消' ? [] : ['runs.get'])],
    )
    close()
  }
  const { client, log } = host((op) => {
    if (op === 'runs.preview') return preview
    throw Error('timeout')
  })
  await assert.rejects(startRun(client, await planRun(client, {})), /避免重复写入/)
  assert.equal(log.length, 3)
})
test('隐藏后暂停读取，撤权使待确认批次和迟到结果失效', async () => {
  const delay = Promise.withResolvers()
  const { client, log, handlers, names, close } = host((op) => (op === 'runs.preview' ? preview : delay.promise))
  const ticket = await planRun(client, {})
  handlers.get('visibility.changed')({ visible: false })
  await assert.rejects(client.call('assets.list'), /隐藏/)
  handlers.get('visibility.changed')({ visible: true })
  const pending = client.call('assets.list')
  await new Promise((r) => setImmediate(r))
  names.delete('assets.list')
  handlers.get('host.methodsChanged')()
  delay.resolve(samples.assets)
  await assert.rejects(pending, /变化/)
  await assert.rejects(startRun(client, ticket), /授权/)
  assert.deepEqual(
    log.map((x) => x.op),
    ['runs.preview', 'assets.list'],
  )
  close()
  assert.equal(handlers.size, 0)
})
test('沙箱不接收未完成的原生审阅，不可自行批准', async () => {
  const { client } = host(() => ({ approval: { title: 'review' } }))
  await assert.rejects(client.call('runs.start', {}), /原生确认/)
  await assert.rejects(createClient().call('runs.start', {}), /Work/)
})
test('大段中文以 UTF-8 字节分块，单次不超过 128 KiB，最后仅使用引用', async () => {
  const value = { text: '订单😀'.repeat(160000) },
    raw = Buffer.from(JSON.stringify(value)),
    pieces = []
  let offset = 0
  const api = {
    host: {
      has: () => true,
      call: async (method, p) => {
        assert.ok(Buffer.byteLength(JSON.stringify({ method, p })) < 128 * 1024)
        if (method === 'testing.payload.append') {
          assert.equal(p.offset, offset)
          assert.equal(p.total, raw.length)
          assert.equal(p.method, 'testing.api.document')
          const b = Buffer.from(p.chunk, 'base64')
          pieces.push(b)
          offset += b.length
          return { id: 'ref' }
        }
        assert.equal(method, 'testing.api.document')
        assert.deepEqual(p, { payloadId: 'ref' })
        return 'ready'
      },
    },
  }
  assert.equal(
    await sendToHost(
      api,
      'api.document',
      value,
      () => true,
      async () => {},
    ),
    'ready',
  )
  assert.deepEqual(Buffer.concat(pieces), raw)
  assert.ok(pieces.length > 10)
  await assert.rejects(
    sendToHost(
      { host: { has: () => false } },
      'api.document',
      value,
      () => true,
      async () => {},
    ),
    /分块/,
  )
})
test('分块中断释放引用，授权变化后不能交付旧载荷', async () => {
  for (const revoked of [true, false]) {
    let current = true
    const calls = []
    const api = {
      host: {
        has: () => true,
        call: async (m) => {
          calls.push(m)
          if (calls.length === 1) {
            if (revoked) current = false
            return { id: 'ref' }
          }
          if (calls.length === 2) throw Error('中断')
        },
      },
    }
    await assert.rejects(
      sendToHost(
        api,
        'assets.save',
        { text: 'a'.repeat(300000) },
        () => current,
        async () => {},
      ),
      /中断|变化/,
    )
    assert.equal(calls.includes('testing.assets.save'), false)
    assert.equal(calls.includes('testing.payload.drop'), !revoked)
  }
})
test('批次分页和动线按来源、调用位置及事件序号排列，跳过行无响应', async () => {
  const run = structuredClone(samples.detail)
  run.rows.reverse()
  const events = samples.events
  const { client, log } = host((op, p) => {
    if (op === 'runs.get') return { ...samples.detail, rows: [samples.detail.rows[p.cursor]] }
    if (p.rowId === 'sample-skipped') return { ...events.skipped, api: { method: 'GET', status: 200 } }
    return { total: 3, items: p.cursor ? [events.extractFailed.items[1]] : [...events.extractFailed.items].reverse() }
  })
  assert.equal((await readRun(client, run.runId)).rows.length, 2)
  const items = await timeline(client, run, run.rows[0])
  assert.deepEqual(
    items.map((i) => [i.row.index, i.event.seq]),
    [
      [0, 1],
      [0, 2],
      [1, 1],
    ],
  )
  assert.equal(items.at(-1).stats, undefined)
  assert.equal(doneCount(run), 2)
  assert.equal(combineEvents([{ seq: -1 }, { seq: 1, title: 'a' }], [{ seq: 1, title: 'b' }])[0].title, 'b')
  assert.ok(log.every((l) => ['runs.get', 'replay.list'].includes(l.op)))
})
test('导出与分析草稿不带业务值、地址、响应、请求头、密钥、截图或未经核对的报错', async () => {
  const run = structuredClone(samples.detail),
    secret = 'marker-private'
  run.name = secret
  run.rows[0].name = secret
  run.rows[0].category = secret
  run.rows[0].error = secret
  const { client, log } = host(() => ({
    total: 5,
    api: {
      method: 'POST',
      status: 201,
      url: 'https://' + secret + '.example/order?x=' + secret,
      headers: { token: secret },
      body: secret,
    },
    items: [
      { seq: 1, title: secret, detail: secret, status: 'passed' },
      { seq: 2, title: '字段类型 · data.state', detail: secret, status: 'failed' },
      { seq: 3, title: '响应头 · X-Token', detail: secret, status: 'failed', image: true },
      { seq: 4, title: 'OpenAPI 响应结构', detail: '响应不符合契约 · $.data.sessionToken · required', status: 'failed' },
      { seq: 5, title: 'OpenAPI 响应结构', detail: '响应不符合契约 · $.data[0].state · type', status: 'failed' },
    ],
  }))
  const json = await exportReport(client, run),
    report = JSON.parse(json)
  assert.match(json, /data.state/)
  assert.doesNotMatch(json, /sessionToken/)
  assert.ok(json.includes('$.data[0].state · type'))
  assert.doesNotMatch(json + analysisSummary(run.rows[0], true), /marker-private|X-Token|https:|body|headers/)
  assert.equal(report.rows[1].http, undefined)
  assert.equal(report.rows[0].http.status, 201)
  assert.deepEqual(
    log.map((l) => l.op),
    ['replay.list'],
  )
})
