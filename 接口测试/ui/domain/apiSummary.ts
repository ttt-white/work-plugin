import type { APIRequest, TestCase } from './types.ts'

export const mixedMessage = '接口用例与网页用例请分批运行，分别保存为套件'
export function newAPI(): APIRequest {
  return {
    method: 'GET',
    auth: 'none',
    authHeader: '',
    params: [],
    body: '',
    timeoutMs: 30000,
    assertions: [{ kind: 'status', path: '', value: '2xx' }],
  }
}
export function apiPaths(url: string) {
  return [...new Set([...(url.split('?')[0] ?? '').matchAll(/\{([^{}?#/]+)\}/g)].map((m) => m[1]!))]
}
export function jsonError(value: string) {
  if (!value.trim()) return ''
  try {
    JSON.parse(value)
    return ''
  } catch (e) {
    return e instanceof Error ? 'JSON 格式错误 · ' + e.message : 'JSON 格式错误'
  }
}
// Match the importer's JSON Pointer encoding, including every item of an
// array. An absent optional parent does not require descendants to exist.
function requiredField(value: unknown, parts: string[], index = 0): boolean {
  const part = parts[index]
  if (part === undefined) return true
  if (part === '~2') return Array.isArray(value) && value.every((item: unknown) => requiredField(item, parts, index + 1))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const key = part.replaceAll('~1', '/').replaceAll('~0', '~')
  if (!Object.hasOwn(value, key)) return index < parts.length - 1
  const child = (value as Record<string, unknown>)[key]
  return child != null && requiredField(child, parts, index + 1)
}
export function apiPending(row: TestCase): string {
  const a = row.api
  if (row.mode !== 'api' || !a) return ''
  if (a.auth === 'pending') return '请在「认证」中确认文档要求的认证方式'
  const missing = apiPaths(row.url).find((name) => !a.params.some((p) => p.in === 'path' && p.name === name && p.value.trim()))
  if (missing) return '请补充路径参数 ' + missing
  const param = a.params.find((p) => p.required && (p.disabled || !p.value.trim()))
  if (param) return '请补充必填参数 ' + param.name
  if (a.bodyKind && a.bodyKind !== 'json') {
    const active = (a.form ?? []).filter((p) => !p.disabled)
    if (!active.length) return '请至少启用一个表单字段'
    if (a.form?.some((p) => p.required && (p.disabled || (!p.file && !p.value)))) return '请补充必填表单字段'
    if (active.some((p) => p.file && !p.upload)) return '请选择要上传的本机文件'
    return ''
  }
  if (a.bodyRequired && !a.body.trim()) return '请补充必填 JSON 请求体'
  if (a.body.trim()) {
    if (['GET', 'HEAD'].includes(a.method)) return 'GET 和 HEAD 请使用查询参数并清空请求体'
    const err = jsonError(a.body)
    if (err) return err
    if (a.requiredFields?.length) {
      const json: unknown = JSON.parse(a.body)
      for (const field of a.requiredFields) {
        if (!requiredField(json, field.slice(1).split('/'))) return '请补充请求体必填字段 ' + field.replaceAll('/~2/', '/[]/')
      }
    }
  }
  return ''
}
