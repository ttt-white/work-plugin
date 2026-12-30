import type { APIDocument, APIImport, APIOperation, APIRequest, Library } from './types.ts'
import { apiMethods, apiPending, apiSaveIssue, newAPI, syncPaths } from './api.ts'
import { importDiff } from './apiSuggestions.ts'
import { byteLength, cleanRequest, newRequest, site } from './model.ts'

export function documentLimit(text: string) {
  if (!text.trim()) throw Error('请粘贴 OpenAPI 或 Swagger 的 JSON 内容')
  if (byteLength(text) > 8 * 1024 * 1024) throw Error('单份接口文档不能超过 8 MiB')
}
export function normalizeDoc(doc: APIDocument): APIDocument {
  if (!doc?.operations?.length || doc.operations.length > 5000) throw Error('一份文档应包含 1 至 5,000 个操作')
  return { ...doc, operations: doc.operations.map((o) => ({ ...o, request: cleanRequest(o.request) })) }
}
export function validBase(value: string) {
  return !!site(value) && /^https?:\/\//i.test(value) && !/[?#{}\\\s]/.test(value) && new URL(value).port !== '0'
}
export function inspectDocument(doc: APIDocument, lib: Library, project: string, base?: string) {
  const diff = importDiff(doc, project, lib.projects, lib.cases, base)
  const rows = doc.operations.map((o, i) => {
    const d = diff.rows[i]!,
      blocked = !!o.issue || d.tag.includes('跳过同步')
    return { ...d, index: i, op: o, blocked, valid: validBase((base ?? (o.baseURL || doc.baseURL)).trim()) }
  })
  return { rows, removed: diff.removed }
}
export function selectedImport(
  doc: APIDocument,
  projectID: string,
  base: string | undefined,
  rows: ReturnType<typeof inspectDocument>['rows'],
  selected: Set<number>,
  sync: boolean,
): APIImport {
  const chosen = rows.filter((r) => selected.has(r.index) && !r.blocked && (!r.id || sync))
  if (!chosen.length) throw Error('请勾选可导入的接口')
  if (chosen.some((r) => !r.valid)) throw Error('请填写不含查询参数、密码和占位符的 HTTP(S) 基础地址')
  return {
    projectID,
    baseURL: base ?? doc.baseURL,
    updateContracts: sync,
    operations: chosen.map(({ op }) => (base === undefined ? op : { ...op, baseURL: '' })),
    catalog: {
      projectID,
      name: doc.title || '未命名文档',
      routes: rows.filter((r) => !r.op.issue && r.valid).map((r) => ({ method: r.op.request.method, url: r.url })),
    },
  }
}

// A draft-only reader for older hosts. Never handles URLs or executes examples.
// Native import remains authoritative for schema validation and response contracts.
type Obj = Record<string, unknown>
const object = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const array = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
export function localDocument(text: string): APIDocument {
  documentLimit(text)
  let root: Obj
  try {
    root = object(JSON.parse(text.trim()))
  } catch {
    throw Error('无法解析 JSON，请检查文档格式')
  }
  const swagger = root.swagger === '2.0'
  if (!swagger && !/^3\.[012](?:\.\d+)?$/.test(str(root.openapi)))
    throw Error('支持 Swagger 2.0 和 OpenAPI 3.0 至 3.2 的 JSON 文档')
  function resolve(v: unknown): Obj {
    let node = object(v)
    for (let n = 0; Object.hasOwn(node, '$ref'); n++) {
      const path = str(node.$ref)
      if (n >= 32 || !path.startsWith('#/')) throw Error('仅支持文档内部引用，请移除外部或循环 $ref')
      node = root
      for (const part of path.slice(2).split('/')) {
        const k = part.replaceAll('~1', '/').replaceAll('~0', '~')
        if (!Object.hasOwn(node, k)) throw Error('文档内存在无法解析的 $ref')
        node = object(node[k])
      }
    }
    return node
  }
  const queue: unknown[] = [root]
  while (queue.length) {
    const n = queue.pop()
    if (!n || typeof n !== 'object') continue
    for (const [k, v] of Object.entries(n)) {
      if (k === '$ref' && !str(v).startsWith('#/')) throw Error('只允许文档内部引用，未请求外部地址')
      if (v && typeof v === 'object') queue.push(v)
    }
  }
  const server = (v: unknown) => str(object(array(v)[0]).url)
  const baseURL =
    swagger && str(root.host)
      ? (str(array(root.schemes)[0]) || 'https') + '://' + str(root.host) + str(root.basePath)
      : server(root.servers)
  const doc: APIDocument = {
    title: str(object(root.info).title),
    baseURL,
    operations: [],
    version: swagger ? 'Swagger 2.0' : 'OpenAPI ' + str(root.openapi),
  }
  let size = 0
  for (const [path, item] of Object.entries(object(root.paths)).sort(([a], [b]) => a.localeCompare(b))) {
    const entry = resolve(item)
    for (const method of apiMethods) {
      const raw = entry[method.toLowerCase()]
      if (!raw) continue
      if (doc.operations.length >= 5000) throw Error('文档超过 5,000 个操作，请拆分后导入')
      const op = resolve(raw),
        request: APIRequest = { ...newAPI(), method, document: doc.title }
      const row: APIOperation = {
        path,
        name: str(op.summary) || str(op.operationId) || method + ' ' + path,
        tag: str(array(op.tags)[0]),
        request,
        baseURL: server(op.servers) || server(entry.servers),
      }
      if (!path.startsWith('/') || path.startsWith('//') || /[?#\\]/.test(path)) row.issue = '路径无效'
      if (array(op.security ?? root.security).length) request.auth = 'pending'
      const seen = new Set<string>()
      function required(schema: Obj) {
        return array(schema.required).map(str).filter(Boolean)
      }
      function jsonBody(schema: Obj, mandatory: boolean) {
        request.bodyRequired = mandatory
        request.requiredFields = required(schema).map((k) => '/' + k.replaceAll('~', '~0').replaceAll('/', '~1'))
      }
      for (const rawParam of [...array(op.parameters), ...array(entry.parameters)]) {
        const p = resolve(rawParam),
          name = str(p.name),
          where = str(p.in),
          key = where + '\n' + name
        if (seen.has(key)) continue
        seen.add(key)
        const must = p.required === true || where === 'path'
        if (where === 'body') {
          jsonBody(resolve(p.schema), must)
          continue
        }
        if (/auth|password|secret|api[-_]?key|token|cookie|session/i.test(name)) {
          if (where === 'header') request.auth = 'pending'
          else if (must) row.issue = '请使用独立认证配置'
          continue
        }
        if (where === 'formData') {
          const file = p.type === 'file'
          if (file || !request.bodyKind) request.bodyKind = file ? 'multipart' : 'form'
          ;(request.form ??= []).push({ name, value: '', file, required: must, disabled: !must })
          continue
        }
        if (!['path', 'query', 'header'].includes(where)) {
          if (must) row.issue = '不支持的参数位置'
          continue
        }
        request.params.push({ in: where, name, value: '', required: must, disabled: !must })
      }
      const body = resolve(op.requestBody),
        content = object(body.content)
      const media = Object.keys(content).find(
        (s) =>
          s.endsWith('/json') || s.endsWith('+json') || s === 'multipart/form-data' || s === 'application/x-www-form-urlencoded',
      )
      if (media) {
        const schema = resolve(object(content[media]).schema)
        if (media.endsWith('/json') || media.endsWith('+json')) jsonBody(schema, !!body.required)
        else {
          request.bodyKind = media.startsWith('multipart') ? 'multipart' : 'form'
          request.bodyRequired = !!body.required
          const must = new Set(required(schema))
          request.form = Object.entries(object(schema.properties)).map(([name, p]) => ({
            name,
            value: '',
            required: must.has(name),
            file: resolve(p).format === 'binary',
            disabled: !must.has(name),
          }))
        }
      } else if (body.required) row.issue = '不支持的请求体格式'
      const codes = Object.keys(object(op.responses))
        .filter((k) => /^2\d\d$/.test(k))
        .sort()
        .join(',')
      if (codes) request.assertions = [{ kind: 'status', path: '', value: codes }]
      row.request = syncPaths(request, path)
      const check = { ...newRequest(), api: row.request, url: 'https://example.invalid' + path }
      row.issue ||= apiSaveIssue(check)
      row.pending = apiPending(check)
      size += byteLength(JSON.stringify(row))
      if (size > 24 * 1024 * 1024) throw Error('文档展开后超过 24 MiB，请拆分导入')
      doc.operations.push(row)
    }
  }
  return normalizeDoc(doc)
}

export function mergeRequest(old: APIRequest, next: APIRequest): APIRequest {
  if ((old.document && old.document !== next.document) || (old.bodyKind || 'json') !== (next.bodyKind || 'json')) return old
  const params = old.params.map((p) => ({ ...p })),
    form = (old.form ?? []).map((f) => ({ ...f }))
  for (const p of next.params) {
    const found = params.find(
      (q) => q.in === p.in && (p.name === q.name || (p.in === 'header' && q.name.toLowerCase() === p.name.toLowerCase())),
    )
    if (found) found.required = p.required || p.in === 'path'
    else params.push({ ...p, value: '', disabled: !p.required })
  }
  for (const f of next.form ?? []) {
    const existing = form.filter((q) => q.name === f.name)
    if (existing.some((q) => !!q.file !== !!f.file)) return old
    const found = existing.find((q) => !q.disabled) ?? existing[0]
    if (found) found.required = f.required
    else form.push({ ...f, value: '', upload: undefined, disabled: !f.required })
  }
  return {
    ...old,
    params,
    form,
    document: next.document,
    bodyRequired: next.bodyRequired,
    requiredFields: next.requiredFields,
    contract: next.contract || old.contract,
    checkContract: old.contract ? old.checkContract : next.checkContract,
  }
}
