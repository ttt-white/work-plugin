// Stage only Test's allowlisted scripts and locked, private browser tools.
// Browsers themselves remain optional and are installed by the trusted host.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { testRoot } from './build.mjs'
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
export async function buildTools(file, { offline = true } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'api-tools-')),
    root = join(temp, 'runner'),
    tools = join(root, 'tools')
  try {
    const { prepareRunner } = await import(pathToFileURL(join(testRoot, 'scripts/package-runner.mjs')).href)
    await prepareRunner(root)
    const versions = read(join(root, 'runtime/manifest.json'))
    assert.ok(Number(process.versions.node.split('.')[0]) >= versions.node, '私有工具的 Node 版本过低')
    mkdirSync(tools)
    const node = join(tools, 'node')
    copyFileSync(realpathSync(process.execPath), node)
    const nodeLicense = join(dirname(realpathSync(process.execPath)), '../LICENSE')
    copyFileSync(nodeLicense, join(tools, 'NODE-LICENSE.txt'))
    const packages = dirname(realpathSync(join(testRoot, 'node_modules/playwright')))
    for (const mod of ['playwright', 'playwright-core']) {
      const source = realpathSync(join(packages, mod))
      assert.equal(read(join(source, 'package.json')).version, versions.playwright)
      cpSync(source, join(tools, 'node_modules', mod), {
        recursive: true,
        filter: (p) => !relative(source, p).split(sep).includes('node_modules'),
      })
    }
    for (const area of ['base', 'midscene']) {
      const dest = join(tools, area)
      mkdirSync(dest)
      for (const name of ['package.json', 'package-lock.json']) copyFileSync(join(root, 'runtime', area, name), join(dest, name))
      execFileSync(
        'npm',
        [
          'ci',
          '--legacy-peer-deps',
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--no-bin-links',
          '--omit=dev',
          ...(offline ? ['--offline'] : []),
        ],
        { cwd: dest, stdio: 'inherit', env: { ...process.env, npm_config_registry: 'https://registry.npmjs.org/' } },
      )
    }
    for (const feature of ['base', 'playwright', 'midscene']) {
      execFileSync(
        node,
        ['--import=' + pathToFileURL(join(root, 'e2e/runtime-loader.mjs')).href, join(root, 'e2e/runtime-check.mjs'), feature],
        {
          cwd: root,
          stdio: ['ignore', 'pipe', 'inherit'],
          env: {
            HOME: temp,
            PATH: tools,
            WB_BASE_ROOT: join(tools, 'base'),
            WB_SDK_ROOT: join(tools, 'midscene'),
            WB_PLAYWRIGHT_ROOT: join(tools, 'node_modules/playwright'),
          },
        },
      )
    }
    for (const name of readdirSync(root, { recursive: true })) {
      const s = lstatSync(join(root, name))
      assert.ok(s.isDirectory() || s.isFile(), '网页工具仅允许普通文件')
    }
    mkdirSync(dirname(file), { recursive: true })
    const packed = join(temp, 'web-tools.zip')
    execFileSync('/usr/bin/zip', ['-q', '-r', '-X', packed, 'runner'], { cwd: temp })
    copyFileSync(packed, file)
    console.log('按需准备的网页组件', (statSync(file).size / 1048576).toFixed(1), 'MiB')
  } finally {
    rmSync(temp, { force: true, recursive: true })
  }
}
if (import.meta.main)
  await buildTools(resolve(import.meta.dirname, '../.artifacts/checks/web-tools.zip'), { offline: !process.argv.includes('--online') })
