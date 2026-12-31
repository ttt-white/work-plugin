import type { Agent } from '@midscene/core'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { buildDraft, readTarget, type Observation } from './draft.ts'
import { installScrollRecorder, sameGesture, scrollPosition, type ScrollPosition } from './scroll.ts'
import type { CompletedYamlStep } from './yaml.ts'

// Inject only after the protected login navigation has finished.
export function installTargetRecorder() {
  let frame = ''
  if (window !== window.top) {
    const owner = window.frameElement
    if (window.parent !== window.top || !owner) return
    const id = owner.getAttribute('data-testid')
    if (id) frame = 'iframe[data-testid="' + CSS.escape(id) + '"]'
    else if (owner.id) frame = 'iframe#' + CSS.escape(owner.id)
    if (!frame || window.parent.document.querySelectorAll(frame).length !== 1) return
  }
  const identify = (node: Element) => {
    const testid = node.getAttribute('data-testid')
    if (testid && document.querySelectorAll('[data-testid="' + CSS.escape(testid) + '"]').length === 1)
      return { by: 'testId', value: testid }
    if (node.id && document.querySelectorAll('#' + CSS.escape(node.id)).length === 1)
      return { by: 'css', value: '#' + CSS.escape(node.id) }
    const hint = node.getAttribute('placeholder')
    if (hint && document.querySelectorAll('[placeholder="' + CSS.escape(hint) + '"]').length === 1)
      return { by: 'placeholder', value: hint }
    const text = node.textContent?.trim()
    if (
      node.matches('button,a,label') &&
      text &&
      text.length < 100 &&
      Array.from(document.querySelectorAll('button,a,label')).filter((el) => el.textContent?.trim() === text).length === 1
    )
      return { by: 'text', value: text }
    const name = node.getAttribute('name')
    if (name) {
      const selector = node.localName + '[name="' + CSS.escape(name) + '"]'
      if (document.querySelectorAll(selector).length === 1) return { by: 'css', value: selector }
    }
    const path: string[] = []
    let el: Element | null = node
    while (el && el.localName !== 'html') {
      const parent: Element | null = el.parentElement
      const pos = parent ? Array.from(parent.children).indexOf(el) + 1 : 1
      path.unshift(el.localName + ':nth-child(' + pos + ')')
      const selector = path.join(' > ')
      if (document.querySelectorAll(selector).length === 1) return { by: 'css', value: selector }
      el = parent
    }
    return null
  }
  const capture = (event: Event) => {
    if (!event.isTrusted || !(event.target instanceof Element)) return
    if (event.type === 'pointerdown') {
      const scope = window as unknown as { __workbenchFlushScroll?: (el: Element) => void }
      scope.__workbenchFlushScroll?.(event.target)
    }
    const node =
      event.target.closest('button,a,input,select,textarea,label,[role="button"],[contenteditable="true"]') ?? event.target
    const target = identify(node)
    if (!target) return
    const send = (window as unknown as { __workbenchTarget: (data: unknown) => Promise<void> }).__workbenchTarget
    const sensitive =
      node.matches(
        'input[type=password],input[type=file],[autocomplete*=password],[autocomplete*=cc-],[autocomplete*=one-time-code]',
      ) ||
      /password|passwd|secret|token|credit.card|otp|验证码|密码/i.test(
        [node.id, node.getAttribute('name'), node.getAttribute('placeholder'), node.getAttribute('aria-label')].join(' '),
      )
    const checkable = node instanceof HTMLInputElement && (node.type === 'checkbox' || node.type === 'radio')
    if (event.type === 'input' && (checkable || node instanceof HTMLSelectElement)) return
    if (event instanceof KeyboardEvent && (event.isComposing || event.key.length === 1)) return
    void send({
      ...target,
      frame,
      kind: event.type,
      private: sensitive,
      button: event instanceof PointerEvent ? event.button : undefined,
      checked: checkable && event.type === 'change' ? node.checked : undefined,
      key: event instanceof KeyboardEvent && !sensitive && event.key.length > 1 ? event.key : undefined,
      option: !sensitive && node instanceof HTMLSelectElement && event.type === 'change' ? node.value : undefined,
    }).catch(() => {})
  }
  for (const name of ['pointerdown', 'input', 'change', 'keydown']) window.addEventListener(name, capture, true)
}

export function observationLog(onScroll?: (pos: ScrollPosition) => void | Promise<void>) {
  const events: Observation[] = []
  const limit = 2000
  const append = (event: Observation) => {
    if (events.length < limit) {
      events.push(event)
      return true
    }
    events[limit - 1]!.truncated = true
    return false
  }
  let searchStart: number | undefined
  // Keep a failed, restored search in the visible activity log only. When
  // probing loads a list incrementally, retain its intermediate positions.
  async function search(reveal: () => Promise<boolean>) {
    const start = events.length
    searchStart = start
    try {
      const found = await reveal()
      if (!found && events.length > start) {
        // A site may scroll on its own during the search, or navigation
        // may interrupt a probe. Only discard round trips back to the same
        // position in that particular document and scrollable region.
        const probes = events.slice(start)
        if (probes.every((e): e is ScrollPosition => e.kind === 'scroll' && !e.truncated)) {
          const key = (pos: ScrollPosition) => JSON.stringify([pos.frame, pos.target])
          const before = new Map<string, ScrollPosition>()
          events.length = start
          for (const e of events) if (e.kind === 'scroll') before.set(key(e), e)
          const restored = new Set<string>()
          for (const [id, pos] of new Map(probes.map((e) => [key(e), e]))) {
            const previous = before.get(id)
            if (pos.top === (previous?.top ?? 0) && pos.left === (previous?.left ?? 0)) restored.add(id)
          }
          for (const e of probes) if (!restored.has(key(e))) events.push(e)
        }
      }
      return found
    } finally {
      searchStart = undefined
    }
  }
  function target(data: unknown, child: boolean) {
    const t = readTarget(data, Date.now())
    if (!t || child !== !!t.frame) return
    const last = events.at(-1)
    if (
      t.kind === 'input' &&
      last?.kind === 'input' &&
      last.value === t.value &&
      last.by === t.by &&
      last.frame === t.frame &&
      t.at - last.at < 150
    )
      return
    append(t)
  }
  function scroll(data: unknown, child: boolean) {
    const pos = scrollPosition(data, child)
    if (!pos) return
    const prev = events.at(-1)
    if (prev?.truncated) return
    if (prev?.kind === 'scroll' && events.length !== searchStart && sameGesture(prev, pos)) {
      if (searchStart !== undefined) {
        if (append(pos)) prev.settle = true
      } else events[events.length - 1] = pos
    } else if (append(pos)) return onScroll?.(pos)
  }
  return { events, target, scroll, search }
}

export function scrollTitle(pos: ScrollPosition) {
  const scope = (pos.frame ? '内嵌页' : '') + (pos.target ? '区域' : '页面')
  const direction = (pos.dx ? (pos.dx > 0 ? '向右' : '向左') : '') + (pos.dy ? (pos.dy > 0 ? '向下' : '向上') : '')
  return '滚动 · ' + scope + ' · ' + (direction || '位置变化')
}

// Record only identities and scroll positions, never DOM dumps, typed text or
// printable keys. Frame selectors must stay on the same origin as the top page.
export async function observeTargets(
  page: Page,
  currentPage = false,
  onScroll?: (pos: ScrollPosition) => Promise<void>,
  captureTargets = true,
) {
  const log = observationLog(onScroll)
  const allowed = (frame: ReturnType<Page['mainFrame']>) =>
    frame === page.mainFrame() ||
    (frame.parentFrame() === page.mainFrame() &&
      URL.canParse(frame.url()) &&
      URL.canParse(page.url()) &&
      new URL(frame.url()).origin === new URL(page.url()).origin)
  if (captureTargets) {
    await page.exposeBinding('__workbenchTarget', ({ frame }, data: unknown) => {
      if (allowed(frame)) return log.target(data, frame !== page.mainFrame())
    })
    await page.addInitScript(installTargetRecorder)
  }
  await page.exposeBinding('__workbenchScroll', ({ frame }, data: unknown) => {
    if (allowed(frame)) return log.scroll(data, frame !== page.mainFrame())
  })
  await page.addInitScript(installScrollRecorder, '')
  if (currentPage) {
    for (const frame of page.frames()) {
      if (!allowed(frame)) continue
      try {
        if (captureTargets) await frame.evaluate(installTargetRecorder)
        await frame.evaluate(installScrollRecorder, '')
      } catch (error) {
        if (!frame.isDetached() && frame === page.mainFrame()) throw error
      }
    }
  }
  return log
}

// The SDK clears its in-memory executions when the report is finalized.
// Persist a per-case body here so no HTML merge, second SDK process or
// working replay viewer is needed to access the draft.
export function saveDraft(
  dir: string,
  index: number,
  agent: Pick<Agent, 'dump'>,
  events: Observation[],
  expected: string,
  yaml: CompletedYamlStep[] = [],
) {
  const save = (name: string, value: unknown) => {
    const path = join(dir, name + '-' + index + '.json')
    const temp = path + '.tmp'
    try {
      writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
      renameSync(temp, path)
    } finally {
      rmSync(temp, { force: true })
    }
  }
  let script: string
  try {
    script = buildDraft(agent.dump?.executions ?? [], events, expected, yaml)
  } catch {
    // A broken or unavailable SDK dump must not hide real browser actions.
    script = buildDraft([], events, expected, yaml)
    if (script) script = '// SDK 记录不可用，已从浏览器事件恢复。请核对是否缺少步骤。\n' + script
  }
  try {
    if (script) save('playwright', { script })
  } finally {
    // The target log can still improve recovery if saving the body failed.
    if (events.length) save('targets', events)
  }
}
