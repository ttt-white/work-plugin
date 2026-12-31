// Loaded by Node in the signed runner and Playwright workers. Keep package
// resolution local to this process. Do not modify NODE_PATH or global packages.
import { createRequire, registerHooks } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const parent = (dir) => dir && pathToFileURL(join(dir, 'package.json')).href
const runner = new URL('./', import.meta.url).href
const base = parent(process.env.WB_BASE_ROOT)
const sdk = parent(process.env.WB_SDK_ROOT)
const playwright = parent(process.env.WB_PLAYWRIGHT_ROOT)
// Node 24 uses the original parent for require() even when a hook supplies
// a parentURL. Resolve CJS exports before registering the hook to avoid recursion.
const cjs = new Map()
for (const [url, names] of [
  [playwright, ['playwright', 'playwright/test']],
  [sdk, ['@midscene/web/playwright', '@midscene/core/agent', '@midscene/core/device']],
  [base, ['js-yaml', 'dotenv']],
]) {
  if (!url) continue
  const from = createRequire(url)
  for (const name of names) cjs.set(name, from.resolve(name))
}
registerHooks({
  resolve(specifier, context, next) {
    const name = specifier === '@playwright/test' ? 'playwright/test' : specifier
    // require() supplies a Set on Node 24.2 and an array on Node 26.
    if (
      cjs.has(name) &&
      Array.from(context.conditions).includes('require') &&
      (name.startsWith('playwright') || context.parentURL?.startsWith(runner))
    )
      return next(cjs.get(name), context)
    // Playwright's package exports its test runner. Midscene's optional peer
    // @playwright/test must point to that same instance, including from CJS.
    if (playwright && ['playwright', 'playwright/test', '@playwright/test'].includes(specifier))
      return next(specifier === 'playwright' ? specifier : 'playwright/test', { ...context, parentURL: playwright })
    if (context.parentURL?.startsWith(runner)) {
      if (base && ['js-yaml', 'dotenv'].includes(specifier)) return next(specifier, { ...context, parentURL: base })
      if (sdk && specifier.startsWith('@midscene/')) return next(specifier, { ...context, parentURL: sdk })
    }
    return next(specifier, context)
  },
})
