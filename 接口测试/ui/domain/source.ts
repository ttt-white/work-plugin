import { blank, site } from './model.ts'
import { responseCheckCode, type ResponseCheck } from './responseCheck.ts'
import type { TestCase } from './types.ts'

export function importSource(raw: string, projectID: string) {
  let item: Record<string, unknown>
  try {
    item = JSON.parse(raw)
  } catch {
    throw Error('请使用包含 name、url、mode 和操作内容的网页用例 JSON')
  }
  if (!item || !['ai', 'script', 'yaml'].includes(String(item.mode))) throw Error('仅支持 Playwright、AI 步骤或 YAML 网页来源')
  const row = blank(String(item.mode), projectID)
  for (const key of ['name', 'url', 'script', 'steps', 'expected', 'yaml', 'data'] as const) {
    if (item[key] !== undefined && typeof item[key] !== 'string') throw Error('请检查字段 ' + key + ' 的类型')
    if (typeof item[key] === 'string') row[key] = item[key]
  }
  if (!site(row.url)) throw Error('请检查来源地址，不能含账号和密码')
  return row
}
export function selectedClicks(script: string) {
  return script.split('\n').flatMap((line, index) => {
    const m = /^(\s*)await\s+(page\.(?:locator|getBy\w+)\([^;\n]*\)\.click\([^;\n]*\))\s*;?\s*$/.exec(line)
    return m ? [{ index, line, indent: m[1]!, click: m[2]! }] : []
  })
}
export function checkPatch(source: TestCase, line: number, values: Omit<ResponseCheck, 'trigger'>) {
  const item = selectedClicks(source.script).find((i) => i.index === line)
  if (source.mode !== 'script' || !item) throw Error('请选择脚本中已有的独立点击行')
  const snippet = responseCheckCode({ ...values, trigger: '__existing_click__' })
    .replace('page.locator("__existing_click__").click(),', () => item.click + ',')
    .split('\n')
    .map((x) => item.indent + x)
    .join('\n')
  const lines = source.script.split('\n')
  lines[line] = snippet
  return { before: item.line, after: snippet, script: lines.join('\n') }
}
