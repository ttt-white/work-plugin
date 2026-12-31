// Offline capability check. Never read a workspace, provider or browser profile.
import { accessSync, constants, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const [feature] = process.argv.slice(2)
if (feature === 'base') {
  const { load } = await import('js-yaml')
  const { parse } = await import('dotenv')
  if (load('ok: true').ok !== true || parse('KEY=value').KEY !== 'value') throw Error('base')
} else if (feature === 'midscene') {
  const { Agent } = require('@midscene/core/agent')
  if (typeof Agent !== 'function') throw Error('sdk')
  if (process.env.WB_PLAYWRIGHT_ROOT || !process.env.WB_SDK_ROOT) {
    const { PlaywrightAiFixture } = require('@midscene/web/playwright')
    if (typeof PlaywrightAiFixture !== 'function') throw Error('fixture')
  }
} else {
  const { test, expect } = await import('playwright/test')
  const peer = await import('@playwright/test')
  const { chromium, firefox, webkit } = await import('playwright')
  if (test !== peer.test || expect !== require('@playwright/test').expect || typeof test.step !== 'function') throw Error('test')
  const pw = createRequire(
    process.env.WB_PLAYWRIGHT_ROOT ? process.env.WB_PLAYWRIGHT_ROOT + '/package.json' : require.resolve('playwright'),
  )
  const { registry } = pw('playwright-core/lib/coreBundle').registry
  const result = {}
  const names = ['chromium', 'chromium-headless-shell', 'ffmpeg', 'chrome', 'firefox', 'webkit']
  if (process.platform === 'win32') names.push('msedge')
  for (const name of names) {
    const entry = registry.findExecutable(name)
    const path = entry?.executablePath()
    let ready = false
    if (path && existsSync(path)) {
      try {
        accessSync(path, constants.X_OK)
        ready = true
      } catch {
        /* not executable */
      }
    }
    result[name] = { path, ready, directory: entry?.directory, version: entry?.browserVersion }
  }
  if (feature === 'check') {
    for (const [name, channel] of [
      ['chromium-headless-shell', undefined],
      ['chromium', 'chromium'],
      ['chrome', 'chrome'],
      ['msedge', 'msedge'],
      ['firefox', undefined],
      ['webkit', undefined],
    ]) {
      if (!result[name]?.ready) continue
      try {
        const engine = name === 'firefox' ? firefox : name === 'webkit' ? webkit : chromium
        const home = name === 'firefox' && process.env.WB_FIREFOX_HOME
        const browser = await engine.launch({
          headless: true,
          channel,
          timeout: 12000,
          ...(home ? { env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home } } : {}),
        })
        try {
          const page = await browser.newPage()
          await page.setContent('<button>OK</button>')
          await expect(page.getByRole('button')).toHaveText('OK', { timeout: 1500 })
          result[name].version = browser.version()
        } finally {
          await browser.close()
        }
      } catch {
        result[name].ready = false
        result[name].failed = true
      }
    }
  }
  process.stdout.write(JSON.stringify(result))
}
