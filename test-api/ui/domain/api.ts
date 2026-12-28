import type { APIRequest, TestCase } from './types.ts'

import { apiPaths, jsonError } from './apiSummary.ts'
export { apiPaths, apiPending, jsonError, mixedMessage, newAPI } from './apiSummary.ts'

export const apiMethods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
export const apiWrite = (method: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method)
export function syncPaths(request: APIRequest, url: string) {
  const paths = apiPaths(url)
  const params = request.params.filter((p) => p.in !== 'path' || paths.includes(p.name))
  for (const name of paths) {
    if (!params.some((p) => p.in === 'path' && p.name === name)) params.push({ in: 'path', name, value: '', required: true })
  }
  return { ...request, params }
}
// Pretty-print valid JSON without converting 64-bit identifiers to JS numbers.
export function formatJSON(raw: string) {
  if (!raw.trim() || jsonError(raw)) return raw
  let formatted = '',
    depth = 0,
    quoted = false,
    escape = false,
    last = ''
  const line = () => '\n' + '  '.repeat(Math.min(48, depth))
  for (const c of raw) {
    if (quoted) {
      formatted += c
      if (escape) escape = false
      else if (c === '\\') escape = true
      else if (c === '"') quoted = false
      last = c
      continue
    }
    if (/\s/.test(c)) continue
    if (c === '}' || c === ']') {
      depth--
      if (last !== '{' && last !== '[') formatted += line()
    } else if (last === '{' || last === '[' || last === ',') formatted += line()
    if (c === '{' || c === '[') depth++
    if (c === '"') quoted = true
    formatted += c === ':' ? ': ' : c
    last = c
  }
  return formatted
}
const headerPattern = /^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/
const reservedHeaders = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'trailer',
  'upgrade',
  'proxy-authorization',
  'cookie',
  'set-cookie',
])
function validHeader(name: string) {
  return headerPattern.test(name) && !reservedHeaders.has(name.toLowerCase())
}
export const fieldPattern = /^(?:\$\.)?(?:[^.[\]\s$]+|\$?\[\d+\])(?:\.[^.[\]\s$]+|\[\d+\])*$/
export function apiSaveIssue(row: TestCase) {
  const a = row.api
  if (!a) return '请填写接口配置'
  if (!!row.data !== !!a.dataDriven || row.hasLogin) return '接口用例不能使用网站账号或网页测试数据，请检查用例配置'
  if (!Number.isInteger(a.timeoutMs) || a.timeoutMs < 1 || a.timeoutMs > 60000) return '请填写 1 至 60000 毫秒的超时时间'
  const url = row.url.trim()
  if (!apiMethods.includes(a.method)) return '请检查接口请求方法'
  if (!/^https?:\/\/[^/?#]+/i.test(url) || !URL.canParse(url) || /[#\s\\]|%(?![\da-f]{2})/i.test(url))
    return '请填写完整的 HTTP(S) 地址，移除空格和锚点'
  const parsed = new URL(url)
  if (parsed.username || parsed.password || parsed.port === '0' || /[{}]/.test(parsed.host)) return '请检查站点端口并移除账号密码'
  const path = url.split('?')[0] ?? ''
  if (/[{}]/.test(path.replace(/\{[^{}?#/]+\}/g, '')) || /[{};]/.test(parsed.search))
    return '请检查查询参数编码，仅在路径中使用 {名称} 占位符'
  if ((!a.bodyKind || a.bodyKind === 'json') && a.form?.length) return '请先移除表单字段'
  if (a.bodyKind && a.bodyKind !== 'json') {
    if (!['form', 'multipart'].includes(a.bodyKind) || a.body || ['GET', 'HEAD'].includes(a.method))
      return '请检查表单格式或请求方法'
    const fields = a.form ?? [],
      encoder = new TextEncoder()
    if (fields.length > 500) return '最多允许 500 个表单字段'
    if (
      fields.some(
        (p) =>
          !p.name.trim() ||
          encoder.encode(p.name).length > 256 ||
          /[\r\n]/.test(p.name) ||
          p.name.includes('\0') ||
          (p.file ? a.bodyKind !== 'multipart' || !!p.value : !!p.upload),
      )
    )
      return '请检查表单字段名和文件类型'
    if (fields.reduce((n, p) => n + encoder.encode(p.name).length + encoder.encode(p.value).length, 0) > 2 * 1024 * 1024)
      return '表单文本合计不能超过 2 MiB'
    if (a.params.some((p) => !p.disabled && p.in === 'header' && p.name.toLowerCase() === 'content-type'))
      return '表单自动设置 Content-Type，请移除手工请求头'
  }
  if (a.params.length > 1000 || a.assertions.length > 200) return '单条用例最多 1000 个参数和 200 条断言'
  if (a.body.length > 0 && new TextEncoder().encode(a.body).length > 2 * 1024 * 1024) return '请求体不能超过 2 MiB'
  if (a.body.trim() && ['GET', 'HEAD'].includes(a.method)) return 'GET 和 HEAD 请使用查询参数并清空请求体'
  if (a.auth === 'apiKey' && !validHeader(a.authHeader)) return '请填写有效的 API Key 请求头名称'
  if (
    a.params.some(
      (p) =>
        p.in === 'header' &&
        (!validHeader(p.name.trim()) ||
          [...p.value].some((c) => (c.charCodeAt(0) < 32 && c !== '\t') || c.charCodeAt(0) === 127)),
    )
  )
    return '请检查请求头名称和值，不能覆盖主机或传输控制字段'
  if (a.params.some((p) => p.in === 'path' && (p.value === '.' || p.value === '..'))) return '路径参数不能为 . 或 ..'
  if (a.params.some((p) => !p.name.trim())) return '请补充参数名称或移除空行'
  const sensitive =
    /^(?:(?:x[-_])?(?:api[-_]?key|auth(?:orization)?|(?:access[-_]?|refresh[-_]?)?token|secret|password|passwd)|cookie|set-cookie|proxy-authorization|client[-_]?secret)$/i
  if (
    a.params.some(
      (p) =>
        sensitive.test(p.name.trim()) ||
        (p.in === 'header' && a.auth === 'apiKey' && p.name.trim().toLowerCase() === a.authHeader.toLowerCase()),
    ) ||
    a.form?.some((p) => sensitive.test(p.name.trim())) ||
    [...parsed.searchParams.keys()].some((k) => sensitive.test(k))
  )
    return '请在「认证」中设置密钥，移除地址或参数中的凭据'
  for (const [i, c] of a.assertions.entries()) {
    if (c.disabled) continue
    const prefix = '第 ' + (i + 1) + ' 条断言 · '
    if (c.kind === 'status' && !c.value.split(',').every((code) => /^(?:[1-5]\d\d|2xx)$/i.test(code.trim())))
      return prefix + '请填写状态码或 2xx，多个状态码使用逗号分隔'
    if (c.kind === 'time' && (!/^\d+$/.test(c.value) || Number(c.value) <= 0 || !Number.isSafeInteger(Number(c.value))))
      return prefix + '请填写正整数毫秒值'
    if (c.kind === 'header' && (!validHeader(c.path) || /authorization|token|secret|password|cookie|api[-_]?key/i.test(c.path)))
      return prefix + '请填写非敏感响应头'
    if (c.kind === 'length' && (!/^\d+$/.test(c.value) || !Number.isSafeInteger(Number(c.value))))
      return prefix + '请填写非负整数长度'
    if (c.kind === 'range') {
      try {
        const pair: unknown = JSON.parse(c.value)
        if (
          !Array.isArray(pair) ||
          pair.length !== 2 ||
          !pair.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)) ||
          Number(pair[0]) > Number(pair[1])
        )
          throw Error()
      } catch {
        return prefix + '请填写数字范围，如 [0,100]'
      }
    }
    if (!['header', 'status', 'time'].includes(c.kind) && c.path !== '$' && !fieldPattern.test(c.path))
      return prefix + '请填写字段路径，如 data.list[0].id'
    if (c.kind !== 'exists' && !c.value.trim()) return prefix + '请填写预期值'
  }
  return jsonError(a.body)
}
export function apiPreviewURL(url: string, a: APIRequest, values?: Record<string, string | number | boolean>) {
  function bound(value: string) {
    const key = /^\{\{data\.([^{}]+)\}\}$/.exec(value)?.[1]
    return values && key && Object.hasOwn(values, key) ? String(values[key]) : value
  }
  const rendered = url.replace(/\{([^{}?#/]+)\}/g, (key: string, name: string) => {
    const p = a.params.find((p) => p.in === 'path' && p.name === name)
    return p?.value ? encodeURIComponent(bound(p.value)) : key
  })
  const params = new URLSearchParams()
  for (const p of a.params) if (p.in === 'query' && !p.disabled && p.name.trim()) params.append(p.name.trim(), bound(p.value))
  params.sort()
  return rendered + (params.size ? (url.includes('?') ? '&' : '?') + params.toString() : '')
}
