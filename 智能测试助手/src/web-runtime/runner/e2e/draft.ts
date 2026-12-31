import { scrollCode, type ScrollPosition } from './scroll.ts'
import type { CompletedYamlStep } from './yaml.ts'

export interface Target {
  at: number
  kind: 'pointerdown' | 'input' | 'change' | 'keydown'
  by: 'testId' | 'placeholder' | 'text' | 'css'
  value: string
  frame?: string
  private?: boolean
  option?: string
  key?: string
  button?: number
  checked?: boolean
}
export type Observation = (Target | ScrollPosition) & { truncated?: true }

// The live SDK and the legacy report reader use the same converter. Only
// executed tasks and observed DOM interactions are eligible, never plans.
interface Task {
  type: string
  subType?: string
  status: string
  param?: {
    locate?: { center?: unknown; description?: string }
    from?: { center?: unknown }
    to?: { center?: unknown }
    assertion?: string
    keyName?: string
    value?: string
    mode?: string
    direction?: string
    distance?: number
    scrollType?: string
    timeMs?: number
    content?: string
    url?: string
  }
  uiContext?: { deprecatedDpr?: number }
  timing?: { start: number; end?: number; callActionStart?: number; callActionEnd?: number }
}
interface Execution {
  id?: string
  name: string
  tasks: Task[]
}

export const labels: Record<string, string> = {
  Plan: '规划操作',
  Locate: '定位元素',
  Tap: '点击',
  Click: '点击',
  DoubleClick: '双击',
  RightClick: '右键点击',
  MiddleClick: '中键点击',
  Hover: '悬停',
  Input: '输入文字',
  ClearInput: '清空输入框',
  KeyboardPress: '按键',
  Scroll: '滚动页面',
  Sleep: '等待',
  WaitFor: '等待条件',
  Assert: '验证结果',
  DragAndDrop: '拖放',
  SelectOption: '选择选项',
  LongPress: '长按',
  Navigate: '打开页面',
  GoBack: '返回上一页',
  Query: '读取页面',
}
const q = JSON.stringify
const privateLabel = /password|passwd|secret|token|credit.card|\botp\b|one-time-code|验证码|密码|密钥|口令|信用卡/i
const missingPrivate = "throw new Error('请自行补充密码输入步骤')"
const isInput = (action?: string) => action === 'Input' || action === 'ClearInput'
const sameTarget = (a: Target, b: Target) => a.frame === b.frame && a.by === b.by && a.value === b.value

// Apply the same validation to current observations and legacy target logs.
// Discard extra fields and never keep editable text or printable keystrokes.
export function readTarget(data: unknown, at: number): Target | undefined {
  if (!data || typeof data !== 'object' || !Number.isFinite(at)) return
  const { kind, by, value, frame, private: hidden, key, option, checked, button } = data as Target
  if (
    !['input', 'pointerdown', 'change', 'keydown'].includes(kind) ||
    !['testId', 'css', 'text', 'placeholder'].includes(by) ||
    typeof value !== 'string' ||
    !value ||
    value.length > 1024 ||
    (frame !== undefined && (typeof frame !== 'string' || frame.length > 512 || (frame && !frame.startsWith('iframe'))))
  )
    return
  const sensitive = !!hidden || privateLabel.test(value)
  const target: Target = { kind, at, by, value: sensitive ? '[private]' : value, private: sensitive, frame: frame || '' }
  if (kind === 'keydown') {
    if (
      sensitive ||
      typeof key !== 'string' ||
      !/^(Enter|Tab|Escape|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|PageUp|PageDown|Home|End)$/.test(key)
    )
      return
    target.key = key
  }
  if (kind === 'change' && !sensitive) {
    if (typeof option === 'string' && option.length <= 512) target.option = option
    if (typeof checked === 'boolean') target.checked = checked
  }
  if (kind === 'pointerdown' && (button === 1 || button === 2)) target.button = button
  return target
}
const comment = (value: unknown) =>
  String(value ?? '')
    .replace(/[\n\r\u2028\u2029]+/g, ' ')
    .slice(0, 350)
export const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 800) : '')
function locator(event: Target | undefined, description = '') {
  const root = event?.frame ? 'page.frameLocator(' + q(event.frame) + ')' : 'page'
  if (event?.value && typeof event.value === 'string') {
    const value = q(event.value)
    switch (event.by) {
      case 'testId':
        return `${root}.getByTestId(${value})`
      case 'placeholder':
        return `${root}.getByPlaceholder(${value}, { exact: true })`
      case 'text':
        return `${root}.getByText(${value}, { exact: true })`
      case 'css':
        return `${root}.locator(${value})`
    }
  }
  // Older reports have no DOM target log. A quoted placeholder often gives a
  // portable locator. Only interpolate JSON string literals in generated code.
  const hint = description?.match(/(?:placeholder|占位符)[^'"“‘]*['"“‘]([^'"”’]+)['"”’]/i)?.[1]
  if (hint) return `${root}.getByPlaceholder(${q(hint)}, { exact: true })`
  return ''
}
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
function actionCode(task: Task, relevant: Target[]) {
  const p = task.param ?? {}
  const action = task.subType ?? ''
  const event =
    relevant.find((e) => e.kind === (action === 'Input' || action === 'ClearInput' ? 'input' : 'pointerdown')) ?? relevant[0]
  const target = locator(event, text(p.locate?.description))
  const scale = task.uiContext?.deprecatedDpr
  const dpr = scale && Number.isFinite(scale) && scale >= 0.1 ? scale : 1
  const coordinates = (point: unknown) =>
    Array.isArray(point) && point.length === 2 && point.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e7)
      ? point.map((n) => Math.round(n / dpr)).join(', ')
      : ''
  const coords = coordinates(p.locate?.center)
  if (relevant.some((e) => e.private) || (isInput(action) && privateLabel.test(text(p.locate?.description))))
    return missingPrivate
  const option = relevant.find((e) => typeof e.option === 'string')
  if (option && !option.private && locator(option)) return `await ${locator(option)}.selectOption(${q(option.option)})`
  if (['Tap', 'Click', 'DoubleClick', 'RightClick', 'MiddleClick', 'Hover', 'LongPress'].includes(action)) {
    const method = action === 'DoubleClick' ? 'dblclick' : action === 'Hover' ? 'hover' : 'click'
    const arg =
      action === 'RightClick'
        ? "{ button: 'right' }"
        : action === 'MiddleClick'
          ? "{ button: 'middle' }"
          : action === 'LongPress'
            ? '{ delay: 800 }'
            : ''
    if (target) return `await ${target}.${method}(${arg})`
    if (coords)
      return `await page.mouse.${method === 'hover' ? 'move' : method}(${coords}${arg ? ', ' + arg : ''}) // 按原窗口坐标定位`
  }
  if (action === 'Input' || action === 'ClearInput') {
    if (action === 'Input' && p.mode !== 'clear' && typeof p.value !== 'string') return "throw new Error('请补充输入内容')"
    const value = q(action === 'ClearInput' || p.mode === 'clear' ? '' : String(p.value ?? ''))
    if (target) return `await ${target}.${['append', 'typeOnly'].includes(p.mode ?? '') ? 'pressSequentially' : 'fill'}(${value})`
    const lines = coords ? [`await page.mouse.click(${coords}) // 按原窗口坐标定位`] : []
    if (!['append', 'typeOnly'].includes(p.mode ?? ''))
      lines.push("await page.keyboard.press('ControlOrMeta+A')", "await page.keyboard.press('Backspace')")
    if (value !== '""') lines.push(`await page.keyboard.insertText(${value})`)
    return lines.join('\n')
  }
  if (action === 'KeyboardPress' && nonempty(p.keyName)) {
    const focused = relevant.find((e) => e.kind === 'keydown')
    return 'await ' + (focused ? locator(focused) : 'page.keyboard') + '.press(' + q(p.keyName) + ')'
  }
  if (action === 'Scroll') {
    const edge = text(p.scrollType).match(/^scrollTo(Top|Bottom|Left|Right)$/)?.[1]
    const axis = edge?.toLowerCase() ?? p.direction ?? 'down'
    if (!['left', 'right', 'up', 'down', 'top', 'bottom'].includes(axis)) return "throw new Error('请补充滚动方向')"
    const distance = edge
      ? 100000
      : typeof p.distance === 'number' && Number.isFinite(p.distance) && p.distance > 0
        ? p.distance
        : 500
    const delta = distance * (['top', 'up', 'left'].includes(axis) ? -1 : 1)
    const move = coords ? 'await page.mouse.move(' + coords + ') // 按原窗口坐标定位\n' : ''
    return move + 'await page.mouse.wheel(' + (['left', 'right'].includes(axis) ? delta + ', 0' : '0, ' + delta) + ')'
  }
  if (action === 'DragAndDrop') {
    const from = coordinates(p.from?.center),
      to = coordinates(p.to?.center)
    if (from && to)
      return [
        'await page.mouse.move(' + from + ') // 按原窗口坐标定位',
        'await page.mouse.down()',
        'await page.mouse.move(' + to + ', { steps: 10 })',
        'await page.mouse.up()',
      ].join('\n')
  }
  if (action === 'Reload') return 'await page.reload()'
  if (action === 'GoForward') return 'await page.goForward()'
  if (action === 'Navigate' && nonempty(p.url) && URL.canParse(p.url)) {
    const url = new URL(p.url)
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash)
      return 'await page.goto(' + q(p.url) + ')'
  }
  if (action === 'Sleep' && typeof p.timeMs === 'number' && Number.isFinite(p.timeMs) && p.timeMs >= 0)
    return `await page.waitForTimeout(${p.timeMs})`
  if (action === 'GoBack') return 'await page.goBack()'
  return `throw new Error(${q('请补充此操作的脚本 · ' + (labels[action] ?? '自定义操作'))})`
}
const missingAssertion = "throw new Error('请把上面的中文预期补充为 expect 断言')"
function assertion(expected: string, tasks: Task[]) {
  // Prefer a verifiable assertion over an always-passing placeholder. A natural
  // language assertion cannot always be represented by a DOM matcher.
  // A goal-only trial asks the model to judge the entire operation. Quoted
  // controls in that operation are not evidence that the goal was reached.
  if (expected.startsWith('根据页面上的可见结果，确认以下目标已达成')) return missingAssertion
  const visible = expected.match(
    /^(?:页面|列表|结果|弹窗)?(?:上)?(?:应当|应该|应)?(不再|没有|未|不)?(?:显示|出现|包含|看到|可见)\s*[:：]?\s*([\p{Script=Han}a-z\d.!_-]{1,64})。?$/iu,
  )
  if (visible && /\p{Script=Han}/u.test(visible[2]) && !/并且|同时|或者/.test(visible[2])) {
    const target = `page.getByText(` + q(visible[2]) + `).filter({ visible: true }).first()`
    return 'await expect(' + target + ').' + (visible[1] ? 'toBeHidden' : 'toBeVisible') + '()'
  }
  const input = tasks.findLast((t) => t.subType === 'Input' && nonempty(t.param?.value) && expected.includes(t.param.value))
    ?.param?.value
  const quoted = /[“"「『‘']([^”"」』’']+)[”"」』’']/g
  const quotes = [...expected.matchAll(quoted)]
  const pattern = expected.replace(quoted, '#')
  const negative =
    /不再|不出现|不显示|不包含|未显示|未出现|没有|不可见|已消失|不存在|不应(?:该)?(?:显示|出现|包含)|\b(?:hidden|absent|not visible|not displayed)\b/i.test(
      pattern,
    )
  if (quotes.length > 1) {
    // Only infer multiple checks when every quoted item belongs to the
    // same assertion. A quoted button in a preceding action is not proof.
    if (
      !/^(?:页面|列表|结果|弹窗)?(?:上|中)?(?:应当|应该|应)?(?:不再|没有|未|不)?(?:显示|出现|包含|看到|可见)\s*#(?:\s*(?:和|与|、)\s*#)+。?$/.test(
        pattern,
      )
    )
      return missingAssertion
    return quotes
      .map(
        (m) =>
          'await expect(page.getByText(' +
          q(m[1]) +
          ', { exact: true }).filter({ visible: true }).first()).' +
          (negative ? 'toBeHidden' : 'toBeVisible') +
          '()',
      )
      .join('\n')
  }
  const phrase = quotes[0]?.[1]
  if (phrase && /点击|填写|输入|选中|禁用|不可用|可用状态|跳转|然后|或者|并且/.test(pattern)) return missingAssertion
  const want = phrase || input
  if (want) {
    const target = `page.getByText(${q(want)}, { exact: true }).filter({ visible: true }).first()`
    const lines = [`await expect(${target}).${negative ? 'toBeHidden' : 'toBeVisible'}()`]
    if (/待办/.test(expected) && /未完成|已完成|标记为完成/.test(expected)) {
      lines.push(
        `await expect(page.getByRole('listitem').filter({ hasText: ${q(want)} }).getByRole('checkbox')).${expected.includes('未完成') ? 'not.' : ''}toBeChecked()`,
      )
    }
    return lines.join('\n')
  }
  if (/复选框/.test(expected) && /第一.{0,10}选中/.test(expected) && /第二.{0,10}未选中/.test(expected))
    return "await expect(page.getByRole('checkbox').nth(0)).toBeChecked()\nawait expect(page.getByRole('checkbox').nth(1)).not.toBeChecked()"
  const literal = expected.match(/(?:显示|出现|包含|可见)\s*(.*)$/)?.[1]
  if (literal?.trim() && /^[a-z\d !.,_-]+( 和 [a-z\d !.,_-]+)*$/i.test(literal))
    return literal
      .split(' 和 ')
      .map((value) => `await expect(page.locator('body')).${negative ? 'not.' : ''}toContainText(${q(value.trim())})`)
      .join('\n')
  return missingAssertion
}

export function instructionOf(name: string) {
  return text(name).replace(/^(Act|Assert|AI Action|Action|aiAct|aiAssert|Log)\s*[-:]\s*/i, '')
}

function observedAction(event: Target) {
  const target = locator(event)
  if (!target) return ''
  if (event.private) return event.kind === 'input' ? missingPrivate : ''
  if (event.kind === 'pointerdown') {
    const option = event.button === 2 ? "{ button: 'right' }" : event.button === 1 ? "{ button: 'middle' }" : ''
    return 'await ' + target + '.click(' + option + ')'
  }
  if (event.kind === 'keydown' && nonempty(event.key)) return 'await ' + target + '.press(' + q(event.key) + ')'
  if (typeof event.checked === 'boolean') return 'await ' + target + (event.checked ? '.check()' : '.uncheck()')
  if (typeof event.option === 'string') return 'await ' + target + '.selectOption(' + q(event.option) + ')'
  if (event.kind === 'input') return 'throw new Error(' + q('请补充非敏感输入 · ' + target + '.fill()') + ')'
  return ''
}

// An execution may be present in several incremental reporter snapshots.
// Keep the last revision in the first revision's position.
export function latestExecutions(executions: Execution[]) {
  const latest = new Map<string | number, Execution>()
  for (const [index, ex] of executions.entries()) {
    if (ex && Array.isArray(ex.tasks)) latest.set(nonempty(ex.id) ? ex.id : index, ex)
  }
  return Array.from(latest.values())
}

// Output a body only. The workspace and exported spec open the entry URL.
// Never infer a click or a successful check from the planner's suggestions.
export function buildDraft(executions: Execution[], events: Observation[], expected = '', yaml: CompletedYamlStep[] = []) {
  const targets = events.filter((event): event is Target => event.kind !== 'scroll')
  const scrolls = events.filter((event): event is ScrollPosition => event.kind === 'scroll')
  const covered = new Set<Target>()
  const coveredScrolls = new Set<ScrollPosition>()
  const order = new Map(events.map((e, i) => [e, i]))
  const parts: { at: number; order?: number; code: string }[] = []
  const actions: Task[] = []
  let asserted = false
  let hasInteraction = false
  let cursor = 0
  const checkResult = (value: string, at: number) => {
    asserted = true
    const safe = privateLabel.test(value) ? '' : value
    parts.push({ at, code: '\n// 验证 · ' + comment(safe || '请核对预期') + '\n' + assertion(safe, actions) })
  }
  // The action's timestamps include the actual input dispatch and any DOM
  // echoes (focus, changes, keyboard and double click). Consume these once.
  // Older snapshots may have no timestamps. In that case a matching DOM
  // event is used in sequence, never replayed as an additional click.
  for (const ex of latestExecutions(executions)) {
    const instruction = instructionOf(ex.name)
    let commented = false
    const tasks = ex.tasks.filter((t) => t && typeof t.type === 'string')
    const sensitive =
      privateLabel.test(instruction) ||
      tasks.some(
        (t) =>
          isInput(t.subType) &&
          (privateLabel.test(text(t.param?.locate?.description)) ||
            targets.some((e) => e.private && (!t.timing || (e.at >= t.timing.start && e.at <= (t.timing.end ?? e.at))))),
      )
    for (const task of tasks) {
      const timing = Number.isFinite(task.timing?.start) ? task.timing : undefined
      const start = timing?.start ?? cursor
      const finish = timing?.end ?? timing?.callActionEnd
      const end = typeof finish === 'number' && Number.isFinite(finish) && finish >= start ? finish : start
      const kind = task.subType
      cursor = start
      if (task.type === 'Log' && task.status === 'finished' && instruction.startsWith('原生下拉选择 · ')) {
        try {
          const choice = JSON.parse(task.param?.content ?? '')
          if (nonempty(choice.selector) && nonempty(choice.label)) {
            const recent = targets.findLast(
              (e) =>
                !covered.has(e) &&
                e.kind === 'change' &&
                e.option !== undefined &&
                e.value === choice.selector &&
                e.at <= end &&
                e.at >= start - 1000,
            )
            if (recent) covered.add(recent)
            parts.push({
              at: recent?.at ?? start,
              code: sensitive
                ? missingPrivate
                : '\n// 选择下拉选项\nawait page.locator(' +
                  q(choice.selector) +
                  ').selectOption({ label: ' +
                  q(choice.label) +
                  ' })',
            })
            hasInteraction = true
          }
        } catch {
          // Ordinary report text is not an executable action.
        }
      }
      if (task.type === 'Action Space' && task.status === 'finished') {
        if (kind === 'Scroll') {
          const actual = scrolls.find((s) => !coveredScrolls.has(s) && s.at >= start && (!timing || s.at <= end + 50))
          if (actual) {
            coveredScrolls.add(actual)
            cursor = actual.at
            continue
          }
        }
        const interacts = !['Scroll', 'Sleep', 'Navigate', 'Reload', 'GoBack', 'GoForward', 'Hover'].includes(kind ?? '')
        const relevant = interacts && timing ? targets.filter((e) => !covered.has(e) && e.at >= start && e.at <= end) : []
        if (interacts && !timing) {
          const match = targets.find(
            (e) => !covered.has(e) && e.kind === (isInput(kind) ? 'input' : kind === 'KeyboardPress' ? 'keydown' : 'pointerdown'),
          )
          if (match) {
            relevant.push(match)
            const next = targets[targets.indexOf(match) + 1]
            if (
              next &&
              !covered.has(next) &&
              sameTarget(match, next) &&
              next.at - match.at < 500 &&
              ((kind === 'DoubleClick' && next.kind === 'pointerdown') || next.kind === 'change')
            )
              relevant.push(next)
          }
        }
        for (const event of relevant) covered.add(event)
        const code = sensitive && isInput(kind) ? missingPrivate : actionCode(task, relevant)
        const prefix =
          !commented && instruction && !sensitive && code !== missingPrivate ? '\n// ' + comment(instruction) + '\n' : ''
        cursor = relevant[0]?.at ?? (Number.isFinite(timing?.callActionStart) ? timing!.callActionStart! : start)
        parts.push({ at: cursor, order: order.get(relevant[0]), code: prefix + code })
        commented = true
        if (!sensitive && code !== missingPrivate) actions.push(task)
        if (kind !== 'Scroll' && kind !== 'Sleep') hasInteraction = true
      }
      if (kind === 'Assert' && (task.status === 'finished' || task.status === 'failed')) {
        const check = text(task.param?.assertion) || instruction || expected
        checkResult(check, timing ? start : Math.max(cursor, events.at(-1)?.at ?? 0))
      }
    }
  }

  // A run can contain both well-recorded actions and gaps in the SDK dump.
  // Preserve only the unmatched real events, in their original positions.
  let previous: Target | undefined
  for (const e of targets) {
    if (covered.has(e)) {
      previous = undefined
      continue
    }
    const code = observedAction(e)
    if (!code) continue
    if (previous && sameTarget(previous, e)) {
      if (previous.kind === 'input' && e.kind === 'input') continue
      if ((typeof e.checked === 'boolean' || typeof e.option === 'string') && previous.kind === 'pointerdown') parts.pop()
    }
    parts.push({ at: e.at, order: order.get(e), code })
    previous = e
    hasInteraction = true
  }
  for (const s of scrolls) parts.push({ at: s.at, order: order.get(s), code: scrollCode(s) })
  for (const step of yaml) {
    const at = step.start
    const within = (task: Task) => !!task.timing && task.timing.start >= at && task.timing.start <= step.end
    if (step.kind === 'sleep' && Number.isSafeInteger(step.ms) && !actions.some((t) => t.subType === 'Sleep' && within(t))) {
      parts.push({ at, code: 'await page.waitForTimeout(' + step.ms + ')' })
    } else if (step.kind === 'javascript') {
      parts.push({ at, code: "throw new Error('请核对并手动补充 YAML 中的 javascript 操作')" })
    } else if (
      step.check &&
      !executions.some((ex) =>
        ex.tasks?.some((t) => t?.subType === 'Assert' && (t.status === 'finished' || t.status === 'failed') && within(t)),
      )
    ) {
      checkResult(step.check, step.end)
    }
  }
  if (!asserted && expected) checkResult(expected, Number.MAX_SAFE_INTEGER)
  if (!parts.length && yaml.length) parts.push({ at: 0, code: "throw new Error('请补充未能从 YAML 恢复的操作')" })
  if (!parts.length) return ''
  const lines = ['// 根据实际操作生成，请核对定位方式及断言。目标网址已自动打开。']
  if (events.some((e) => e.truncated))
    lines.push("throw new Error('请核对并补齐操作。浏览器事件已达到记录上限，后续步骤可能不完整')")
  if (!hasInteraction && !scrolls.length && !actions.length) lines.push('// 未记录到交互动作，仅复核页面预期。')
  for (const part of parts.sort((a, b) => a.at - b.at || (a.order ?? events.length) - (b.order ?? events.length)))
    lines.push(part.code)
  if (!asserted) lines.push("throw new Error('本次运行未到达断言，请补齐剩余步骤')")
  return lines.join('\n')
}
