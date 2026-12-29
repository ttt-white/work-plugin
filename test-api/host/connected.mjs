import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
export const plugin = resolve(import.meta.dirname, '..')
export const connected = join(plugin, 'dist/work-1.7/test-api')
// Use a sibling directory so a failed build leaves the last working copy intact.
export function publishCopy(source, target, prepare = () => {}) {
  const parent = dirname(target)
  mkdirSync(parent, { recursive: true })
  const temp = mkdtempSync(join(parent, '.api-build-')),
    next = join(temp, 'next'),
    old = join(temp, 'previous')
  try {
    cpSync(source, next, { recursive: true, verbatimSymlinks: true })
    prepare(next)
    if (existsSync(target)) renameSync(target, old)
    try {
      renameSync(next, target)
    } catch (e) {
      if (existsSync(old)) renameSync(old, target)
      throw e
    }
  } finally {
    if (existsSync(target) || !existsSync(old)) rmSync(temp, { recursive: true, force: true })
  }
  return target
}
export function connectedBundle(target = connected) {
  const source = join(plugin, 'dist/test-api')
  if (!existsSync(join(source, 'work-plugin.json'))) throw Error('请先执行 pnpm build')
  return publishCopy(source, target, (next) => {
    const file = join(next, 'work-plugin.json')
    const manifest = JSON.parse(readFileSync(file, 'utf8'))
    manifest.engines.work = '>=1.12.0'
    manifest.capabilities = ['testing:api', ...manifest.capabilities.filter((c) => c !== 'testing:api')]
    writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n')
  })
}
if (import.meta.main) console.log('已生成供接入接口测试服务的 Work 使用的安装目录', connectedBundle())
