import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { chromium } from 'playwright'
import { openFrame } from './frames.mjs'
import { buildRunner } from '../runner/build.mjs'
import { openRunner, binary, orders, spec, until } from './service.mjs'
import { active, sampleRequest } from '../ui/domain/model.ts'
import { startOrders } from '../examples/orders.mjs'
import demoDoc from '../examples/orders.openapi.json' with { type: 'json' }
import demoSource from '../examples/orders-source.json' with { type: 'json' }

let browser
before(async () => {
  if (!process.env.API_LAB_PROGRAM) buildRunner(binary)
  browser = await chromium.launch()
})
after(() => browser?.close())
// Test-only host. All requests are limited to our disposable loopback fixture.
// No native authority or service reference is included in dist/test-api.
async function fixture(t, { service, theme } = {}) {
  const { base, log } = service || (await orders(t)),
    { call } = await openRunner(t)
  const approved = [],
    drafts = [],
    state = { deny: false, lost: false }
  const host = {
    'work.openTask': (input) => {
      drafts.push(input)
      return { opened: true }
    },
  }
  const read = [
    'assets.list',
    'api.coverage',
    'api.document',
    'assets.versions',
    'runs.get',
    'reports.list',
    'reports.diagnose',
    'reports.recordings',
    'replay.list',
    'jobs.get',
    'jobs.cancel',
    'runs.stop',
  ]
  const write = ['api.import', 'assets.save', 'api.debug', 'runs.preview', 'runs.start', 'assets.import', 'assets.suite']
  for (const op of [...read, ...write]) {
    const method = 'testing.' + op
    host[method] = async (input) => {
      if (input?.source || (input?.case?.mode && input.case.mode !== 'api')) throw Error('仅测试本地订单接口')
      const result = await call(method, input)
      if (op === 'runs.preview') {
        assert.equal(result.plan.browser, 'api')
        assert.ok(result.plan.cases.every((c) => c.url.startsWith(base + '/')))
      }
      if (!result?.approval) return result
      assert.ok(write.includes(op))
      if (state.deny) {
        state.deny = false
        throw Error('用户已取消审批')
      }
      if (op === 'api.debug') assert.equal(new URL(input.debug.case.url).origin, base)
      if (op === 'runs.start') assert.ok(JSON.stringify(result.approval).includes(base))
      const next = await call(method, input, { Approved: true })
      approved.push(op)
      if (op === 'runs.start' && state.lost) {
        state.lost = false
        throw Error('Host timed out')
      }
      return next
    }
  }
  const frame = await openFrame(t, browser, { host, theme, width: 1320, height: 930 })
  await frame.action('保存').waitFor()
  t.after(async () => {
    if (!t.passed && frame.f) {
      try {
        console.log('页面状态', await frame.f.locator('body').innerText({ timeout: 300 }))
      } catch {}
    }
  })
  return { ...frame, call, log, base, approved, drafts, state }
}

test('沙箱 → 模拟 Work 审阅 → Go → 订单服务。拒绝、单行调试、从响应生成断言、两行回归、只读分析、单行复测', async (t) => {
  const { action, label, f, visible, page, choose, shot, fits, call, log, base, state, calls, approved, drafts } =
    await fixture(t)
  await action('导入接口文档').click()
  await label('接口文档 JSON').fill(JSON.stringify(spec(base)))
  await action('预览文档').click()
  await action('导入 2 项').click()
  await visible(/已新增 2 项/)
  assert.deepEqual(log, [])
  await action(/GET.*查询订单/).click()
  await label('路径参数 1 值').fill('{{data.id}}')
  await action(/^数据/).click()
  await label('数据驱动').click()
  await label('JSON 数据行').fill('[{"id":"1"},{"id":"2"}]')
  await action(/^参数/).click()
  await action('调试').click()
  await visible('预览调试请求')
  await action('取消').click()
  assert.equal(log.length, 0)
  state.deny = true
  await action('调试').click()
  await action('交给 Work 确认').click()
  await visible(/用户已取消审批/)
  assert.equal(log.length, 0)
  await action('调试').click()
  await action('交给 Work 确认').click()
  await visible('HTTP 200')
  assert.deepEqual(
    log.map((r) => r.url),
    ['/orders/1'],
  )
  assert.equal((await call('testing.reports.list')).total, 0)
  await choose('选择响应字段', /data\.state/)
  await fits()
  await shot('debug')
  await action('等值断言').click()
  await visible('添加到断言草稿')
  assert.equal(await label('断言预期值').inputValue(), '"paid"')
  await f.getByRole('dialog').getByRole('button', { name: '添加断言' }).click()
  assert.equal(await label('断言 2 路径').inputValue(), 'data.state')
  await action('保存并运行').click()
  await visible('运行预览')
  await visible('可能写入 0 次')
  await visible('2 行')
  assert.equal(log.length, 1)
  assert.ok(await action('交给 Work 确认').isEnabled())
  await shot('run-preview')
  state.lost = true
  await action('交给 Work 确认').click()
  await visible('HTTP 时间轴')
  await visible('失败 1')
  assert.equal(log.length, 3)
  assert.equal(calls.filter((c) => c.method === 'testing.runs.start').length, 1)
  assert.equal(calls.filter((c) => c.method === 'testing.runs.get' && c.input.requestId).length, 1)
  await fits()
  await shot('report')
  await label('回放位置').press('Home')
  await action('下一事件').click()
  await action('导出报告').click()
  await visible('导出脱敏报告')
  const data = await label('导出内容').inputValue()
  assert.doesNotMatch(data, /127\.0\.0\.1|debug-only|response-only|refunded|paid|orders\/|订单/)
  assert.equal(JSON.parse(data).rows.length, 2)
  await page.keyboard.press('Escape')
  await action('分析草稿').click()
  await visible('核对失败分析草稿')
  assert.equal(drafts.length, 0)
  await action('打开 Work 草稿').click()
  assert.equal(drafts.length, 1)
  assert.doesNotMatch(drafts[0].input, /http|order|paid|refunded|debug-only|response-only/)
  assert.equal(log.length, 3)
  await action('复测失败项').click()
  await action(/预览复测/).click()
  await visible('核对复测范围')
  await visible('1 行')
  assert.equal(log.length, 3)
  await action('交给 Work 确认').click()
  await visible('原批次')
  await visible('HTTP 时间轴')
  await until(
    async () => log.length,
    (n) => n === 4,
  )
  assert.deepEqual(log.map((r) => r.url).sort(), ['/orders/1', '/orders/1', '/orders/2', '/orders/2'])
  const history = await until(
    () => call('testing.reports.list'),
    (d) => d.total === 2 && !active(d.items[0].status),
  )
  assert.equal(history.items[0].total, 1)
  assert.equal(history.items[0].parentId, history.items[1].runId)
  assert.deepEqual(approved, ['api.import', 'api.debug', 'assets.save', 'runs.start', 'runs.start'])
  await action('接口覆盖').click()
  await visible('已建立用例的接口')
  await action(/^执行失败/).click()
  await visible(/\/orders\/\{id\}/)
  await fits()
  await shot('coverage')
  assert.equal(log.length, 4)
})

test('实际运行前编辑冲突不覆盖，取消调试不重发，调试正文不成为资产', async (t) => {
  const { action, label, visible, call, base, log } = await fixture(t)
  await label('用例名称').fill('延迟查询')
  await label('请求地址').fill(base + '/slow')
  await action('保存').click()
  await visible('已保存用例')
  const lib = await call('testing.assets.list'),
    c = lib.cases[0]
  await call('testing.assets.save', { case: { ...c, name: '另一个窗口' }, revision: lib.revision }, { Approved: true })
  await label('用例名称').fill('我的编辑')
  await action('保存').click()
  await visible(/测试库已在其他页面更改/)
  await action('重新加载').click()
  await action('核对版本').click()
  await visible('项目当前版本')
  await action('另存为副本').click()
  assert.equal(await label('用例名称').inputValue(), '我的编辑 副本')
  await action('调试').click()
  await action('交给 Work 确认').click()
  await until(
    async () => log.length,
    (n) => n === 1,
  )
  await action('取消请求').click()
  await visible(/已请求停止调试/)
  assert.equal(log.length, 1)
  assert.equal((await call('testing.reports.list')).total, 0)
  const next = await call('testing.assets.list')
  assert.deepEqual(
    next.cases.map((c) => c.name),
    ['另一个窗口'],
  )
  assert.doesNotMatch(JSON.stringify(next), /response-only|debug-only/)
})

test('随附示例与实际表单一致，调试仅一行，正式报告逐行标明订单状态差异', async (t) => {
  const log = []
  const service = await startOrders({ onCall: (e) => log.push(e) })
  t.after(() => service.close())
  const { action, base, label, f, call, visible, shot, fits } = await fixture(t, { service: { ...service, log }, theme: 'dark' })
  const doc = await call('testing.api.document', { text: JSON.stringify(demoDoc) })
  assert.equal(doc.operations.length, 2)
  assert.equal(doc.baseURL, new URL(demoSource.url).origin)
  await action('填入订单示例').click()
  const address = await label('请求地址').inputValue()
  assert.equal(address, sampleRequest('').url)
  assert.equal(new URL(address).origin, doc.baseURL)
  await label('请求地址').fill(address.replace(doc.baseURL, base))
  assert.equal(log.length, 0)
  await action('调试').click()
  await action('交给 Work 确认').click()
  await visible('HTTP 200')
  assert.deepEqual(
    log.map((r) => r.id),
    [1001],
  )
  await action(/^断言/).click()
  await fits()
  await shot('orders-demo')
  await action('保存并运行').click()
  await visible('运行预览')
  await action('交给 Work 确认').click()
  await visible('HTTP 时间轴')
  await visible('失败 1')
  await visible(/字段值相等.*data.state/)
  assert.deepEqual(log.map((r) => r.id).sort(), [1001, 1001, 1002])
  assert.doesNotMatch(await f.getByRole('main').innerText(), /paid|refunded/)
  await fits()
  await shot('orders-history')
})
