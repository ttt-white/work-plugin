import type { Agent } from '@midscene/core'
import type { PlayWrightAiFixtureType } from '@midscene/web/playwright'
import { expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { Script } from 'node:vm'
import { configureAgent } from './agent'
import { observeCalls } from './api-flow'
import { credentialStore, loginToSite } from './login'
import { revealTarget } from './menu-visibility'
import { findNativeChoice, isChoiceSelected, type SelectRequest } from './native-select'
import { finalShot, monitorPage, readChecks, verifyPage } from './page-checks'
import { observeTargets, saveDraft, scrollTitle } from './record'
import { test as base } from './scheduled'
import { flushScrollEvents } from './scroll'
import { planningLimit } from './settings'
import { runYamlSteps, type CompletedYamlStep } from './yaml'

const dir = process.env.WB_DIR!
type Case = {
  profile?: { engine: string; width: number; height: number; color: 'light' | 'dark' }
  sites?: string[]
  id: string
  hasLogin?: boolean
  data?: string
  name: string
  url: string
  steps: string
  expected: string
  mode: string
  script: string
  yaml: string
}
const checks = readChecks(dir)
const cases: Case[] = JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8'))
// Load the CJS build to avoid re-entering semver's circular ESM imports on Node 24.2.
const modelTest = () => {
  const { PlaywrightAiFixture } = createRequire(import.meta.url)(
    '@midscene/web/playwright',
  ) as typeof import('@midscene/web/playwright')
  return base.extend<PlayWrightAiFixtureType>(PlaywrightAiFixture({ cache: false, replanningCycleLimit: planningLimit() }))
}
const ai = cases.some((c) => c.mode !== 'script') ? modelTest() : null

// Keep all tests on one worker configuration so Playwright runs interleaved
// AI and script cases in registration order. Credentials are removed while
// an explicitly trusted local script is active, including for mixed batches.
async function withoutModel(run: () => Promise<void>) {
  const settings = Object.entries(process.env).filter(
    ([key]) => key.startsWith('MIDSCENE_') || key.startsWith('OPENAI_') || key === 'WB_LOGIN_SOCKET',
  )
  for (const [key] of settings) delete process.env[key]
  try {
    await run()
  } finally {
    for (const [key, value] of settings) process.env[key] = value
  }
}
async function open(page: Page, url: string) {
  await base.step(`打开 ${url}`, async () => {
    const browser = page.context().browser()
    if (browser) {
      const viewport = await page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
        color: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
        scale: window.devicePixelRatio,
      }))
      base.info().annotations.push({
        type: 'workbench:snapshot',
        description: JSON.stringify({
          ...viewport,
          engine: browser.browserType().name(),
          version: browser.version(),
          platform: process.platform + '-' + process.arch,
        }),
      })
    }
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' })
    if (response && !response.ok()) throw new Error(`页面返回 HTTP ${response.status()}`)
  })
}
async function runCase(
  page: Page,
  index: number,
  row: Case,
  execute: (yaml: CompletedYamlStep[]) => Promise<void>,
  agent?: Agent,
) {
  const yaml: CompletedYamlStep[] = []
  const socket = process.env.WB_LOGIN_SOCKET
  let capture = !row.hasLogin
  const monitor = () => monitorPage(page, row.url, checks)
  let watched = capture ? await monitor() : undefined
  let observations: Awaited<ReturnType<typeof observeTargets>> | undefined
  const watchActions = (current: boolean) =>
    observeTargets(
      page,
      current,
      async (pos) => {
        await base.step(scrollTitle(pos), async () => {})
      },
      !!agent,
    )
  const observe = () => (process.env.WB_API_FLOW === '1' ? observeCalls(page, row.url, dir, index, row.sites) : undefined)
  let finishFlow = capture ? observe() : undefined
  let completed = false
  // Start manual recording after login, or before opening the page for other
  // cases in mixed batches. Never record the protected navigation on failure.
  async function record() {
    if (process.env.WB_VIDEO === 'off') return
    const started = Date.now()
    if (socket)
      await page.screencast.start({ path: join(dir, 'case-' + index + '.webm'), size: { width: 1920, height: 1080 }, fps: 30 })
    base.info().annotations.push({ type: 'workbench:video-start', description: String(started) })
  }
  try {
    if (capture) await record()
    if (capture) observations = await watchActions(false)
    await open(page, row.url)
    if (row.hasLogin) {
      await base.step('网站登录 · 使用本机' + credentialStore, () =>
        loginToSite(page, { socket: socket!, index, id: row.id, url: row.url }),
      )
      capture = true
      watched = await monitor()
      finishFlow = observe()
      await record()
      observations = await watchActions(true)
    }
    if (agent && observations) {
      const { search } = observations
      configureAgent(
        agent,
        (request) => selectOption(page, request),
        (request) => search(() => revealTarget(page, request)),
      )
    }
    await execute(yaml)
    // Keep the network observer active through the last rendered scroll.
    // Infinite lists can issue their final request inside this frame.
    if (!page.isClosed()) await base.step('workbench:flush-scroll', () => flushScrollEvents(page))
    if (checks.mocks?.length || checks.accessibility) await base.step('验证 · 页面检查', () => verifyPage(page, checks, watched))
    completed = true
  } finally {
    if (watched && (checks.evidence || checks.mocks?.length))
      base.info().annotations.push({ type: 'workbench:evidence', description: JSON.stringify(watched.counters) })
    finishFlow?.()
    if (agent && capture) {
      try {
        saveDraft(dir, index, agent, observations?.events ?? [], completed && row.mode === 'ai' ? row.expected : '', yaml)
      } catch {
        await base.step('脚本草稿保存失败，将尝试从回放恢复', async () => {})
      }
    }
    if (!capture) await page.close().catch(() => {})
    try {
      if (capture && !page.isClosed() && (process.env.WB_SCREENSHOT_POLICY !== 'failure' || !completed || checks.visual)) {
        const shot = finalShot(page, checks, join(dir, 'case-' + index + '.png'))
        // Never replace the primary failure or fall back to an unmasked image.
        if (completed) await shot
        else await shot.catch(() => {})
      }
    } finally {
      if (socket && capture && process.env.WB_VIDEO !== 'off') await page.screencast.stop().catch(() => {})
    }
  }
}
function compile(body: string, hasData = false) {
  // Interpret only the user's own script, never a model response. Generated
  // scripts are deterministic templates and require explicit adoption.
  const js = stripTypeScriptTypes(`(async (page, expect, test, context${hasData ? ', data' : ''}) => {\n${body}\n})`)
  return new Script(js, { filename: '用例脚本.ts', lineOffset: -1 }).runInThisContext() as (
    page: Page,
    assert: typeof expect,
    test: typeof base,
    context: ReturnType<Page['context']>,
    data: unknown,
  ) => Promise<void>
}
async function selectOption(page: Page, request: SelectRequest) {
  const option = await page.evaluate(findNativeChoice, request)
  if (!option) return null
  if (!option.selected) await page.locator(option.selector).selectOption({ label: option.label }, { timeout: 5000 })
  if (!(await page.evaluate(isChoiceSelected, option))) throw Error('下拉选项未生效，请检查页面是否重新加载或重置选项')
  return option
}
for (const [index, row] of cases.entries()) {
  base.describe('用例 ' + (index + 1), () => {
    if (checks.mocks?.length) base.use({ serviceWorkers: 'block' })
    if (row.profile) {
      const { width, height, color } = row.profile
      base.use({ viewport: { width, height }, screen: { width, height }, colorScheme: color, deviceScaleFactor: 1 })
    }
    const detail = { tag: '@workbench-' + (row.profile?.engine ?? 'chromium') }
    const title = `${index + 1} · ${row.name}`
    if (row.mode === 'script') {
      base(title, detail, async ({ page, context }) => {
        const run = compile(row.script, !!row.data)
        await runCase(page, index, row, () =>
          withoutModel(() => run(page, expect, base, context, row.data ? JSON.parse(row.data) : undefined)),
        )
      })
    } else if (ai && row.mode === 'yaml') {
      ai(title, detail, async ({ page, runYaml, agentForPage }) => {
        const agent = await agentForPage()
        await runCase(
          page,
          index,
          row,
          async (yaml) => {
            await runYamlSteps(
              row.yaml,
              row.data,
              (text, run) => ai.step(text, run),
              (source) => runYaml(source),
              yaml,
            )
          },
          agent,
        )
      })
    } else if (ai) {
      ai(title, detail, async ({ page, act, assert, agentForPage }) => {
        const agent = await agentForPage()
        await runCase(
          page,
          index,
          row,
          async () => {
            for (const step of row.steps
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean)) {
              await ai.step(step, () => act(step))
            }
            await ai.step(`验证 · ${row.expected}`, async () => {
              await assert(row.expected)
            })
          },
          agent,
        )
      })
    }
  })
}
