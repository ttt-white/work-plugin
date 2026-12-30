import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { documentFor, wrapper } from './iframe.mjs'
function bootstrap(surface, methods, minor, reviewsTestRuns) {
  const listeners = new Map()
  window.emit = (event, value) => {
    for (const fn of listeners.get(event) ?? []) fn(value)
  }
  window.methods = (items) => {
    methods = items
    window.emit('host.methodsChanged')
  }
  window.work = {
    api: { major: 1, minor },
    surface,
    locale: 'zh-CN',
    host: { reviewsTestRuns, has: (method) => methods.includes(method), call: (method, input) => window.dispatchWork(method, input) },
    on: (name, listener) => {
      const set = listeners.get(name) ?? new Set()
      listeners.set(name, set)
      set.add(listener)
      return {
        dispose() {
          set.delete(listener)
        },
      }
    },
  }
}
export async function openFrame(
  t,
  browser,
  { surface = 'page', width = surface === 'page' ? 1240 : 360, height = 830, theme = 'light', host = {}, minor = 7, reviewsTestRuns } = {},
) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    colorScheme: theme,
    viewport: { width, height },
    reducedMotion: 'reduce',
  })
  context.setDefaultTimeout(4300)
  const page = await context.newPage(),
    errors = [],
    calls = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await context.route('**/*', (route) => {
    errors.push('非预期请求 ' + route.request().url())
    return route.abort()
  })
  const methods = Object.keys(host)
  await page.exposeFunction('dispatchWork', (method, input) => {
    assert.ok(methods.includes(method), '宿主未提供 ' + method)
    calls.push({ method, input })
    return host[method](input)
  })
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [])
  })
  const inject = '(' + bootstrap + ')(...' + JSON.stringify([surface, methods, minor, reviewsTestRuns]) + ')'
  await page.setContent(wrapper)
  await page.locator('iframe').evaluate(
    (el, src) => {
      el.srcdoc = src
    },
    documentFor(surface, theme, inject),
  )
  const f = page.locator('iframe').contentFrame()
  const action = (name) => f.getByRole('button', { name, exact: typeof name === 'string' })
  const label = (name) => f.getByLabel(name, { exact: true })
  const visible = (text) =>
    f
      .getByText(text, { exact: typeof text === 'string' })
      .first()
      .waitFor({ state: 'visible' })
  const choose = async (name, option) => {
    await label(name).click()
    await f.getByRole('option', { name: option, exact: typeof option === 'string' }).click()
  }
  const enable = (arr) => f.locator('html').evaluate((_, list) => window.methods(list), arr)
  const emit = (name, value) => f.locator('html').evaluate((_, args) => window.emit(...args), [name, value])
  async function fits() {
    const bad = await f
      .locator('html')
      .evaluate(() =>
        [document.body, ...document.querySelectorAll('#root, main, aside, [role=dialog], main>div, header, section, nav')]
          .filter((el) => el.scrollWidth > el.clientWidth + 2 && el.clientWidth && getComputedStyle(el).overflowX !== 'auto')
          .map((el) => [el.tagName, el.ariaLabel, el.scrollWidth, el.clientWidth]),
      )
    assert.deepEqual(bad, [])
    assert.equal(await f.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 2), true)
  }
  async function shot(name) {
    if (!process.env.WORK_API_SHOTS || browser.browserType().name() !== 'chromium') return
    mkdirSync(process.env.WORK_API_SHOTS, { recursive: true })
    await page.mouse.move(1, 1)
    await f.locator('html').evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(process.env.WORK_API_SHOTS, name + '.png'), animations: 'disabled' })
  }
  await f.locator('main').waitFor()
  await f
    .locator('img[data-brand="test-api"]')
    .first()
    .evaluate(async (el) => {
      if (!el.src.startsWith('data:image/svg+xml')) throw Error('图标未内嵌')
      await el.decode()
    })
  return { f, action, label, visible, choose, page, context, errors, calls, host, enable, emit, fits, shot, methods }
}
