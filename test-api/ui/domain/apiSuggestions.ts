import type { APIAssertion, APIDocument, APIRequest, Project, TestCase } from './types.ts'

// Suggest structure only. Debug values must never become part of a saved
// assertion automatically. Bound both the amount parsed and the UI list.
export function responseSuggestions(body: string) {
  const checks: APIAssertion[] = []
  if (!body || body.length > 256 * 1024) return checks
  function visit(value: unknown, path: string, depth: number) {
    if (depth > 8 || checks.length >= 120) return
    const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
    checks.push({ kind: 'type', path, value: type })
    if (Array.isArray(value)) {
      if (value.length) visit(value[0], path === '$' ? '[0]' : path + '[0]', depth + 1)
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (checks.length >= 120) break
        if (
          !/^[\p{L}\p{N}_-]{1,64}$/u.test(key) ||
          /token|password|cookie|secret|authorization|api[-_]?key|session|credential|signature|\d{10}/i.test(key)
        )
          continue
        visit(child, path === '$' ? key : path + '.' + key, depth + 1)
      }
    }
  }
  try {
    visit(JSON.parse(body), '$', 0)
  } catch {
    return []
  }
  return checks
}

// Match the native import key: normalize the origin but preserve the exact
// escaped path, placeholders and query string entered in the case.
function operationKey(project: string, method: string, url: string) {
  const key = URL.canParse(url) ? new URL(url).origin + url.replace(/^https?:\/\/[^/?#]+/i, '') : url
  return [project, method, key].join('\n')
}
function requestChanges(req: APIRequest, next: APIRequest) {
  const changes: string[] = []
  if (req.document && req.document !== next.document) return '来源文档不同，跳过同步'
  if ((req.bodyKind || 'json') !== (next.bodyKind || 'json')) return '请求体格式不同，跳过同步'
  const fields = req.form ?? []
  let formChanged = false
  for (const field of next.form ?? []) {
    const existing = fields.filter((p) => p.name === field.name)
    if (existing.some((p) => !!p.file !== !!field.file)) return '文件与文本字段不兼容，跳过同步'
    const match = existing.find((p) => !p.disabled) ?? existing[0]
    if (!match || !!field.required !== !!match.required) formChanged = true
  }
  if (formChanged) changes.push('表单变更')
  if (fields.some((f) => !next.form?.some((p) => p.name === f.name))) changes.push('保留文档外的表单字段')
  if (
    next.params.some((p) => {
      const q = req.params.find(
        (x) => x.in === p.in && (p.name === x.name || (p.in === 'header' && p.name.toLowerCase() === x.name.toLowerCase())),
      )
      return !q || !!q.required !== !!p.required
    })
  )
    changes.push('参数变更')
  if (
    !!next.bodyRequired !== !!req.bodyRequired ||
    JSON.stringify(req.requiredFields ?? []) !== JSON.stringify(next.requiredFields ?? [])
  )
    changes.push('必填项变更')
  if ((req.contract || '') !== (next.contract || '')) changes.push(next.contract ? '响应结构变更' : '保留原有响应结构')
  if (req.auth !== next.auth || req.authHeader !== next.authHeader) changes.push('认证差异 · 请核对')
  return changes.join('、') || '已有'
}
export function importDiff(doc: APIDocument, project: string, projects: Project[], cases: TestCase[], override?: string) {
  const groups = new Map(projects.filter((p) => p.parentID === project).map((p) => [p.name.toLowerCase(), p.id]))
  const scope = new Set([project, ...groups.values()])
  const saved = new Map<string, TestCase[]>()
  const orphaned = new Set<TestCase>()
  for (const c of cases) {
    if (!c.api || !scope.has(c.projectID || '')) continue
    const key = operationKey(c.projectID || '', c.api.method, c.url)
    const matches = saved.get(key) ?? []
    matches.push(c)
    saved.set(key, matches)
    if (doc.title && c.api.document === doc.title) orphaned.add(c)
  }
  const rows = doc.operations.map((op) => {
    const group = op.tag ? groups.get(op.tag.trim().toLowerCase()) : project
    const url = (override ?? (op.baseURL || doc.baseURL)).trim().replace(/\/+$/, '') + op.path
    const matches = group === undefined ? [] : (saved.get(operationKey(group, op.request.method, url)) ?? [])
    const c = matches[0]
    if (!c?.api) return { url, tag: '新增', id: '', asserted: false }
    for (const match of matches) orphaned.delete(match)
    const asserted = matches.some((match) =>
      match.api?.assertions.some((a) => !a.disabled && !['status', 'time'].includes(a.kind)),
    )
    const tag =
      matches.length > 1
        ? '多条用例匹配，跳过同步'
        : op.contractIssue
          ? '契约解析失败，跳过同步'
          : requestChanges(c.api, op.request)
    return { url, tag, id: c.id, asserted }
  })
  return { rows, removed: [...orphaned] }
}
