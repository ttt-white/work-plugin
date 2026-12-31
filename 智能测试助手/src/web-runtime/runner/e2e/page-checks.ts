import type { Page } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

type Rule = { method: string; path: string; delay: number; status: number; body: string }
export type Checks = { mocks?: Rule[]; visual?: { masks?: string[] }; evidence?: boolean; accessibility?: boolean }
export function readChecks(dir: string): Checks {
  const path = join(dir, 'checks.json')
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

// Called inside a fresh browser context. Ignore pages, scripts, images and
// third-party requests. Service workers are blocked for mocked suites.
export async function monitorPage(page: Page, entry: string, checks: Checks) {
  const rules = checks.mocks ?? []
  const counters = { console: 0, exceptions: 0, network: 0, mockHits: 0 }
  const hits = new Set<number>()
  if (checks.evidence) {
    page.on('console', (message) => {
      if (message.type() === 'error') counters.console++
    })
    page.on('pageerror', () => {
      counters.exceptions++
    })
    page.on('requestfailed', () => {
      counters.network++
    })
    page.on('response', (response) => {
      if (response.status() >= 400) counters.network++
    })
  }
  if (rules.length) {
    const site = new URL(entry).origin
    await page.context().route(
      (url) => url.origin === site,
      async (route) => {
        const req = route.request(),
          url = new URL(req.url())
        if (!['fetch', 'xhr'].includes(req.resourceType())) return route.fallback()
        let pathname: string
        try {
          pathname = decodeURI(url.pathname)
        } catch {
          return route.fallback()
        }
        const index = rules.findIndex((r) => r.method === req.method() && r.path === pathname)
        if (index < 0) return route.fallback()
        const rule = rules[index]
        hits.add(index)
        counters.mockHits++
        if (rule.delay) await wait(rule.delay)
        if (page.isClosed()) return
        if (!rule.status) await route.abort('timedout')
        else await route.fulfill({ status: rule.status, body: rule.body, contentType: 'application/json; charset=utf-8' })
      },
    )
  }
  return { counters, missing: () => rules.findIndex((_, i) => !hits.has(i)) }
}

// A conservative local audit. Limit contrast checks to opaque, solid colors
// and report only counts; the document and form values stay inside the page.
export function accessiblePage() {
  const report = { labels: 0, buttons: 0, keyboard: 0, contrast: 0 }
  function visible(node: HTMLElement) {
    const s = getComputedStyle(node)
    return (
      node.getClientRects().length > 0 &&
      s.visibility === 'visible' &&
      s.opacity !== '0' &&
      !node.closest('[hidden],[inert],[aria-hidden=true]')
    )
  }
  function named(node: HTMLElement) {
    if (node.getAttribute('aria-label')?.trim() || node.title.trim()) return true
    if (
      node
        .getAttribute('aria-labelledby')
        ?.split(/\s+/)
        .some((id) => document.getElementById(id)?.textContent?.trim())
    )
      return true
    if (node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) {
      if (node instanceof HTMLInputElement && ['button', 'submit', 'reset', 'image'].includes(node.type))
        return Boolean(node.value || node.alt || node.type === 'submit' || node.type === 'reset')
      return Array.from(node.labels ?? []).some((el) => el.textContent?.trim())
    }
    return !!(node.innerText?.trim() || node.querySelector('img[alt]:not([alt=""])'))
  }
  function luminance(color: string) {
    const m = color.match(/^rgb\((\d+), (\d+), (\d+)\)$/)
    if (!m) return undefined
    const [r, g, b] = m.slice(1).map((n) => {
      const v = Number(n) / 255
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
    return r * 0.2126 + g * 0.7152 + b * 0.0722
  }
  for (const node of Array.from(document.querySelectorAll<HTMLElement>('input,select,textarea,button,[role=button],a[href]'))) {
    if (!visible(node) || node.matches(':disabled')) continue
    if (!named(node)) {
      if (node.matches('button,[role=button],a[href]')) report.buttons++
      else report.labels++
    }
    if (node.matches('[role=button]') && node.tabIndex < 0) report.keyboard++
  }
  const textNodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const seen = new Set<HTMLElement>()
  while (textNodes.nextNode()) {
    const node = textNodes.currentNode.parentElement
    if (!node || seen.has(node) || !textNodes.currentNode.textContent?.trim() || !visible(node)) continue
    seen.add(node)
    const s = getComputedStyle(node),
      fg = luminance(s.color)
    if (fg === undefined) continue
    let parent: HTMLElement | null = node,
      bg: number | undefined
    while (parent) {
      const ps = getComputedStyle(parent)
      if (ps.backgroundImage !== 'none' || ps.opacity !== '1') break
      bg = luminance(ps.backgroundColor)
      if (bg !== undefined || ps.backgroundColor !== 'rgba(0, 0, 0, 0)') break
      parent = parent.parentElement
    }
    if (bg === undefined) continue
    const large = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.667 && Number(s.fontWeight) >= 700)
    if ((Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) < (large ? 3 : 4.5)) report.contrast++
  }
  return report
}
export async function verifyPage(page: Page, checks: Checks, monitor: Awaited<ReturnType<typeof monitorPage>> | undefined) {
  const missing = monitor?.missing() ?? -1
  if (missing >= 0) throw Error('网络模拟 · 第 ' + (missing + 1) + ' 条规则未命中，请检查方法和同站路径')
  if (checks.accessibility) {
    const r = await page.evaluate(accessiblePage)
    if (Object.values(r).some(Boolean))
      throw Error(
        '可访问性 · 缺少标签 ' +
          r.labels +
          ' · 按钮或链接无名称 ' +
          r.buttons +
          ' · 键盘不可达 ' +
          r.keyboard +
          ' · 文字对比度不足 ' +
          r.contrast,
      )
  }
}
export async function finalShot(page: Page, checks: Checks, path: string) {
  if (!checks.visual) {
    await page.screenshot({ path, timeout: 5000 }).catch(() => {})
    return
  }
  const masks = []
  for (const selector of checks.visual.masks ?? []) {
    const locator = page.locator('css=' + selector)
    if (!(await locator.count().catch(() => 0))) throw Error('视觉回归 · 遮罩选择器无效或未匹配元素')
    masks.push(locator)
  }
  await page.screenshot({ path, mask: masks, caret: 'hide', animations: 'disabled', timeout: 8000, scale: 'css' })
}
