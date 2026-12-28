import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
const root = resolve(import.meta.dirname, '../..')
const host = resolve(process.env.WORK_ROOT || join(root, '../../应用/chat'))
const dir = mkdtempSync(join(tmpdir(), 'api-work-'))
try {
  const file = join(dir, 'overlay.json')
  writeFileSync(
    file,
    JSON.stringify({
      Replace: { [join(host, 'internal/backend/test_api_package_test.go')]: join(import.meta.dirname, 'work_test.go') },
    }),
  )
  execFileSync('go', ['test', '-overlay=' + file, './internal/backend', '-run', '^TestAPIPluginInstall$', '-count=1', '-v'], {
    cwd: host,
    stdio: 'inherit',
    env: { ...process.env, API_PACKAGE: join(root, 'dist/test-api') },
  })
} finally {
  rmSync(dir, { recursive: true })
}
