import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
export const plugin = resolve(import.meta.dirname, '..')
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
