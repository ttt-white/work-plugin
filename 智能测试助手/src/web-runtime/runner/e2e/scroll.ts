// scrollTo returns before the browser delivers its scroll event. Wait for
// painting before taking the final snapshot, with a host-side deadline for
// background, stalled or closing tabs. No click is needed to flush the log.
export async function flushScrollEvents(page: { evaluate: (fn: () => Promise<void>) => Promise<unknown> }) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 120)
      }),
    ])
  } catch {
    // A navigation or tab close must not discard the events already received.
  } finally {
    clearTimeout(timer)
  }
}

// Serialized into each document. Capture element scrolls (they don't bubble)
// and final offsets, including keyboard, scrollbar and programmatic moves.
export function installScrollRecorder(origin: string) {
  if (origin && location.origin !== origin) return
  let frame = ''
  if (window !== window.top) {
    const owner = window.frameElement
    if (window.parent !== window.top || !owner || (origin && window.parent.location.origin !== origin)) return
    const id = owner.getAttribute('data-testid')
    if (id) frame = 'iframe[data-testid="' + CSS.escape(id) + '"]'
    else if (owner.id) frame = 'iframe#' + CSS.escape(owner.id)
    if (!frame || window.parent.document.querySelectorAll(frame).length !== 1) return
  }
  function selector(node: Element) {
    const path: string[] = []
    for (let el: Element | null = node; el?.parentElement; el = el.parentElement) {
      const id = el.getAttribute('data-testid')
      const stable = id ? '[data-testid="' + CSS.escape(id) + '"]' : el.id ? '#' + CSS.escape(el.id) : ''
      if (stable && document.querySelectorAll(stable).length === 1) return [stable, ...path].join(' > ')
      path.unshift(CSS.escape(el.localName) + ':nth-child(' + (Array.from(el.parentElement.children).indexOf(el) + 1) + ')')
    }
    return path.length ? 'html > ' + path.join(' > ') : ''
  }
  const selectors = new WeakMap<Element, string>()
  const offsets = new WeakMap<Element | Window, [number, number]>()
  function record(el: EventTarget | null) {
    const root = el === document || el === document.scrollingElement
    if (!root && (!(el instanceof Element) || el.closest('input,textarea,select,[contenteditable=true]'))) return
    let target = ''
    if (!root && el instanceof Element) {
      target = selectors.get(el) ?? selector(el)
      if (!target) return
      selectors.set(el, target)
    }
    const node = el instanceof Element && !root ? el : window
    const left = node instanceof Element ? node.scrollLeft : node.scrollX
    const top = node instanceof Element ? node.scrollTop : node.scrollY
    const [x, y] = offsets.get(node) ?? [0, 0]
    if (x === left && y === top) return
    offsets.set(node, [left, top])
    const send = (window as unknown as { __workbenchScroll: (data: unknown) => Promise<void> }).__workbenchScroll
    void send({ frame, target, left, top, dx: Math.sign(left - x), dy: Math.sign(top - y) }).catch(() => {})
  }
  window.addEventListener(
    'scroll',
    (event) => {
      if (event.isTrusted) record(event.target)
    },
    { capture: true, passive: true },
  )
  // A click can land before the browser emits its coalesced scroll event.
  // Flush the actual offsets before the pointer action and ignore its late
  // duplicate. This also covers keyboard focus scrolling a nested container.
  const flush = (el: Element) => {
    if (frame && window.frameElement) {
      const parent = window.parent as unknown as { __workbenchFlushScroll?: (node: Element) => void }
      parent.__workbenchFlushScroll?.(window.frameElement)
    }
    record(document)
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (node !== document.scrollingElement && (node.scrollLeft || node.scrollTop || offsets.has(node))) record(node)
    }
  }
  Object.defineProperty(window, '__workbenchFlushScroll', { value: flush, configurable: true })
}

export interface ScrollPosition {
  kind: 'scroll'
  at: number
  frame: string
  target: string
  left: number
  top: number
  dx?: number
  dy?: number
  settle?: boolean
}

// Page bindings are callable by the site. Keep only bounded selectors and
// numbers. Never use a page-supplied time or code fragment.
export function scrollPosition(data: unknown, child: boolean): ScrollPosition | undefined {
  if (!data || typeof data !== 'object') return
  const { frame, target, left, top, dx, dy } = data as ScrollPosition
  if (
    typeof frame !== 'string' ||
    frame.length > 512 ||
    (child ? !frame.startsWith('iframe') : frame !== '') ||
    typeof target !== 'string' ||
    target.length > 1024 ||
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    Math.abs(left) > 1e8 ||
    Math.abs(top) > 1e8
  )
    return
  return {
    kind: 'scroll',
    frame,
    target,
    at: Date.now(),
    left: Math.round(left),
    top: Math.round(top),
    dx: dx === 1 || dx === -1 ? dx : 0,
    dy: dy === 1 || dy === -1 ? dy : 0,
  }
}

export function sameGesture(prev: ScrollPosition | undefined, next: ScrollPosition) {
  return (
    prev &&
    prev.frame === next.frame &&
    prev.target === next.target &&
    next.at - prev.at < 240 &&
    !(prev.dx && next.dx && prev.dx !== next.dx) &&
    !(prev.dy && next.dy && prev.dy !== next.dy)
  )
}

export function scrollCode(row: ScrollPosition) {
  const root = row.frame ? 'page.frameLocator(' + JSON.stringify(row.frame) + ')' : 'page'
  const args = '{ left: ' + row.left + ', top: ' + row.top + ", behavior: 'instant' }"
  const after = row.settle ? '\nawait page.waitForTimeout(100) // 分段滚动，等待列表更新' : ''
  if (row.target)
    return 'await ' + root + '.locator(' + JSON.stringify(row.target) + ').evaluate(el => el.scrollTo(' + args + '))' + after
  if (row.frame) return 'await ' + root + ".locator('html').evaluate(() => window.scrollTo(" + args + '))' + after
  return 'await page.evaluate(() => window.scrollTo(' + args + '))' + after
}
