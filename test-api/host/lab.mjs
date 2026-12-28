// Only creates a local development build under this plugin's dist/. Never
// touches Applications, an existing Work profile, or the original checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stage, verify } from './stage.mjs'
import { plugin, publishCopy } from './connected.mjs'
import { buildTools } from '../runner/web-tools.mjs'

const app = 'Work API Lab.app'
const profile = 'local.work.api-lab'
const digest = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')
function isolate(dir) {
  const config = join(dir, 'mygo.config.ts'),
    info = join(dir, 'internal/appinfo/profile.go')
  const next = readFileSync(config, 'utf8')
    .replace(/^import updates from .*$/m, '')
    .replace(/^\s*updates,\s*$/m, '')
    .replaceAll("'Work'", "'Work API Lab'")
    .replaceAll("'work'", "'work-api-lab'")
    .replaceAll("'com.ttjl.work'", "'" + profile + "'")
  assert.ok(next.includes("identifier: '" + profile + "'"))
  assert.doesNotMatch(next.replace(/^\s*\/\/.*$/gm, ''), /\bupdates\b|com\.ttjl\.(work|chat)/)
  const go = readFileSync(info, 'utf8')
    .replaceAll('"Work"', '"Work API Lab"')
    .replaceAll('"work"', '"work-api-lab"')
    .replaceAll(/"com\.ttjl\.(work|chat)"/g, '"' + profile + '"')
  assert.equal(go.split('"' + profile + '"').length, 3)
  assert.doesNotMatch(go, /com\.ttjl\.(work|chat)/)
  writeFileSync(config, next)
  writeFileSync(info, go)
}
async function buildLab() {
  assert.equal(process.platform + '-' + process.arch, 'darwin-arm64', '此开发包只适用于 Apple 芯片的 macOS')
  const temp = mkdtempSync(join(tmpdir(), 'lab-archive-'))
  const archive = join(temp, 'web-tools.zip')
  let work
  try {
    if (!process.argv.includes('--http-only')) await buildTools(archive, { offline: !process.argv.includes('--online') })
    work = stage({ lab: true, tools: process.argv.includes('--http-only') ? undefined : archive })
    const { dir, program } = work
    isolate(dir)
    const installer = verify(work, true)
    const env = { ...process.env, WORK_NATIVE_BUILD: '1', WORK_MACOS_SIGN: '0', WORK_EMBED_FRONTEND: '' }
    for (const key of Object.keys(env))
      if (key.startsWith('MYGO_UPDATER_') || key.startsWith('WORK_MACOS_KEYCHAIN')) delete env[key]
    const run = (tool, args) => execFileSync(tool, args, { cwd: dir, stdio: 'inherit', env })
    run('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', 'resources/darwin-arm64/bin/work', './cmd/work'])
    run('go', ['run', './scripts/pack-frontend'])
    run('node_modules/.bin/mygo', ['build', '-skip-build-command', '-sign', '-', '-skip-notarize', '-skip-dmg', '-o', 'lab'])
    const built = join(dir, 'lab/darwin-arm64', app)
    const check = (path) => {
      run('/usr/bin/codesign', ['--verify', '--deep', '--strict', path])
      const id = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(path, 'Contents/Info.plist')], {
        encoding: 'utf8',
      }).trim()
      assert.equal(id, profile)
      const data = join(path, 'Contents/Resources/work-testing')
      assert.equal(digest(join(data, 'workrunner')), digest(program), '构建更改了运行程序，无法校验')
      if (!process.argv.includes('--http-only')) assert.equal(digest(join(data, 'web-tools.zip')), digest(archive))
    }
    check(built)
    const packaged = join(built, 'Contents/Resources/work-testing/workrunner')
    const test = (file) =>
      execFileSync(process.execPath, ['--test', 'tests/' + file], {
        env: { ...env, API_LAB_PROGRAM: packaged },
        cwd: plugin,
        stdio: 'inherit',
      })
    test('runner.integration.mjs')
    if (!process.argv.includes('--http-only')) test('capture.mjs')
    const output = join(plugin, 'dist', process.argv.includes('--http-only') ? 'http-only' : 'work-1.7')
    // Both artifacts come from the same verified snapshot. Do not touch either
    // one until the signed app and its bundled runner have passed their tests.
    publishCopy(built, join(output, app), check)
    publishCopy(installer, join(output, 'test-api'))
    console.log('已验证独立开发版及配套插件', output)
  } finally {
    if (work) rmSync(work.dir, { recursive: true, force: true })
    rmSync(temp, { recursive: true, force: true })
  }
}
if (import.meta.main) await buildLab()
