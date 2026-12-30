import type { APIRequest, RequestCase } from './types.ts'
import { testRows } from './data.ts'
import { fieldPattern } from './api.ts'

// Keep this in step with Test's bindAPI and validateExtractions. Only whole
// scalar values can be bound. A variable never selects an address or header.
const sensitive =
  /auth|log[-_]?in|logout|sign[-_]?(in|out|up)|register|passwd|password|session|token|secret|cookie|csrf|xsrf|credential|api[-_]?key|captcha|sso|otp|signature/i
const placeholder = /\{\{(?:data|flow)\./
const namePattern = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/

type Binding = { scope: string; key: string; path: boolean; required: boolean }
function collect(api: APIRequest) {
  const found: Binding[] = []
  function add(value: string, blocked: boolean, path = false, required = false) {
    if (!placeholder.test(value)) return
    const match = /^\{\{(data|flow)\.([^{}]+)\}\}$/.exec(value)
    if (!match) throw Error('变量须占据整个参数或 JSON 值，如 {{data.id}}')
    const [, scope, key] = match
    if (blocked || sensitive.test(key!)) throw Error('变量不能用于请求头或敏感字段')
    if (scope === 'flow' && !namePattern.test(key!)) throw Error('动线变量名须为字母、数字或下划线，且不能以数字开头')
    found.push({ scope: scope!, key: key!, path, required })
  }
  for (const p of api.params ?? [])
    if (!p.disabled) add(p.value, !['path', 'query'].includes(p.in) || sensitive.test(p.name), p.in === 'path', !!p.required)
  for (const p of api.form ?? []) if (!p.disabled && !p.file) add(p.value, sensitive.test(p.name), false, !!p.required)
  function visit(value: unknown, blocked = false, depth = 0) {
    if (depth > 128) throw Error('请求体嵌套过深')
    if (typeof value === 'string') add(value, blocked)
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (placeholder.test(key)) throw Error('变量不能用作 JSON 键名')
        visit(child, blocked || sensitive.test(key), depth + 1)
      }
    }
  }
  if (api.body && (api.body.includes('{{') || api.body.includes('\\u'))) visit(JSON.parse(api.body))
  return found
}
export function flowVariables(api: APIRequest) {
  try {
    return [
      ...new Set(
        collect(api)
          .filter((v) => v.scope === 'flow')
          .map((v) => v.key),
      ),
    ]
  } catch {
    return ['无效变量']
  }
}
export function bindingIssue(c: RequestCase, flow = false) {
  try {
    const vars = collect(c.api)
    if (flow) {
      if (vars.some((v) => v.scope !== 'flow')) return '动线只可引用前序调用提取的 {{flow.变量名}}'
      const names = new Set<string>()
      if ((c.api.extracts?.length ?? 0) > 32) return '每次调用最多提取 32 个字段'
      for (const x of c.api.extracts ?? []) {
        if (!namePattern.test(x.name) || names.has(x.name) || sensitive.test(x.name))
          return '请使用不重复的非敏感变量名，以字母或下划线开头'
        if (new TextEncoder().encode(x.path).length > 256 || !fieldPattern.test(x.path) || sensitive.test(x.path))
          return '请指定非敏感业务字段路径，如 data.orderId'
        names.add(x.name)
      }
      return ''
    }
    if (vars.some((v) => v.scope === 'flow')) return '此调用依赖上游变量，请运行整条动线'
    if (!c.api.dataDriven) return vars.length ? '请先在「数据」中启用测试数据' : ''
    if (!vars.length) return '请至少绑定一列测试数据，如 {{data.id}}'
    const columns = new Map<string, { path: boolean; required: boolean }>()
    for (const { key, path, required } of vars) {
      const prev = columns.get(key)
      columns.set(key, { path: path || !!prev?.path, required: required || !!prev?.required })
    }
    for (const [i, row] of testRows(c.data ?? '').entries()) {
      for (const [key, info] of columns) {
        const label = '第 ' + (i + 1) + ' 行'
        if (!Object.hasOwn(row, key)) return label + '缺少数据列 ' + key
        const value = String(row[key])
        if ((info.path || info.required) && !value.trim()) return label + '的必填列 ' + key + ' 不能为空'
        if (info.path && (value === '.' || value === '..')) return label + '的路径参数不能为 . 或 ..'
      }
    }
  } catch (e) {
    return e instanceof Error ? e.message : '请检查变量绑定'
  }
  return ''
}
