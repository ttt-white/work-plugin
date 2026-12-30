import { apiPending, apiPreviewURL, apiSaveIssue, newAPI, syncPaths } from './api.ts'
import { bindingIssue, flowVariables } from './bindings.ts'
export { flowVariables } from './bindings.ts'
import { testRows } from './data.ts'
import type {
  APIAssertion,
  APIFlow,
  APIFlowRef,
  APIFlowSource,
  APIRequest,
  Library,
  Project,
  RequestCase,
  SiteEnvironment,
  TestCase,
} from './types.ts'

export const original = 'original'
export const byteLength = (s: string) => new TextEncoder().encode(s).length
export const message = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : '操作未完成，请重试'
export const randomId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join('')
export function blank(mode = 'script', projectID = ''): TestCase {
  return { id: '', name: '', url: '', projectID, mode, steps: '', expected: '', script: '', egoScript: '', yaml: '' }
}
export function newRequest(projectID = ''): RequestCase {
  return { ...blank('api', projectID), mode: 'api', api: newAPI() }
}
export function isRequest(c: TestCase): c is RequestCase {
  return c.mode === 'api' && !!c.api
}
export function cleanRequest(a: APIRequest): APIRequest {
  return {
    ...a,
    params: a.params ?? [],
    assertions: a.assertions ?? [],
    body: a.body ?? '',
    auth: a.auth || 'none',
    authHeader: a.authHeader ?? '',
  }
}
export function normalize(c: TestCase): TestCase {
  return { ...blank(), ...c, ...(c.api ? { api: cleanRequest(c.api) } : {}) }
}
export const emptyLibrary = (): Library => ({
  revision: '',
  projects: [],
  cases: [],
  datasets: [],
  environments: [],
  suites: [],
  sharedSteps: [],
  flowSites: [],
  limit: 1,
})
export function readLibrary(data: Library): Library {
  if (!data?.revision) throw Error('项目版本缺失，请重新加载测试库')
  return {
    ...data,
    limit: Math.max(1, data.limit || 1),
    cases: (data.cases ?? []).map(normalize),
    projects: data.projects ?? [],
    datasets: data.datasets ?? [],
    environments: data.environments ?? [],
    suites: data.suites ?? [],
    sharedSteps: data.sharedSteps ?? [],
    flowSites: data.flowSites ?? [],
  }
}
export function groupOptions(groups: Project[], root = '未分组') {
  const byId = new Map(groups.map((p) => [p.id, p]))
  return [
    { value: '', label: root },
    ...groups.map((p) => {
      const names = [p.name],
        seen = new Set([p.id])
      let parent = byId.get(p.parentID)
      while (parent && !seen.has(parent.id)) {
        names.unshift(parent.name)
        seen.add(parent.id)
        parent = byId.get(parent.parentID)
      }
      return { value: p.id, label: names.join(' / ') }
    }),
  ]
}
export function site(url: string) {
  try {
    const u = new URL(url)
    return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.origin : ''
  } catch {
    return ''
  }
}
export function destination(url: string, environment: string, envs: SiteEnvironment[]) {
  const origin = site(url)
  return environment === original || !environment
    ? origin
    : (envs.find((e) => e.id === environment)?.mappings.find((m) => m.from === origin)?.to ?? '')
}
export function clearUploads(api: APIRequest): APIRequest {
  if (!api.form?.some((p) => p.upload)) return api
  return { ...api, form: api.form.map((p) => (p.upload ? { ...p, upload: undefined } : p)) }
}
export function withURL(row: RequestCase, url: string): RequestCase {
  const api = site(row.url) === site(url) ? row.api : clearUploads(row.api)
  return { ...row, url, api: syncPaths(api, url) }
}
export const sampleRequest = (projectID: string): RequestCase => ({
  ...newRequest(projectID),
  name: '查询订单',
  url: 'http://127.0.0.1:41327/orders/{id}',
  data: '[\n  {"id":"1001"},\n  {"id":"1002"}\n]',
  api: {
    ...newAPI(),
    dataDriven: true,
    params: [
      { in: 'path', name: 'id', value: '{{data.id}}', required: true },
      { in: 'query', name: 'include', value: 'items' },
    ],
    assertions: [
      { kind: 'status', path: '', value: '200' },
      { kind: 'equals', path: 'data.state', value: '"paid"' },
    ],
  },
})
export function dataIssue(c: TestCase) {
  if (!c.data && !c.api?.dataDriven) return ''
  try {
    testRows(c.data ?? '')
    return ''
  } catch (e) {
    return message(e)
  }
}
export function saveIssue(c: RequestCase) {
  const total = (c.api.form ?? []).reduce((n, p) => n + (p.disabled ? 0 : (p.upload?.bytes ?? 0)), 0)
  if (total > 10 * 1024 * 1024) return '上传文件合计不能超过 10 MiB'
  return dataIssue(c) || apiSaveIssue(c)
}
export function readyIssue(c: RequestCase, flow = false) {
  return saveIssue(c) || apiPending(c) || bindingIssue(c, flow)
}
export function debugTarget(c: RequestCase, origin: string, row: number) {
  if (!origin || readyIssue(c)) return ''
  const values = c.api.dataDriven ? testRows(c.data ?? '')[row - 1] : undefined
  if (c.api.dataDriven && !values) return ''
  const url = c.url.trim().replace(/^https?:\/\/[^/?#]+/i, () => origin)
  return apiPreviewURL(url, c.api, values)
}
export function suggestValue(text: string, path: string): APIAssertion | undefined {
  if (
    !text ||
    text.length > 256 * 1024 ||
    /(?:password|token|session|secret|auth|cookie|api[-_]?key|credential|signature)/i.test(path)
  )
    return
  try {
    let value: unknown = JSON.parse(text)
    const keys = path === '$' ? [] : (path.match(/[^.[\]]+/g) ?? [])
    for (const key of keys) {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return
      value = (value as Record<string, unknown>)[key]
    }
    if (typeof value === 'object' && value !== null) return
    if (typeof value === 'number' && !Number.isSafeInteger(value)) return
    const encoded = JSON.stringify(value)
    if (!encoded || encoded.length > 256) return
    return { kind: 'equals', path, value: encoded }
  } catch {
    return
  }
}
export function sourceIssue(s: APIFlowSource) {
  if (!s.ref.runID) return '尚未采集，请先运行来源用例'
  if (s.changed) return '来源已变更，请重新采集'
  if (s.unavailable) return '采集不可用，请检查浏览器组件后重新采集'
  if (s.truncated || s.count > 200) return '超过 200 条调用，请缩小采集范围后重试'
  if (!s.count) return '未观察到 Fetch 或 XHR，请核对操作和站点范围'
  return ''
}
export const flowKey = (r: APIFlowRef) => JSON.stringify([r.caseID, r.rowID, r.runID])
export function flowCase(flow: APIFlow, source: APIFlowSource, projectID: string, index: number): RequestCase {
  const s = flow.steps[index]!
  return {
    ...newRequest(projectID),
    name: source.name + ' · 调用 ' + (index + 1),
    url: (s.call.origin || source.origin) + s.call.path,
    api: cleanRequest(s.request),
  }
}
export function flowIssue(flow: APIFlow, source: APIFlowSource, env: string, envs: SiteEnvironment[]) {
  if (flowKey(source.ref) !== flowKey(flow.ref)) return '采集批次不匹配，请重新打开'
  if (sourceIssue(source)) return sourceIssue(source)
  if (!flow.steps.some((s) => !s.disabled)) return '请启用至少一个调用'
  const variables = new Map<string, string>()
  for (const [i, step] of flow.steps.entries()) {
    if (step.disabled) continue
    const prefix = '调用 ' + (i + 1) + ' · '
    const c = flowCase(flow, source, '', i),
      issue = readyIssue(c, true)
    if (issue) return prefix + issue
    const target = destination(c.url, env, envs) || site(c.url)
    for (const key of flowVariables(c.api)) {
      if (!variables.has(key)) return prefix + '缺少上游变量 ' + key
      if (variables.get(key) !== target) return prefix + '变量不能跨站点使用'
    }
    for (const x of c.api.extracts ?? []) {
      if (!x.name || !x.path) return prefix + '请补充提取路径和变量名'
      variables.set(x.name, target)
    }
  }
  return ''
}
export const when = (at: number, seconds = true) =>
  at
    ? new Date(at).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: seconds ? '2-digit' : undefined,
        hour12: false,
      })
    : '—'
export const duration = (ms: number) =>
  ms < 1000
    ? ms + ' ms'
    : ms < 60000
      ? (ms / 1000).toFixed(2) + ' s'
      : Math.floor(ms / 60000) + ' 分 ' + Math.floor((ms % 60000) / 1000) + ' 秒'
export const bytes = (n: number) =>
  n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB'
export const active = (s: string) => ['queued', 'running', 'preparing', 'waiting', 'pending', 'stopping', 'canceling'].includes(s)
export const statuses: Record<string, string> = {
  queued: '排队中',
  running: '运行中',
  preparing: '准备中',
  waiting: '等待中',
  pending: '等待中',
  passed: '通过',
  failed: '失败',
  stopping: '停止中',
  canceling: '停止中',
  stopped: '已停止',
  cancelled: '已取消',
  canceled: '已停止',
  skipped: '已跳过',
  timeout: '超时',
  completed: '已完成',
  error: '出错',
  interrupted: '已中断',
}
