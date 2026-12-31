import type { Agent } from '@midscene/core/agent'

export interface SelectRequest {
  field: string
  option: string
}
export interface NativeChoice {
  selector: string
  label: string
  value: string
  selected: boolean
}

// A complete, single selection instruction only. Never drop a trailing
// operation, infer an option from a partial label, or interpret a generic click.
export function parseSelectStep(step: string): SelectRequest | null {
  const text = step
    .trim()
    .replace(/[。！]$/, '')
    .trim()
  if (/[，,；;。\n]|然后|并且|接着|之后|(?:并|再|后)(?:点击|按|输入|提交|勾选|选择|选中)/.test(text)) return null
  const match =
    text.match(/^(?:请\s*)?(?:在|从)\s*(.{1,120}?)\s*[中里内]\s*(?:选择|选中)\s*(.{1,140})$/u) ??
    text.match(
      /^(?:请\s*)?(?:在|从)\s*(.{0,100}?(?:下拉(?:选择)?(?:列表|菜单|选项|框)?|dropdown(?:\s*\(select\))?|select))\s*(?:选择|选中)\s*(.{1,140})$/iu,
    )
  if (!match) return null
  const field = match[1].trim()
  const option = match[2].replace(/^[“「『"'](.+)[”」』"']$/, '$1').trim()
  if (!option || !field) return null
  return { field, option }
}

// These two functions run in the target document. Keep them self-contained
// so both Playwright and ego lite can serialize them without any closures.
export function findNativeChoice(request: SelectRequest): NativeChoice | null {
  const normalize = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[“”「」『』"'\s:：*]/g, '')
  const field = normalize(request.field)
  const simple = field.replace(/(?:的)?下拉(?:选择)?(?:列表|菜单|选项|框)?$/, '')
  const generic = /^(?:下拉(?:选择)?(?:框|菜单|列表|选项)?|dropdown|select)$/.test(field)
  const visible = (el: Element) => {
    const rect = el.getBoundingClientRect()
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      !el.closest('[aria-hidden="true"],[inert]') &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
  }
  const rows = Array.from(document.querySelectorAll('select')).filter(visible)
  // A generic request cannot distinguish a native menu from a custom one.
  if (
    generic &&
    Array.from(document.querySelectorAll('[role="combobox"]:not(select),input[list],[aria-haspopup="listbox"]:not(select)')).some(
      visible,
    )
  )
    return null
  const matches = rows.filter((el) => {
    if (generic) return rows.length === 1
    const labels = Array.from(el.labels ?? [], (label) => {
      const clone = label.cloneNode(true) as HTMLElement
      clone.querySelectorAll('select,option,script,style').forEach((child) => child.remove())
      return clone.textContent ?? ''
    })
    const described = el
      .getAttribute('aria-labelledby')
      ?.split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent)
      .join(' ')
    return [...labels, described, el.name, el.id, el.getAttribute('aria-label'), el.title].some(
      (s) => s && (normalize(s) === field || (simple && normalize(s) === simple)),
    )
  })
  if (matches.length !== 1 || matches[0].multiple) return null
  const el = matches[0]
  const options = Array.from(el.options).filter((o) => o.label.trim() === request.option)
  if (!options.length) return null
  if (options.length > 1) throw Error('下拉框中存在多个同名选项，请使用脚本指定选项值')
  const choice = options[0]
  if (
    el.matches(':disabled,[aria-disabled="true"]') ||
    choice.matches(':disabled,[aria-disabled="true"]') ||
    choice.parentElement?.matches('optgroup:disabled')
  )
    throw Error('目标下拉框或选项已禁用')
  const selectors = [el.id && '#' + CSS.escape(el.id), el.name && 'select[name="' + CSS.escape(el.name) + '"]', 'select']
  const selector = selectors.find((q) => q && document.querySelectorAll(q).length === 1)
  if (!selector) return null
  return { selector, label: choice.label, value: choice.value, selected: choice.selected }
}
export function isChoiceSelected(choice: NativeChoice) {
  const el = document.querySelector(choice.selector)
  return (
    el instanceof HTMLSelectElement &&
    el.selectedOptions.length === 1 &&
    el.selectedOptions[0].label === choice.label &&
    el.value === choice.value
  )
}

// The SDK's aiAct (including YAML) delegates to this case's own agent.act.
// Decorate only this instance, without replacing runYaml or splitting tasks.
export function useNativeSelect(
  agent: Pick<Agent, 'act' | 'recordToReport'>,
  select: (request: SelectRequest) => Promise<NativeChoice | null>,
) {
  const original = agent.act.bind(agent)
  agent.act = async (prompt, options) => {
    const request = typeof prompt === 'string' ? parseSelectStep(prompt) : null
    if (request) {
      options?.abortSignal?.throwIfAborted()
      const chosen = await select(request)
      if (chosen) {
        options?.abortSignal?.throwIfAborted()
        await agent.recordToReport('原生下拉选择 · ' + request.option, {
          content: JSON.stringify({ selector: chosen.selector, label: chosen.label }),
        })
        return
      }
    }
    return original(prompt, options)
  }
}
