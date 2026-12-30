// Private pipes and disposable loopback fixtures for developer tests only.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'

export const binary = process.env.API_LAB_PROGRAM || resolve(import.meta.dirname, '../.artifacts/checks/workrunner')
export const makeScope = () => randomBytes(32).toString('hex')
export async function openRunner(t, program = binary, env = {}) {
  const home = mkdtempSync(join(tmpdir(), 'test-api-home-'))
  const proc = spawn(program, [home], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { HOME: home, PATH: process.env.PATH, NO_PROXY: '127.0.0.1,localhost', TMPDIR: tmpdir(), ...env },
  })
  let seq = 0
  const pending = new Map(),
    responses = createInterface({ input: proc.stdout })
  const done = once(proc, 'exit')
  proc.on('exit', () => {
    for (const r of pending.values()) r.reject(Error('Work 测试服务提前结束'))
  })
  responses.on('line', (line) => {
    const { Seq, Data, Error: err } = JSON.parse(line),
      r = pending.get(Seq)
    if (!r) return
    pending.delete(Seq)
    clearTimeout(r.timer)
    if (err) r.reject(Error(err))
    else r.resolve(Data)
  })
  t.after(async () => {
    proc.stdin.end()
    const timer = setTimeout(() => proc.kill(), 2500)
    try {
      await done
    } finally {
      clearTimeout(timer)
      rmSync(home, { force: true, recursive: true })
    }
  })
  const scope = makeScope(),
    frame = makeScope().slice(0, 20)
  async function call(Method, Params = {}, extra = {}) {
    if (Method === 'testing.api.debug' && extra.Approved && !Params.debug.previewKey) {
      const { approval } = await call(Method, Params, { ...extra, Approved: false })
      Params = { ...Params, debug: { ...Params.debug, previewKey: approval.previewKey } }
    }
    const Seq = ++seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(Seq)
        reject(Error('超时 ' + Method))
      }, 15000)
      timer.unref()
      pending.set(Seq, { resolve, reject, timer })
      proc.stdin.write(JSON.stringify({ Seq, Scope: scope, Frame: frame, Kind: 'api', Method, Params, ...extra }) + '\n')
    })
  }
  const hello = await call('hello')
  if (hello.protocol !== 'work.testing/1') throw Error('测试服务协议不匹配')
  return { home, call, scope, frame, hello }
}
export async function orders(t) {
  const log = []
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const p of req) parts.push(p)
    const body = Buffer.concat(parts).toString()
    log.push({ url: req.url, method: req.method, body })
    res.setHeader('Content-Type', 'application/json')
    res.setHeader('X-Local-Trace', 'debug-only-marker')
    if (req.url === '/redirect') {
      res.writeHead(302, { Location: '/unexpected' })
      res.end()
      return
    }
    if (req.url === '/slow') await wait(800)
    if (req.url === '/large') {
      res.end('x'.repeat(4 * 1024 * 1024 + 1))
      return
    }
    if (req.url === '/spec') {
      res.end(JSON.stringify(spec(base)))
      return
    }
    if (req.method === 'POST' && req.url === '/orders') {
      res.writeHead(201)
      res.end(JSON.stringify({ data: body.includes('missing') ? {} : { id: 'temporary-' + log.length } }))
      return
    }
    res.end(
      JSON.stringify({
        code: 0,
        data: { state: req.url.startsWith('/orders/2') ? 'refunded' : 'paid' },
        detail: 'response-only-marker',
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return { base, log }
}
export function spec(base) {
  return {
    openapi: '3.0.3',
    info: { title: '订单接口', version: '1' },
    servers: [{ url: base }],
    paths: {
      '/orders/{id}': {
        get: {
          summary: '查询订单',
          tags: ['订单'],
          parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
          responses: {
            200: { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } },
          },
        },
      },
      '/orders': { post: { summary: '创建订单', tags: ['订单'], responses: { 201: { description: '创建成功' } } } },
    },
    components: {
      schemas: {
        Order: {
          type: 'object',
          required: ['data'],
          properties: { data: { type: 'object', properties: { state: { type: 'string' } } } },
        },
      },
    },
  }
}
export async function until(fn, done, limit = 8000) {
  const deadline = Date.now() + limit
  let value
  do {
    value = await fn()
    if (done(value)) return value
    await wait(50)
  } while (Date.now() < deadline)
  throw Error('条件未满足 ' + JSON.stringify(value)?.slice(0, 300))
}
