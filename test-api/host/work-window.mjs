// Invoked by TestAPIWorkWindow. JSON travels over private pipes to a
// disposable Go test process, never through a network service.
import assert from 'node:assert/strict'
import { createInterface } from 'node:readline'
import { preview } from 'vite'
import { chromium, webkit } from 'playwright'
import { desktop } from './desktop.mjs'

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
const replies = lines[Symbol.asyncIterator]()
const receive = async () => JSON.parse((await replies.next()).value)
const fixture = await receive()
const server = await preview({
  configFile: false,
  logLevel: 'silent',
  build: { outDir: process.env.WORK_API_SITE || 'dist' },
  preview: { host: '127.0.0.1', port: 0, open: false },
})
const engine = process.env.WORK_PREVIEW_BROWSER === 'chromium' ? chromium : webkit
const browser = await engine.launch()
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1370, height: 870 } })
page.setDefaultTimeout(5000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const url = server.resolvedUrls.local[0]
await page.route(/^https?:/, (route) =>
  new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort(),
)
let pending = Promise.resolve()
const methods = []
await page.exposeBinding('orderFixture', ({ frame }, request) => {
  if (frame !== page.mainFrame()) throw Error('trusted renderer only')
  methods.push(request.method || request.op)
  const next = pending.then(async () => {
    process.stdout.write(JSON.stringify(request) + '\n')
    const { result, error } = await receive()
    if (error) throw Error(error)
    return result
  })
  pending = next.catch(() => {})
  return next
})
function init({ release, html }) {
  const other = window.mygo.callWith
  const grants = ['testing:api', 'chat:read'].map((capability) => ({ capability, project: '/alpha', identity: 'alpha' }))
  const state = {
    project: '/alpha',
    identity: 'alpha',
    epoch: '1',
    installed: [{ current: release, enabled: true, grants, settings: {} }],
    bundles: [],
    logs: [],
    catalogs: [],
    selected: {},
    checked: 0,
    checking: false,
    autoCheck: false,
  }
  window.mygo.callWith = async (name, args, opts) => {
    const [a, b, c, d, e] = args
    switch (name) {
      case 'PluginService.List':
        return structuredClone(state)
      case 'PluginService.Asset':
        return html
      case 'PluginService.Methods':
        return window.orderFixture({ op: 'methods', instance: d })
      case 'PluginService.FrameCall':
        return window.orderFixture({ op: 'call', instance: c, method: d, raw: e })
      case 'PluginService.ResolveAPIReview':
        return window.orderFixture({ op: 'resolve', instance: a, ticket: b, choice: c, approved: d })
      case 'PluginService.HideDesktopFrame':
        return window.orderFixture({ op: 'hide', instance: a })
      case 'PluginService.DetachFrame':
        return window.orderFixture({ op: 'detach', instance: a })
      default:
        return name.startsWith('PluginService.') ? '' : other(name, args, opts)
    }
  }
}
try {
  await page.addInitScript({
    content:
      'if (window===window.top) { (' +
      desktop.toString() +
      ')(' +
      JSON.stringify({ theme: 'light', agent: 'codex', leftSidebarView: 'workspaces' }) +
      '); (' +
      init.toString() +
      ')(' +
      JSON.stringify(fixture) +
      ') }',
  })
  await page.goto(url)
  const menu = page.locator('[data-app-rail-item="panel:local.test-api/api"]')
  await menu.locator('svg[data-brand="test-api"] image').waitFor({ state: 'attached' })
  await menu.click()
  const frame = page.frameLocator('#plugin-page iframe')
  const button = (name) => frame.getByRole('button', { name, exact: true })
  const field = (name) => frame.getByLabel(name, { exact: true })
  const review = page.locator('[data-plugin-review="testing.api"]')
  const check = async (title, allow = true) => {
    await review.waitFor()
    assert.ok((await review.innerText()).includes(title))
    assert.equal(await frame.locator('[data-plugin-review]').count(), 0)
    await review.getByRole('button', { name: allow ? '仅确认本次' : '取消', exact: true }).click()
    await review.waitFor({ state: 'hidden' })
  }
  const shot = async (name) => {
    if (process.env.WORK_PLUGIN_SHOTS) {
      await page.mouse.move(2, 2)
      await page.screenshot({ path: process.env.WORK_PLUGIN_SHOTS + '/work-' + name + '.png', animations: 'disabled' })
    }
  }
  await frame.locator('img[data-brand="test-api"]').evaluate((img) => img.decode())
  const hostReview = await frame.locator('html').evaluate(() => window.work.host.reviewsTestRuns)
  await button('填入订单示例').click()
  await field('请求地址').fill(fixture.base + '/orders/{id}')
  await button('调试').click()
  if (!hostReview) await button('交给 Work 确认').click()
  await check('确认发送一次请求', false)
  await frame
    .getByText(/已取消 Work 审阅/)
    .first()
    .waitFor()
  await button('调试').click()
  if (!hostReview) await button('交给 Work 确认').click()
  await check(fixture.base + '/orders/1001')
  await frame.getByText('HTTP 200', { exact: true }).waitFor()
  await shot('debug')
  await button('保存并运行').click()
  await check('保存测试用例')
  if (!hostReview) {
    await frame.getByText('运行预览', { exact: true }).waitFor()
    await button('交给 Work 确认').click()
  }
  await review.waitFor()
  await shot('review')
  await check('确认执行测试')
  await frame.getByText('HTTP 时间轴', { exact: true }).waitFor()
  await frame
    .getByText(/字段值相等.*data.state/)
    .first()
    .waitFor()
  await shot('report')
  assert.doesNotMatch(await frame.getByRole('main').innerText(), /refunded|paid/)
  await button('导出报告').click()
  await button('保存 JSON').click()
  await frame.getByText('已取消保存。', { exact: true }).waitFor()
  await button('保存 JSON').click()
  await frame.getByText('已保存 JSON 文件。', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await frame.getByRole('dialog').waitFor({ state: 'detached' })
  await button('独立接口').click()
  await button('导入接口文档').click()
  const text = JSON.stringify({
    openapi: '3.0.3',
    info: { title: '分块传输', version: '1', description: '订单'.repeat(36000) },
    servers: [{ url: fixture.base }],
    paths: { '/orders': { get: { responses: { 200: { description: 'OK' } } } } },
  })
  await field('接口文档 JSON').fill(text)
  await button('预览文档').click()
  await frame.getByText('分块传输', { exact: true }).waitFor()
  assert.ok(methods.filter((m) => m === 'testing.payload.append').length >= 3)
  assert.equal(methods.filter((m) => m === 'testing.runs.start').length, 1)
  assert.deepEqual(errors, [])
} catch (error) {
  console.error(String(error), errors, methods.slice(-16))
  for (const frame of page.frames())
    console.error(
      (
        await frame
          .locator('body')
          .innerText({ timeout: 500 })
          .catch(() => '')
      ).slice(-490),
    )
  if (process.env.WORK_PLUGIN_SHOTS) await page.screenshot({ path: process.env.WORK_PLUGIN_SHOTS + '/work-error.png' })
  process.exitCode = 1
} finally {
  await browser.close()
  await pending
  await server.close()
  lines.close()
  process.stdin.unref()
}
