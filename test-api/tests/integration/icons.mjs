// Render the real Work catalog, details, menu and side panel. Nothing is installed.
import { test } from 'node:test'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import tailwindcss from '@tailwindcss/vite'
import { chromium, webkit } from 'playwright'
import { build } from 'vite'
import { rasterize } from '../icon.mjs'

const root = resolve(import.meta.dirname, '../..')
const app = resolve(process.env.WORK_ROOT || join(root, '../../应用/chat'))
const dir = join(root, 'dist/test-api'),
  out = join(root, 'dist/icons')
const manifest = JSON.parse(readFileSync(join(dir, 'work-plugin.json'), 'utf8'))
const panel = manifest.contributes.panels.find((p) => p.id === manifest.leftSidebar[0].panel)
assert.equal(panel.icon, 'test-api')
const file = panel.icon + '.svg'
const vector = readFileSync(join(dir, file))
assert.deepEqual(vector, readFileSync(join(root, 'src', file)))
assert.deepEqual(vector, readFileSync(join(app, 'src/chat/icons', file)))
mkdirSync(out, { recursive: true })

test('插件图标的 512 px 透明 PNG 与 SVG 一致', async () => {
  const rendered = await rasterize()
  const supplied = readFileSync(join(dir, 'assets/icon.png'))
  assert.equal(supplied.readUInt32BE(16), 512)
  assert.equal(supplied.readUInt32BE(20), 512)
  assert.equal(supplied[25], 6)
  assert.ok(rendered.get(512).equals(supplied), '图标已修改，请运行 pnpm icon 和 pnpm build')
})

const entry = join(app, 'src/chat/plugins/api-icon-preview.tsx')
const show = `
import {createRoot} from 'react-dom/client'
import {resolvePanelIcon,PanelIcon} from './icons'
import {PluginMark} from './market-artwork'
import '../../styles/index.css'
const icon=${JSON.stringify(panel.icon)}
const Icon=resolvePanelIcon(icon)
const panels=[{kind:'panels',icon}]
const item=manifest=>({row:{release:{manifest}},types:['panel'],categories:['panels'],palettes:[]})
createRoot(document.querySelector('main')).render(['light','dark'].map(theme=><section key={theme} className={theme}>
 <div><span className="app-rail-button" data-active="true"><Icon/></span>${manifest.name}</div>
 <span className="app-right-activity-icon"><PanelIcon name={icon}/></span>
 <Icon size={20}/><Icon size={24}/>
 <PluginMark entry={item({items:[],listing:{contributes:panels}})}/>
 <PluginMark large entry={item({items:panels})}/>
</section>))
`
const result = await build({
  root: app,
  configFile: false,
  envDir: false,
  publicDir: false,
  logLevel: 'error',
  resolve: { alias: { '@': join(app, 'src') } },
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  plugins: [
    tailwindcss(),
    {
      name: 'work-api-icon-preview',
      resolveId(id) {
        if (id === entry) return id
      },
      load(id) {
        if (id === entry) return show
      },
    },
  ],
  build: { write: false, lib: { entry, name: 'WorkIcon', formats: ['iife'] } },
})
const output = (Array.isArray(result) ? result[0] : result).output
const code = output.find((f) => f.type === 'chunk').code
const sheet = output.find((f) => f.fileName.endsWith('.css')).source

for (const engine of [webkit, chromium])
  test(engine.name() + ' · Work 菜单、侧栏、列表与详情，明暗主题离线解码', async (t) => {
    const browser = await engine.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ offline: true, viewport: { width: 510, height: 232 }, deviceScaleFactor: 2 })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) errors.push(req.url())
    })
    page.setDefaultTimeout(6000)
    await page.setContent('<!doctype html><meta charset="utf-8"><main></main>')
    await page.addStyleTag({ content: sheet })
    await page.addStyleTag({
      content: `
  section {--background:#fff;--foreground:#1c1c20; display:flex;align-items:center;justify-content:space-between;height:116px;padding:0 26px;background:var(--background);color:var(--foreground)}
  section.dark {--background:#191a1e;--foreground:#f3f4f5}
  section div {display:flex;align-items:center;gap:9px;font-size:14px;font-weight:600}
 `,
    })
    await page.addScriptTag({ content: code })
    const marks = page.locator('svg[data-brand="test-api"][aria-hidden="true"]')
    await marks.first().waitFor()
    const sizes = await marks.evaluateAll(async (nodes) => {
      await document.fonts.ready
      return Promise.all(
        nodes.map(async (node) => {
          const src = node.querySelector('image').href.baseVal
          if (!src.startsWith('data:image/svg+xml')) throw Error('图标未随 Work 打包')
          const image = new Image()
          image.src = src
          await image.decode()
          const rect = node.getBoundingClientRect()
          return rect.width === rect.height ? rect.width : 0
        }),
      )
    })
    assert.deepEqual(sizes, [16, 16, 20, 24, 36, 80, 16, 16, 20, 24, 36, 80])
    assert.deepEqual(errors, [])
    await page.screenshot({ path: join(out, 'work-' + engine.name() + '.png') })
  })
