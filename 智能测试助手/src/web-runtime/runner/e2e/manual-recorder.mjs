import { installScrollRecorder, sameGesture, scrollCode, scrollPosition } from './scroll.ts'

// A disposable Chromium context records user-initiated actions on the entry
// origin only. Input values, text content and credentials never cross the bridge.
export async function recordActions(page, origin) {
  const rows = []
  let truncated = false
  const install = (origin) => {
    if (location.origin !== origin) return
    // A child must share the entry origin and have a stable frame selector.
    let frameTarget = ''
    if (window !== window.top) {
      if (window.parent !== window.top || !window.frameElement || window.top.location.origin !== origin) return
      const frame = window.frameElement
      const test = frame.getAttribute('data-testid')
      if (test) frameTarget = 'iframe[data-testid="' + CSS.escape(test) + '"]'
      else if (frame.id) frameTarget = 'iframe#' + CSS.escape(frame.id)
      if (!frameTarget || window.parent.document.querySelectorAll(frameTarget).length !== 1) return
    }
    function identify(node) {
      const id = node.getAttribute('data-testid')
      if (id && document.querySelectorAll('[data-testid="' + CSS.escape(id) + '"]').length === 1)
        return { kind: 'test', target: id }
      if (node.id && document.querySelectorAll('#' + CSS.escape(node.id)).length === 1)
        return { kind: 'css', target: '#' + CSS.escape(node.id) }
      const name = node.getAttribute('name')
      if (name) {
        const target = node.localName + '[name="' + CSS.escape(name) + '"]'
        if (document.querySelectorAll(target).length === 1) return { kind: 'css', target }
      }
      const roles = { button: 'button', textarea: 'textbox', select: 'combobox' }
      const role = roles[node.localName]
      if (
        role &&
        !node.hasAttribute('role') &&
        !node.multiple &&
        !(node.size > 1) &&
        document.querySelectorAll(node.localName + ',[role="' + role + '"]').length === 1
      )
        return { kind: 'role', target: role }
      const path = []
      for (let el = node; el?.parentElement; el = el.parentElement) {
        path.unshift(el.localName + ':nth-child(' + (Array.from(el.parentElement.children).indexOf(el) + 1) + ')')
        if (document.querySelectorAll(path.join(' > ')).length === 1) return { kind: 'css', target: path.join(' > ') }
      }
    }
    function capture(event) {
      if (!event.isTrusted || !(event.target instanceof Element)) return
      if (event.type === 'click') window.__workbenchFlushScroll?.(event.target)
      const node = event.target.closest('input,button,select,textarea,a,[role="button"],[contenteditable="true"]') ?? event.target
      if (
        node.closest(
          'input[type=password],input[type=file],input[type=hidden],[autocomplete*=password],[autocomplete*=cc-],[autocomplete*=one-time-code]',
        ) ||
        /password|passwd|secret|token|credit.card|otp|验证码|密码/i.test(
          [node.id, node.getAttribute('name'), node.getAttribute('autocomplete')].join(' '),
        )
      )
        return
      const field = node.matches(
        'textarea,input:not([type=checkbox],[type=radio],[type=button],[type=submit]),[contenteditable=true]',
      )
      const checkable = node.matches('input[type=checkbox],input[type=radio]')
      let action
      if (event.type === 'click' && event.altKey) {
        event.preventDefault()
        event.stopImmediatePropagation()
        action = event.shiftKey
          ? 'text'
          : event.ctrlKey
            ? 'count'
            : checkable
              ? node.checked
                ? 'unchecked'
                : 'checked'
              : 'visible'
      } else if (event.type === 'change' && checkable) action = node.checked ? 'check' : 'uncheck'
      else if (event.type === 'change' && node instanceof HTMLSelectElement) {
        action = 'select'
        if (node.multiple) return
      } else if (event.type === 'input' && field) action = 'fill'
      else if (event.type === 'keydown' && event.key === 'Enter' && field && !event.isComposing) action = 'enter'
      else if (event.type === 'click' && !field && !checkable && !node.matches('select,label,option,html,body')) action = 'click'
      else return
      const target = identify(node)
      if (target) void window.__workbenchManual({ ...target, action, frameTarget }).catch(() => {})
    }
    for (const name of ['click', 'input', 'change', 'keydown']) window.addEventListener(name, capture, true)
  }
  let previousScroll
  await page.exposeBinding('__workbenchScroll', ({ frame }, event) => {
    if (!URL.canParse(frame.url()) || new URL(frame.url()).origin !== origin) return
    const child = frame !== page.mainFrame()
    if (child && (frame.parentFrame() !== page.mainFrame() || !URL.canParse(page.url()) || new URL(page.url()).origin !== origin))
      return
    const pos = scrollPosition(event, child)
    if (!pos) return
    if (sameGesture(previousScroll, pos)) rows[rows.length - 1] = scrollCode(pos)
    else if (rows.length < 1000) rows.push(scrollCode(pos))
    else {
      truncated = true
      return
    }
    previousScroll = pos
  })
  await page.exposeBinding('__workbenchManual', ({ frame }, event) => {
    if (!event || typeof event !== 'object') return
    if (!URL.canParse(frame.url()) || new URL(frame.url()).origin !== origin) return
    const { kind, target, action, frameTarget } = event
    let root = 'page'
    if (frame !== page.mainFrame()) {
      if (
        frame.parentFrame() !== page.mainFrame() ||
        !URL.canParse(page.url()) ||
        new URL(page.url()).origin !== origin ||
        typeof frameTarget !== 'string' ||
        !frameTarget.startsWith('iframe') ||
        frameTarget.length > 512
      )
        return
      root += '.frameLocator(' + JSON.stringify(frameTarget) + ')'
    }
    if (typeof target !== 'string' || !target || target.length > 512 || !['test', 'css', 'role'].includes(kind)) return
    if (rows.length >= 1000) {
      truncated = true
      return
    }
    previousScroll = undefined
    const locator =
      root +
      '.' +
      (kind === 'test' ? 'getByTestId' : kind === 'role' ? 'getByRole' : 'locator') +
      '(' +
      JSON.stringify(target) +
      ')'
    if (action === 'select') {
      // Never carry page-provided option text or values into the saved script.
      rows.push(
        [
          '{',
          "  const option = '' // 请填写非敏感的选项 value",
          "  expect(Boolean(option), '请先填写下拉选项 value').toBe(true)",
          '  const select = ' + locator,
          '  await select.selectOption({ value: option })',
          '  await expect(select).toHaveValue(option)',
          '}',
        ].join('\n'),
      )
      return
    }
    if (['visible', 'text', 'checked', 'unchecked', 'count'].includes(action)) {
      const assertion = {
        visible: 'toBeVisible()',
        text: "toHaveText('') // 请补充预期文本",
        checked: 'toBeChecked()',
        unchecked: 'not.toBeChecked()',
        count: 'toHaveCount(1)',
      }
      rows.push('await expect(' + locator + ').' + assertion[action])
      return
    }
    let call
    if (action === 'enter') call = "press('Enter')"
    else if (action === 'fill') call = "fill('') // 请补充非敏感测试数据"
    else if (['click', 'check', 'uncheck'].includes(action)) call = action + '()'
    else return
    const line =
      'await ' +
      locator +
      '.' +
      call +
      (target.includes(':nth-child(') && action !== 'fill' ? ' // 依赖元素顺序，请核对定位' : '')
    if (action === 'fill' && rows.at(-1) === line) return
    rows.push(line)
  })
  await page.addInitScript(install, origin)
  await page.addInitScript(installScrollRecorder, origin)
  return () => (truncated ? "throw new Error('请补齐后续操作。手动录制已达到 1000 条上限')\n" : '') + rows.join('\n')
}
