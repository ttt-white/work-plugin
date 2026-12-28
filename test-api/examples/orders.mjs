// Optional offline fixture for the examples. Only this process holds its simulated orders.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
const spec = JSON.parse(read('orders.openapi.json'))
const form = read('orders.html')
export async function startOrders({ port = 0, extra = '', onCall = () => {} } = {}) {
  // The optional second origin is only for the capture isolation test.
  if (extra && !/^http:[/][/]127[.]0[.]0[.]1:[0-9]+$/.test(extra)) throw Error('只接受本地示例站点')
  let sequence = 34000,
    broken = false
  const server = createServer(async (req, res) => {
    const reply = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    if (req.headers.host !== new URL(base).host || (req.headers.origin && req.headers.origin !== base))
      return reply(403, { error: '请使用本地示例地址' })
    const route = req.url.split('?')[0]
    if (req.method === 'GET' && route === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      return res.end(form.replace('/* extra */', extra ? 'await fetch(' + JSON.stringify(extra + '/outside') + ')' : ''))
    }
    if (req.method === 'GET' && route === '/openapi.json') return reply(200, { ...spec, servers: [{ url: base }] })
    if (req.method === 'GET' && route === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      return
    }
    if (req.method === 'POST' && route === '/orders') {
      let body = '',
        item
      try {
        req.setEncoding('utf8')
        for await (const chunk of req) {
          body += chunk
          if (body.length > 8192) return reply(413, { error: '请使用简短的示例数据' })
        }
        item = JSON.parse(body).item
      } catch {
        return reply(400, { error: '请填写 JSON' })
      }
      if (typeof item !== 'string' || !item.trim()) return reply(400, { error: '请填写 item' })
      const id = ++sequence,
        missing = broken && item === 'alpha'
      onCall({ method: 'POST', item, id, missing })
      return reply(201, { data: missing ? {} : { id } })
    }
    const match = /^[/]orders[/]([0-9]+)$/.exec(route)
    if (req.method === 'GET' && match) {
      const id = Number(match[1])
      onCall({ method: 'GET', id })
      if (id === 1001 || id === 1002 || (id > 34000 && id <= sequence))
        return reply(200, { code: 0, data: { state: id === 1002 ? 'refunded' : 'paid' } })
    }
    return reply(404, { error: '没有这个示例订单或路径' })
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  return {
    base,
    url: base + '/',
    breakFirst(value) {
      broken = value
    },
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
if (import.meta.main) {
  const demo = await startOrders({
    port: Number(new URL(spec.servers[0].url).port),
    onCall: (entry) => console.log(entry.method, entry.id, entry.missing ? '省略 data.id' : ''),
  })
  console.log('订单示例', demo.url, '· 接口文档', demo.base + '/openapi.json')
  console.log('输入 missing 回车，创建 alpha 时省略订单号。输入 ok 恢复，输入 quit 退出。')
  const lines = createInterface({ input: process.stdin })
  lines.on('line', (line) => {
    const cmd = line.trim()
    if (cmd === 'missing' || cmd === 'ok') {
      demo.breakFirst(cmd === 'missing')
      console.log(cmd === 'missing' ? '已开启缺少订单号的场景' : '已恢复正常下单')
    }
    if (cmd === 'quit') lines.close()
  })
  lines.on('close', () => demo.close())
}
