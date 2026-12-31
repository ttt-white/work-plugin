import type { Page } from '@playwright/test'

export interface RevealRequest {
  label: string
  kind: 'action' | 'field' | 'text'
  search: boolean
  menu: boolean
}

// Interpret only the target of a clear instruction. The original instruction
// still belongs to the agent, including any subsequent actions or assertion.
export function revealRequest(step: string, assertion = false): RevealRequest | undefined {
  const s = step
    .trim()
    .replace(/^(?:请|please\s+)/i, '')
    .replace(/[。！]$/, '')
  if (
    s.length > 500 ||
    /\n|根据页面上的可见结果|首屏|当前视口|无需滚动|不要滚动|不应|未能|不再|消失|不可见|没有|未显示|不显示|不存在|不包含|未出现|不出现|\b(?:not|hidden|absent)\b/i.test(
      s.replace(/[“"「『‘'][^”"」』’']+[”"」』’']/g, '#'),
    )
  )
    return
  let label: string | undefined
  let kind: RevealRequest['kind'] = 'action'
  const menu = /菜单|导航栏|侧边栏/.test(s)
  if (assertion) {
    label =
      s.match(
        /^(?:验证|检查|确认)?(?:页面|列表|结果|弹窗)?(?:上|中)?(?:已)?(?:应当|应该|应)?(?:显示|出现|包含|看到|可见)\s*[:：]?\s*(.+)$/,
      )?.[1] ?? s.match(/^(.+?)(?:应当|应该|应)?可见$/)?.[1]
    kind = 'text'
  } else {
    label = s.match(
      /^(?:在|向|从)\s*(.+?)(?:的)?(?:输入框|文本框|下拉框|搜索框)?(?:中|里|内)?\s*(?:输入|填写|键入|选择|选中)\s*.+$/,
    )?.[1]
    if (label) kind = 'field'
    else if (/^(?:向[上下左右])?(?:滚动|滑动)(?:页面)?(?:到|至|查找|找到)|^scroll to\s+/i.test(s)) {
      label = s.replace(/^(?:向[上下左右])?(?:滚动|滑动)(?:页面)?(?:到|至|查找|找到)|^scroll to\s+/i, '')
      kind = 'text'
    } else {
      label = s.match(
        /^(?:(?:进入|打开|点击|单击|双击|勾选|选中|点按|选择|悬停(?:在)?)|(?:click|open|tap|select)\s+)\s*(?:(?:左侧|右侧|侧边栏)?(?:导航栏|菜单)(?:中|里)?的?)?(?:页面)?(?:底部|顶部|下方|末尾)?(?:的)?\s*(.+)$/i,
      )?.[1]
    }
  }
  if (!label) return
  const quoted = label.trim().match(/^[「『“"']([^」』”"']{1,100})[」』”"'](?:按钮|链接|菜单项|选项|输入框)?(?:[，,。；;].*)?$/u)
  label = (quoted?.[1] ?? label).trim()
  if (!quoted && kind === 'action') label = label.replace(/^(.+?)(?:按钮|链接|菜单项|选项)$/, '$1').trim()
  if (
    !label ||
    label.length > 100 ||
    /^(?:按钮|页面|链接|输入框|菜单|表单|下拉框|底部|顶部|最上方|最下方|最后一项)$/.test(label) ||
    (!quoted &&
      /[，,；;。！？:：「」『』“”"']|然后|并且|同时|或者|接着|之后|[并再后](?:点击|输入|选择|提交|打开|进入)/.test(label))
  )
    return
  return {
    label,
    kind,
    search: !!quoted || menu || kind !== 'action' || /^(?:进入|打开|点击|单击|click)|底部|下方|末尾/i.test(s),
    menu,
  }
}

// Self-contained for Playwright and ego lite. Search only for an exact,
// unique, rendered match. Scroll inner containers first so a clipped row in
// a sidebar does not move the rest of the dashboard. Never dispatch a click.
export async function revealInDocument(request: RevealRequest): Promise<boolean> {
  const { label, kind } = request
  const menu = 'nav,aside,ul,ol,menu,[role=menu],[role=menubar],[role=navigation],[role=tree],[role=list]'
  const control =
    'button,a,input,textarea,select,label,summary,[onclick],[tabindex],[role=button],[role=link],[role=tab],[role=option],[role=menuitem],[role=treeitem],[role=checkbox],[role=combobox],[contenteditable=true]'
  const skip = '[inert],[hidden],[aria-hidden=true],[aria-disabled=true],:disabled'
  const visible = (el: Element) =>
    el.getClientRects().length > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const norm = (value?: string | null) => value?.trim().replace(/\s+/g, ' ')
  const wanted = norm(label)
  const documents = () => {
    const docs = [document]
    // Stay within the same frame boundary supported by the recorder. Use
    // each document's own root and viewport, then expose its owner as well.
    for (const frame of document.querySelectorAll<HTMLIFrameElement>('iframe[id],iframe[data-testid]')) {
      const id = frame.getAttribute('data-testid')
      const selector = id ? 'iframe[data-testid="' + CSS.escape(id) + '"]' : frame.id ? 'iframe#' + CSS.escape(frame.id) : ''
      if (!selector || document.querySelectorAll(selector).length !== 1 || !visible(frame) || frame.closest(skip)) continue
      const child = frame.contentDocument
      if (child && child.location.origin === location.origin) docs.push(child)
    }
    return docs
  }
  function match() {
    const found = new Set<Element>()
    let blocked = false
    for (const doc of documents()) {
      // Restrict full text comparisons to small leaves. Large dashboards
      // contain many non-interactive style, layout and SVG descendants.
      const candidates = doc.querySelectorAll('body *:not(script,style,noscript,option,svg,path)')
      for (const el of candidates) {
        if (el.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
        const byName =
          norm(el.getAttribute('aria-label')) === wanted ||
          norm(el.getAttribute('placeholder')) === wanted ||
          (el.matches('input[type=button],input[type=submit]') && norm(el.getAttribute('value')) === wanted)
        if (
          !byName &&
          (el.childElementCount > 8 ||
            norm(el.textContent) !== wanted ||
            Array.from(el.children).some((child) => norm(child.textContent) === wanted))
        )
          continue
        let node = kind === 'text' ? el : (el.closest(control) ?? el)
        if (node.localName === 'label' && kind === 'field') node = (node as HTMLLabelElement).control ?? node
        if (!visible(node) || node.closest(skip) || !visible(el) || el.closest(skip)) {
          blocked = true
          continue
        }
        if (kind === 'action' && !node.matches(control) && !el.closest(menu) && getComputedStyle(node).cursor !== 'pointer') {
          blocked = true
          continue
        }
        if (kind === 'field' && !node.matches('input,textarea,select,[role=combobox],[contenteditable=true]')) continue
        found.add(node)
        if (found.size > 1) return null
      }
    }
    return found.values().next().value ?? (blocked ? null : undefined)
  }
  const root = document.scrollingElement
  if (!root) return false
  const canScroll = (el: Element, x: boolean) => {
    if (x ? el.scrollWidth <= el.clientWidth : el.scrollHeight <= el.clientHeight) return false
    if (el === el.ownerDocument.scrollingElement) return true
    return /^(auto|scroll|overlay)$/.test(x ? getComputedStyle(el).overflowX : getComputedStyle(el).overflowY)
  }
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  function center(node: Element, inner?: DOMRect): boolean {
    let moved = false
    const root = node.ownerDocument.scrollingElement
    const frame = node.ownerDocument.defaultView?.frameElement
    for (let el = node.parentElement; el; el = el.parentElement) {
      const box = node.getBoundingClientRect()
      const rect = inner
        ? new DOMRect(box.left + node.clientLeft + inner.left, box.top + node.clientTop + inner.top, inner.width, inner.height)
        : box
      const bounds = el.getBoundingClientRect()
      const left = el === root ? 0 : bounds.left + el.clientLeft
      const top = el === root ? 0 : bounds.top + el.clientTop
      let x = canScroll(el, true) && (rect.left < left || rect.right > left + el.clientWidth)
      let y = canScroll(el, false) && (rect.top < top || rect.bottom > top + el.clientHeight)
      // Fixed toolbars and sticky headers can cover a control even though its
      // bounding box is completely inside the viewport. Recenter only along
      // the obstructed axis, never click through a modal or dismiss it.
      if (!x && !y && (canScroll(el, true) || canScroll(el, false))) {
        const hit = node.ownerDocument.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        if (hit && !node.contains(hit)) {
          for (let cover: Element | null = hit; cover && !cover.contains(node); cover = cover.parentElement) {
            const style = getComputedStyle(cover)
            if (style.position !== 'sticky' && style.position !== 'fixed') continue
            const bar = cover.getBoundingClientRect()
            if (bar.height < el.clientHeight / 2 && bar.width >= bar.height) y = canScroll(el, false)
            if (bar.width < el.clientWidth / 2 && bar.width < bar.height) x = canScroll(el, true)
            break
          }
        }
      }
      if (!x && !y) continue
      const before = [el.scrollLeft, el.scrollTop]
      el.scrollBy({
        left: x ? rect.left - left + (rect.width - el.clientWidth) / 2 : 0,
        top: y ? rect.top - top + (rect.height - el.clientHeight) / 2 : 0,
        behavior: 'instant',
      })
      moved ||= el.scrollLeft !== before[0] || el.scrollTop !== before[1]
    }
    if (frame) moved = center(frame, node.getBoundingClientRect()) || moved
    return moved
  }
  let node = match()
  if (node === undefined && request.search) {
    await wait(110)
    node = match()
  }
  if (node) {
    const moved = center(node)
    if (moved) await wait(45)
    return moved
  }
  if (!request.search || node === null) return false

  // Virtualized or lazy content doesn't exist in the DOM yet. Probe a few
  // overlapping viewports, allow rendering, and restore each missed region.
  const regions = documents()
    .flatMap((doc) => [
      ...(doc === document || !doc.scrollingElement ? [] : [doc.scrollingElement]),
      ...doc.querySelectorAll('body *'),
    ])
    .filter((el) => {
      if (el === root || el.clientHeight < 64 || el.clientWidth < 60 || el.matches('input,textarea,select') || el.closest(skip))
        return false
      if (!canScroll(el, false) && !canScroll(el, true)) return false
      const r = el.getBoundingClientRect()
      const viewport = el.ownerDocument.defaultView
      return (
        viewport && r.bottom > 0 && r.top < viewport.innerHeight && r.right > 0 && r.left < viewport.innerWidth && visible(el)
      )
    })
  if (request.menu)
    regions.sort(
      (a, b) => Number(!!b.querySelector(menu) || !!b.closest(menu)) - Number(!!a.querySelector(menu) || !!a.closest(menu)),
    )
  // Reserve a slot for the document even on dashboards with many panes.
  if (request.menu) regions.splice(1, 0, root)
  else regions.unshift(root)
  const deadline = performance.now() + 1800
  for (const el of regions.slice(0, 4)) {
    const left = el.scrollLeft,
      top = el.scrollTop
    for (const x of [false, true]) {
      if (!canScroll(el, x)) continue
      for (const sign of [1, -1]) {
        for (let i = 0; i < 8 && performance.now() < deadline; i++) {
          const before = x ? el.scrollLeft : el.scrollTop
          const delta = sign * Math.max(48, Math.floor((x ? el.clientWidth : el.clientHeight) * 0.8))
          el.scrollBy({ left: x ? delta : 0, top: x ? 0 : delta, behavior: 'instant' })
          if (before === (x ? el.scrollLeft : el.scrollTop)) break
          await wait(85)
          node = match()
          if (node) {
            center(node)
            await wait(45)
            return true
          }
          if (node === null) break
        }
        el.scrollTo({ left, top, behavior: 'instant' })
        if (node === null || performance.now() >= deadline) {
          await wait(35)
          return false
        }
      }
    }
  }
  await wait(35)
  return false
}

export async function revealTarget(page: Page, request: RevealRequest): Promise<boolean> {
  try {
    return await page.evaluate(revealInDocument, request)
  } catch (error) {
    if (
      page.isClosed() ||
      !(error instanceof Error) ||
      !/Execution context was destroyed|navigation|frame was detached/i.test(error.message)
    )
      throw error
    return false
  }
}

export async function revealMenuEntry(page: Page, instruction: string) {
  const request = revealRequest(instruction)
  return request ? revealTarget(page, request) : false
}
