import type { Page, Request, Response } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Only the shape of an allowed application call leaves the browser worker.
// Never inspect payloads, cookies, authentication headers or response content.
export interface ObservedCall {
  origin?: string
  method: string
  path: string
  query: string[]
  body: boolean
  at: number
  status: number
  elapsed: number
  failed: boolean
}
export interface Traffic {
  calls: ObservedCall[]
  truncated: boolean
}
const methods = new Set(['GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT', 'DELETE'])
const sensitive =
  /auth|login|logout|log[-_]?in|sign[-_]?(?:in|out|up)|register|passwd|password|session|token|secret|cookie|csrf|xsrf|credential|api[-_]?key|captcha|sso|oauth|otp|reset[-_]?pass|signature/i
const staticFile = /\.(?:m?js|css|map|html?|ico|png|jpe?g|gif|webp|avif|svg|woff2?|ttf|mp[34]|webm|wasm)$/i
const routeWord = /^(?:[a-zA-Z][a-zA-Z_-]{0,31}|v\d{1,3})$/
const queryName = /^[a-zA-Z_][a-zA-Z0-9_.[\]-]{0,47}$/

export function flowCollector(entry: string, sites: string[] = []) {
  const origin = new URL(entry).origin
  const allowed = new Set([origin, ...sites])
  const traffic: Traffic = { calls: [], truncated: false }
  const pending = new Map<unknown, ObservedCall>()
  function start(id: unknown, type: string, method: string, raw: string, body: boolean, at = Date.now()) {
    if (!/^(fetch|xhr)$/i.test(type) || !methods.has(method) || raw.length > 16384 || !URL.canParse(raw)) return
    const u = new URL(raw)
    if (!allowed.has(u.origin) || u.username || u.password || !/^https?:$/.test(u.protocol)) return
    if (staticFile.test(u.pathname) || sensitive.test(u.pathname) || u.pathname.startsWith('//')) return
    // Numeric IDs, UUIDs, encoded values, opaque identifiers and emails become
    // required parameters. Drop sensitive routes and query names altogether.
    let count = 0
    const path = u.pathname
      .split('/')
      .map((s) => (!s || routeWord.test(s) ? s : '{param' + ++count + '}'))
      .join('/')
    const query = [...u.searchParams.keys()]
    if (query.some((name) => sensitive.test(name) || !queryName.test(name))) return
    if (traffic.calls.length >= 200 || path.length > 1024 || query.length > 64) {
      traffic.truncated = true
      return
    }
    const call: ObservedCall = { method, path, query, body, at, status: 0, elapsed: 0, failed: false }
    if (u.origin !== origin) call.origin = u.origin
    traffic.calls.push(call)
    pending.set(id, call)
    return call
  }
  function finish(id: unknown, status: number, at = Date.now()) {
    const call = pending.get(id)
    if (!call) return
    call.status = status
    call.failed = status === 0
    call.elapsed = Math.max(0, at - call.at)
    pending.delete(id)
  }
  return { traffic, start, finish }
}

export function saveTraffic(dir: string, index: number, traffic?: Traffic) {
  if (!traffic) return
  try {
    writeFileSync(join(dir, 'flow-' + index + '.json'), JSON.stringify(traffic), { mode: 0o600, flag: 'wx' })
  } catch {
    // A missing observation must not change the result of the E2E test.
  }
}

export function observeCalls(page: Page, entry: string, dir: string, index: number, sites?: string[]) {
  const flow = flowCollector(entry, sites)
  const issued = (req: Request) => {
    if (req.redirectedFrom()) return
    const method = req.method()
    const body = !['GET', 'HEAD', 'OPTIONS'].includes(method)
    const call = flow.start(req, req.resourceType(), method, req.url(), body)
    if (call && body) {
      // Unknown length remains pending for explicit review. No body is read.
      void req
        .headerValue('content-length')
        .then((length) => {
          if (length === '0' || (length == null && method === 'DELETE')) call.body = false
        })
        .catch(() => {})
    }
  }
  const response = (res: Response) => flow.finish(res.request(), res.status())
  const failed = (req: Request) => flow.finish(req, 0)
  page.on('request', issued)
  page.on('response', response)
  page.on('requestfailed', failed)
  return () => {
    page.off('request', issued)
    page.off('response', response)
    page.off('requestfailed', failed)
    saveTraffic(dir, index, flow.traffic)
  }
}
