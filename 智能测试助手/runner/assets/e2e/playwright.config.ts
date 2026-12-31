import { defineConfig } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const dir = process.env.WB_DIR
if (!dir) throw new Error('请通过 pnpm e2e 或桌面工作台运行')
const headless = process.env.WB_HEADLESS === 'true'
const smoke = process.env.WB_SMOKE === 'true'
// Chrome for Testing 161.0.8219.4 intermittently traps in ChromeMain on
// macOS at teardown. The supported stable channel uses a new temporary
// profile, just like bundled Chromium. Never attach to the personal browser.
const ego = !!process.env.WB_EGO_CLI
const channel = !ego && process.env.WB_BROWSER_CHANNEL
process.env.WB_BROWSER = ego ? 'ego' : channel || 'chromium'
type Engine = 'chromium' | 'firefox' | 'webkit'
const inputs: { profile?: { engine: Engine } }[] = smoke || ego ? [] : JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8'))
const engines = new Set(inputs.map((row) => row.profile?.engine ?? 'chromium'))
const workers = Number(process.env.WB_WORKERS) || 1
const size = { width: 1920, height: 1080 }
const browserEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:MIDSCENE_|OPENAI_|WB_)/i.test(key)))

const home = process.env.WB_FIREFOX_HOME
const firefoxEnv = home ? { ...browserEnv, HOME: home, CFFIXED_USER_HOME: home } : browserEnv
const resolveReporter = () =>
  createRequire(process.env.WB_SDK_ROOT ? join(process.env.WB_SDK_ROOT, 'package.json') : import.meta.url).resolve(
    '@midscene/web/playwright-reporter',
  )

export default defineConfig({
  testDir: import.meta.dirname,
  ...(inputs.some((row) => row.profile)
    ? {
        projects: [...engines].map((engine) => ({
          name: engine,
          grep: new RegExp('@workbench-' + engine + '$'),
          use: {
            browserName: engine,
            ...(engine === 'chromium'
              ? channel
                ? { channel }
                : {}
              : { channel: undefined, launchOptions: { env: engine === 'firefox' ? firefoxEnv : browserEnv, args: [] } }),
          },
        })),
      }
    : {}),
  testMatch: ego ? 'ego.spec.ts' : smoke ? 'smoke.spec.ts' : 'cases.spec.ts',
  outputDir: join(dir, 'playwright'),
  preserveOutput: process.env.WB_LOGIN_SOCKET ? 'never' : 'always',
  timeout: 180_000,
  retries: 0,
  workers,
  fullyParallel: workers > 1,
  forbidOnly: true,
  reporter:
    process.env.WB_AI !== 'true'
      ? [['./reporter.ts']]
      : [['./reporter.ts'], [resolveReporter(), { type: 'merged', outputFormat: 'single-html' }]],
  use: {
    browserName: 'chromium',
    headless,
    launchOptions: {
      env: browserEnv,
      // On this Mac the GPU process can stall Chrome teardown until the
      // watchdog terminates it. Limit software rendering to headed macOS.
      args: !headless && process.platform === 'darwin' ? ['--disable-gpu'] : [],
    },
    ...(channel && !inputs.some((row) => row.profile) ? { channel } : {}),
    navigationTimeout: 35_000,
    video: process.env.WB_LOGIN_SOCKET || process.env.WB_VIDEO === 'off' ? 'off' : { mode: 'on', size, fps: 30 },
    ...(headless ? { viewport: size, screen: size, deviceScaleFactor: 1 } : { viewport: null }),
  },
})
