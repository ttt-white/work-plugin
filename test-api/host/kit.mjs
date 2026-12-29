// A portable, local macOS kit. Build it from the already verified Lab output,
// without bundling any source directories, test logs, user data or local settings.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connected, plugin } from './connected.mjs'

assert.equal(process.platform + '-' + process.arch, 'darwin-arm64')
const dist = join(plugin, 'dist')
const source = join(dist, 'work-1.7')
const app = 'Work API Lab.app'
const title = 'Work API Lab'
const zip = 'test-api-mac-arm64.zip'
const read = (path) => readFileSync(path, 'utf8')
const manifest = JSON.parse(read(join(connected, 'work-plugin.json')))
assert.ok(manifest.id === 'test-api' && manifest.capabilities.includes('testing:api'))
assert.equal(manifest.contributes.panels[0].icon, 'test-api')
const spec = read(join(plugin, 'README.md'))
const samples = spec.slice(spec.indexOf('## 用本地订单验证'), spec.indexOf('## 图标和界面'))
assert.ok(samples.startsWith('## 用本地订单验证') && samples.includes('## 数据与权限'))
const quickStart = [
  '# 接口测试 · ' + manifest.version,
  '![接口测试](test-api/test-api.svg)',
  '此包适用于 Apple 芯片 Mac，采用本地临时签名，未公证。应用使用独立配置和测试凭据，不替换正式版 Work。',
  '1. 打开同目录的 **Work API Lab.app**，选择一个本地项目。',
  '2. 在「插件市场 → 添加插件 → 从文件夹」选择本目录中的 **test-api** 文件夹。',
  '3. 进入「接口测试 → 权限」，为接口测试选择「允许全部 Work 项目」，在左侧菜单打开「接口测试」。',
  '4. 可以直接编写 HTTP 请求。普通接口调试和回归不依赖 Node.js、浏览器或模型。',
  '',
  samples
    .replace('在插件源码目录', '在解压后的 Work API Lab 目录')
    .replace('pnpm demo', 'node examples/orders.mjs')
    .replace('也可直接运行 `node examples/orders.mjs`。', ''),
]
  .map((line, i) => (i < 3 ? line + '\n' : line))
  .join('\n')
const temp = mkdtempSync(join(dist, '.api-kit-'))
try {
  const kit = join(temp, title)
  mkdirSync(join(kit, 'examples'), { recursive: true })
  for (const name of ['orders.mjs', 'orders.html', 'orders.openapi.json', 'orders-source.json']) {
    copyFileSync(join(plugin, 'examples', name), join(kit, 'examples', name))
  }
  for (const file of [app, 'test-api']) cpSync(join(source, file), join(kit, file), { recursive: true, verbatimSymlinks: true })
  writeFileSync(join(kit, 'README.md'), quickStart)
  const run = (file, args) => execFileSync(file, args, { cwd: temp, stdio: 'inherit' })
  run('/usr/bin/zip', ['-Xqry', zip, title])
  run('/usr/bin/ditto', ['-x', '-k', zip, 'check'])
  const unpacked = join(temp, 'check', title)
  run('/usr/bin/diff', ['-qr', kit, unpacked])
  const verify = join(unpacked, app)
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', verify])
  assert.equal(
    execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(verify, 'Contents/Info.plist')], {
      encoding: 'utf8',
    }).trim(),
    'local.work.api-lab',
  )
  renameSync(join(temp, zip), join(dist, zip))
  console.log('已解压核对文件和签名', join(dist, zip))
} finally {
  rmSync(temp, { recursive: true })
}
