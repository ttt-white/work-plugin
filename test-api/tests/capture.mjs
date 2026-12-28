import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, copyFileSync, symlinkSync, mkdirSync, rmSync, realpathSync, renameSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { openRunner, until } from './service.mjs'
import { buildRunner, testRoot } from '../runner/build.mjs'
import { active, blank, randomId, flowIssue } from '../ui/domain/model.ts'
import { checkPatch } from '../ui/domain/source.ts'
import { startOrders } from '../examples/orders.mjs'
import sourceTemplate from '../examples/orders-source.json' with { type: 'json' }

async function prepare(t) {
  if (process.env.API_LAB_PROGRAM) {
    const cache = join(homedir(), 'Library/Caches/ms-playwright')
    const runner = await openRunner(t, process.env.API_LAB_PROGRAM, {
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || cache,
    })
    const { call, home } = runner
    const init = await call('testing.runtime.status')
    assert.equal(init.tools, false)
    const input = { component: 'tools' }
    assert.ok((await call('testing.runtime.ensure', input)).approval)
    assert.equal((await call('testing.runtime.status')).tools, false)
    assert.equal((await call('testing.runtime.ensure', input, { Approved: true })).tools, true)
    return {
      ...runner,
      disableBrowser() {
        renameSync(join(home, 'components'), join(home, 'unavailable'))
      },
    }
  }
  const dir = mkdtempSync(join(tmpdir(), 'api-capture-')),
    program = join(dir, 'workrunner'),
    root = join(dir, 'runner'),
    tools = join(root, 'tools')
  try {
    buildRunner(program)
    const { prepareRunner } = await import(pathToFileURL(join(testRoot, 'scripts/package-runner.mjs')).href)
    await prepareRunner(root)
    const modules = join(testRoot, 'node_modules')
    for (const part of ['', 'base', 'midscene']) {
      const folder = join(tools, part)
      mkdirSync(folder, { recursive: true })
      symlinkSync(part ? modules : dirname(realpathSync(join(modules, 'playwright'))), join(folder, 'node_modules'), 'dir')
    }
    copyFileSync(realpathSync(process.execPath), join(tools, 'node'))
    const cache =
      process.platform === 'darwin'
        ? join(homedir(), 'Library', 'Caches')
        : process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
    const runner = await openRunner(t, program, {
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || join(cache, 'ms-playwright'),
    })
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    return {
      ...runner,
      disableBrowser() {
        renameSync(tools, join(dir, 'unavailable'))
      },
    }
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
}
async function localOrders(t) {
  const calls = []
  const other = createServer((_req, res) => {
    res.writeHead(204, { 'access-control-allow-origin': '*' })
    res.end()
  })
  other.listen(0, '127.0.0.1')
  await once(other, 'listening')
  t.after(() => {
    other.closeAllConnections()
    other.close()
  })
  const extra = 'http://127.0.0.1:' + other.address().port
  const demo = await startOrders({ extra, onCall: (r) => calls.push(r) })
  t.after(() => demo.close())
  return { ...demo, calls }
}

test('没有网页插件的项目中用 Chromium 采集两行，再移走网页组件做纯 Go 动线和失败重跑', { timeout: 120000 }, async (t) => {
  const { call, disableBrowser } = await prepare(t),
    site = await localOrders(t)
  const get = () => call('testing.assets.list')
  async function write(method, values) {
    const args = { ...values, revision: (await get()).revision }
    const result = await call('testing.' + method, args)
    if (!result?.approval) return result
    assert.equal(method, 'assets.save')
    return call('testing.' + method, args, { Approved: true })
  }
  async function run(request, writes) {
    const plan = await call('testing.runs.preview', { request })
    assert.equal(plan.writes, writes)
    const input = { requestId: randomId(), previewId: plan.previewId }
    const review = await call('testing.runs.start', input)
    assert.ok(review.approval)
    assert.match(review.approval.detail, /127\.0\.0\.1/)
    const id = await call('testing.runs.start', input, { Approved: true })
    const batch = await until(
      () => call('testing.runs.get', id),
      (r) => !active(r.status),
      60000,
    )
    if (batch.error) t.diagnostic(batch.error)
    return batch
  }
  const info = await call('testing.runtime.status')
  assert.ok(info.tools && info.browsers['chromium-headless-shell'])
  const source = { ...blank(), ...sourceTemplate, url: site.url }
  source.script = checkPatch(source, 1, {
    method: 'POST',
    path: '/orders',
    status: '201',
    query: '',
    field: 'data.id',
    target: '#order-id',
  }).script
  // Match the order identifier shown on this page instead of issuing another call.
  const saved = await write('assets.save', { case: source })
  const captured = await run({ caseIDs: [saved.id], browser: 'headless', workers: 2 }, 0)
  if (captured.status !== 'passed')
    t.diagnostic(
      JSON.stringify(await call('testing.replay.list', { runId: captured.runId, rowId: captured.rows[0].rowId })).slice(0, 850),
    )
  assert.deepEqual(captured.counts, { passed: 2 })
  assert.equal(site.calls.length, 4)
  const sources = await call('testing.api.sources')
  assert.equal(sources.length, 2)
  assert.ok(sources.every((s) => s.count === 2 && !s.changed && s.ref.runID === captured.runId))
  const refs = sources.map((s) => s.ref)
  for (const [index, ref] of refs.entries()) {
    const flow = await call('testing.api.flow', { flow: { ref } })
    assert.deepEqual(
      flow.steps.map((s) => s.call.path),
      ['/orders', '/orders/{param1}'],
    )
    assert.doesNotMatch(JSON.stringify(flow), /34001|34002|outside|alpha|beta/)
    const [create, lookup] = flow.steps
    create.request.body = JSON.stringify({ item: index ? 'beta' : 'alpha' })
    create.request.extracts = [{ path: 'data.id', name: 'orderId' }]
    lookup.request.params[0].value = '{{flow.orderId}}'
    lookup.request.assertions.push({ kind: 'equals', path: 'data.state', value: '"paid"' })
    assert.equal(flowIssue(flow, sources[index], 'original', []), '')
    const latest = await write('api.saveFlow', { flow })
    assert.notEqual(latest.version, flow.version)
    await assert.rejects(write('api.saveFlow', { flow }), /更改|变更|更新|冲突/)
  }
  disableBrowser()
  site.breakFirst(true)
  const first = await run({ browser: 'api', flows: refs, workers: 2 }, 2)
  assert.deepEqual(
    first.rows.map((r) => r.status),
    ['failed', 'skipped', 'passed', 'passed'],
  )
  assert.equal(first.rows[0].category, '变量提取')
  assert.equal(site.calls.length, 7)
  const actual = site.calls.slice(4)
  assert.deepEqual(
    actual.filter((r) => r.method === 'GET').map((r) => r.id),
    [actual.find((r) => r.item === 'beta').id],
  )
  for (const row of first.rows) {
    const replay = await call('testing.replay.list', { runId: first.runId, rowId: row.rowId })
    assert.doesNotMatch(JSON.stringify(replay), /3400[1-9]|alpha|beta|paid/)
    if (row.status === 'skipped') assert.equal(replay.api, null)
  }
  site.breakFirst(false)
  const rerun = await run({ browser: 'api', flows: [refs[0]], workers: 1 }, 1)
  assert.deepEqual(rerun.counts, { passed: 2 })
  assert.equal(site.calls.length, 9)
  assert.equal(site.calls[8].id, site.calls[7].id)
  assert.equal(site.calls[7].item, 'alpha')
  assert.ok(site.calls[7].id > actual.find((c) => c.item === 'alpha').id)
  t.diagnostic('网页两行各 2 次请求。已排除其他站点。纯 HTTP 动线首批 3 次，整条复测 2 次，查询只用新订单号。')
})

// Drive all edits from the distributed iframe. No fixture IDs, extracted
// values or native handles are injected into the editor.
test('整页从导入网页来源到采集、配置动线、缺少提取和整条重跑', { timeout: 120000 }, async (t) => {
  const { chromium } = await import('playwright')
  const { openFrame } = await import('./frames.mjs')
  const { call, disableBrowser } = await prepare(t),
    site = await localOrders(t)
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const methods = [
    'assets.list',
    'assets.save',
    'api.sources',
    'api.flow',
    'api.saveFlow',
    'runs.preview',
    'runs.start',
    'runs.get',
    'reports.list',
    'reports.diagnose',
    'replay.list',
  ]
  const host = {},
    ran = []
  for (const op of methods) {
    const method = 'testing.' + op
    host[method] = async (params) => {
      if (op === 'assets.save') {
        assert.equal(params.case.url, site.url)
        assert.equal(params.case.script, sourceTemplate.script)
        assert.equal(params.case.mode, 'script')
      }
      const v = await call(method, params).catch((e) => {
        t.diagnostic(method + ' · ' + e.message)
        throw e
      })
      if (!v?.approval) return v
      assert.ok(['assets.save', 'runs.start'].includes(op))
      if (op === 'runs.start') assert.ok(v.approval.detail.includes(site.base))
      const result = await call(method, params, { Approved: true })
      if (op === 'runs.start') ran.push(result)
      return result
    }
  }
  const ui = await openFrame(t, browser, { host, width: 1368, height: 970 })
  const { action, label, visible, shot, fits, f } = ui
  const inspect = async (err) => {
    t.diagnostic(
      (
        await f
          .locator('body')
          .innerText({ timeout: 700 })
          .catch(() => '')
      ).slice(-1200),
    )
    t.diagnostic(
      ui.calls
        .map((c) => c.method)
        .slice(-10)
        .join(', '),
    )
    await shot('flow-error')
    throw err
  }
  const waitRun = async (n) => {
    await until(
      () => ran.length,
      (x) => x === n,
    )
    return until(
      () => call('testing.runs.get', ran[n - 1]),
      (r) => !active(r.status),
      45000,
    )
  }
  await action('保存').waitFor()
  await action('调用动线').click()
  await action('导入来源').click()
  await label('网页用例 JSON').fill(JSON.stringify({ ...sourceTemplate, url: site.url, data: '[{"item":"alpha"}]' }))
  await action('载入为新草稿').click()
  await action('保存并预览采集').click()
  await visible('运行预览')
  assert.equal(site.calls.length, 0)
  await action('交给 Work 确认').click()
  const source = await waitRun(1)
  assert.equal(source.status, 'passed')
  await visible('来源时间轴')
  assert.equal(site.calls.length, 2)
  await action('调用动线').click()
  await action(/^采集记录/).click()
  await action('配置动线').click()
  await action(/^请求体/).click()
  await label('JSON 正文').fill('{"item":"alpha"}')
  await action(/^变量提取/).click()
  await action('添加提取').click()
  await label('提取路径 1').fill('data.id')
  await label('变量名 1').fill('orderId')
  await action('下一调用').click()
  await label('路径参数 1 值').fill('{{flow.orderId}}')
  assert.ok(await action('调试').isDisabled())
  await action(/^断言/).click()
  await action('添加断言').click()
  await label('断言 2 路径').fill('data.state')
  await label('断言 2 预期值').fill('"paid"')
  await fits()
  await shot('flow-editor')
  disableBrowser()
  site.breakFirst(true)
  await action('保存并运行').click()
  await visible('可能写入 1 次').catch(inspect)
  assert.equal(site.calls.length, 2)
  await action('交给 Work 确认').click()
  const failed = await waitRun(2)
  assert.deepEqual(
    failed.rows.map((x) => x.status),
    ['failed', 'skipped'],
  )
  await visible('动线时间轴')
  await visible('跳过 1')
  await fits()
  await shot('flow-failed')
  assert.equal(site.calls.length, 3)
  assert.equal(site.calls[2].method, 'POST')
  site.breakFirst(false)
  await action('重跑整条动线').click()
  await visible('核对复测范围')
  await visible(/复测可能再次创建/)
  assert.equal(site.calls.length, 3)
  await action('交给 Work 确认').click()
  const fixed = await waitRun(3)
  assert.deepEqual(fixed.counts, { passed: 2 })
  await visible('动线时间轴')
  await visible('失败 0')
  await visible('通过 2')
  assert.match(fixed.name, /创建并查询订单/)
  await f.getByRole('button', { name: /创建并查询订单.*动线.*通过/, pressed: true }).waitFor()
  await shot('flow-recovered')
  assert.equal(site.calls.length, 5)
  assert.deepEqual(
    site.calls.slice(-2).map((r) => r.method),
    ['POST', 'GET'],
  )
  assert.equal(site.calls[4].id, site.calls[3].id)
  assert.notEqual(site.calls[4].id, site.calls[2].id)
  assert.doesNotMatch(await f.getByRole('main').innerText(), /3400[1-9]|alpha|paid/)
})
