// Only screenshots from disposable fixtures. Never read local workspaces or previous runs.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
const root = resolve(import.meta.dirname, '..')
const scratch = mkdtempSync(join(tmpdir(), 'work-order-gallery-'))
try {
  const run = (...args) =>
    execFileSync(process.execPath, ['--test', ...args], {
      cwd: root,
      env: { ...process.env, WORK_API_SHOTS: scratch },
      stdio: 'inherit',
    })
  run('--test-name-pattern', '侧栏进度', 'tests/panel.browser.mjs')
  run('tests/runner-ui.mjs')
  const out = join(root, 'src/assets')
  mkdirSync(out, { recursive: true })
  for (const [source, name] of [
    ['orders-demo', 'cover'],
    ['report', 'report'],
    ['panel', 'panel'],
  ]) {
    copyFileSync(join(scratch, source + '.png'), join(out, name + '.png'))
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
