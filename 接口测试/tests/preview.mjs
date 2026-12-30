// Offline editor only. The developer preview has no runner, credentials or native methods.
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { previewHTML } from './iframe.mjs'
const dir = join(import.meta.dirname, '../.artifacts/preview')
if (process.argv.includes('--export')) {
  mkdirSync(dir, { recursive: true })
  for (const view of ['page', 'panel'])
    for (const theme of ['light', 'dark']) {
      writeFileSync(join(dir, view + '-' + theme + '.html'), previewHTML(view, theme))
    }
  console.log('可离线打开', join(dir, 'page-light.html'))
} else {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (req.method !== 'GET' || !['/', '/panel'].includes(url.pathname)) {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(previewHTML(url.pathname === '/panel' ? 'panel' : 'page', url.searchParams.get('theme')))
  })
  server.listen(Number(process.env.PORT || 4173), '127.0.0.1', () =>
    console.log('本页仅临时编辑，整页与侧栏预览 http://127.0.0.1:' + server.address().port + '/  /panel  /?theme=dark'),
  )
}
