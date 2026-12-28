import type { APICatalog, APIRequest, Library, TestCase, Suite } from './types.ts'
import { byteLength, clearUploads, emptyLibrary, isRequest, normalize, randomId, saveIssue, site } from './model.ts'
import { testRows } from './data.ts'

export const assetFormat = 'midscene-workbench-assets/1'
type BundleFields = Pick<Library, 'projects' | 'cases' | 'sharedSteps' | 'datasets' | 'suites' | 'environments'>
export type Bundle = BundleFields & {
  format: typeof assetFormat
  catalogs: APICatalog[]
  settings: { workers: 1; video: 'off'; monthlyTokens: 0 }
}
export const settings = { workers: 1, video: 'off', monthlyTokens: 0 } as const
const str = (v: unknown) => (typeof v === 'string' ? v : '')
function array<T>(v: unknown): T[] {
  if (v == null) return []
  if (!Array.isArray(v)) throw Error('资产清单应为数组')
  return v
}
function objects<T extends { id: string; name: string }>(v: unknown): T[] {
  const rows = array<T>(v),
    ids = new Set<string>()
  for (const r of rows) {
    if (!str(r?.id).trim() || !str(r?.name).trim() || ids.has(r.id)) throw Error('存在空白或重复的资产标识，或缺少名称')
    ids.add(r.id)
  }
  return rows
}
function portableAPI(v: APIRequest): APIRequest {
  const { method, body, auth, authHeader, timeoutMs, document, contract, bodyKind, requiredFields } = v
  if (
    !method ||
    typeof method !== 'string' ||
    typeof body !== 'string' ||
    typeof auth !== 'string' ||
    typeof authHeader !== 'string' ||
    !Number.isInteger(timeoutMs)
  )
    throw Error('接口配置不完整')
  if (!['none', 'bearer', 'apiKey', 'pending', ''].includes(auth)) throw Error('不支持的认证配置')
  array(v.params)
  array(v.assertions)
  array(v.form)
  array(requiredFields)
  return {
    method,
    body,
    auth,
    authHeader,
    timeoutMs,
    document: str(document),
    contract: str(contract),
    bodyKind: str(bodyKind),
    dataDriven: !!v.dataDriven,
    bodyRequired: !!v.bodyRequired,
    checkContract: !!v.checkContract,
    requiredFields: requiredFields?.map(str),
    params: v.params.map((p) => ({
      name: str(p.name),
      in: str(p.in),
      value: str(p.value),
      required: !!p.required,
      disabled: !!p.disabled,
    })),
    assertions: v.assertions.map((a) => ({ kind: str(a.kind), path: str(a.path), value: str(a.value), disabled: !!a.disabled })),
    form: v.form?.map((f) => ({
      name: str(f.name),
      value: f.file ? '' : str(f.value),
      file: !!f.file,
      required: !!f.required,
      disabled: !!f.disabled,
    })),
  }
}
export function portable(c: TestCase): TestCase {
  if (!['api', 'ai', 'script', 'yaml'].includes(c.mode)) throw Error('只可导入接口用例或网页来源')
  const row = normalize(c)
  const api = row.mode === 'api'
  if (api && !row.api) throw Error('用例缺少接口配置')
  return {
    id: str(row.id),
    name: str(row.name),
    projectID: str(row.projectID),
    datasetID: str(row.datasetID),
    mode: row.mode,
    url: str(row.url),
    steps: api ? '' : str(row.steps),
    expected: api ? '' : str(row.expected),
    script: api ? '' : str(row.script),
    egoScript: api ? '' : str(row.egoScript),
    yaml: api ? '' : str(row.yaml),
    tags: str(row.tags),
    owner: str(row.owner),
    priority: str(row.priority),
    data: str(row.data),
    ...(api ? { api: portableAPI(clearUploads(row.api!)) } : {}),
  }
}
export function validateCase(row: TestCase) {
  if (!row.name.trim()) throw Error('请填写用例名称')
  if (!site(row.url)) throw Error('请填写不含凭据的完整 HTTP(S) 地址')
  if (row.data) testRows(row.data)
  if (isRequest(row)) {
    const issue = saveIssue(row)
    if (issue) throw Error(issue)
  } else if (row.mode === 'script' && !row.script.trim() && !row.egoScript.trim()) throw Error('请先填写 Playwright 脚本')
  else if (row.mode === 'ai' && (!row.steps.trim() || !row.expected.trim())) throw Error('请填写操作步骤与预期结果')
  else if (row.mode === 'yaml' && !row.yaml.trim()) throw Error('请填写 YAML')
}
export function parseBundle(text: string): Bundle {
  if (byteLength(text) > 8 * 1024 * 1024) throw Error('请拆分到 8 MiB 以内再导入')
  let value: Bundle
  try {
    value = JSON.parse(text.trim())
  } catch {
    throw Error('无法解析 JSON 备份')
  }
  if (value?.format !== assetFormat) throw Error('请使用 Test 导出的测试资产备份')
  const cases = objects<TestCase>(value.cases).map(portable)
  if (!cases.length || cases.length > 5000) throw Error('请选择包含 1 至 5,000 条用例的资产包')
  return {
    format: assetFormat,
    settings,
    cases,
    projects: objects(value.projects).map((p: { id: string; name: string; parentID?: string }) => ({
      id: p.id,
      name: p.name,
      parentID: str(p.parentID),
    })),
    datasets: objects<Library['datasets'][number]>(value.datasets).map((d) => ({ id: d.id, name: d.name, data: str(d.data) })),
    sharedSteps: objects<Library['sharedSteps'][number]>(value.sharedSteps).map((s) => ({
      id: s.id,
      name: s.name,
      kind: str(s.kind),
      body: str(s.body),
    })),
    environments: objects<Library['environments'][number]>(value.environments).map((e) => ({
      id: e.id,
      name: e.name,
      mappings: array<{ from: string; to: string }>(e.mappings).map((m) => ({ from: str(m.from), to: str(m.to) })),
    })),
    suites: objects<Suite>(value.suites)
      .filter((s) => s.browser === 'api')
      .map((s) => ({
        id: s.id,
        name: s.name,
        caseIDs: array<string>(s.caseIDs).map(str),
        browser: 'api',
        flow: !!s.flow,
        workers: s.workers,
        environmentID: str(s.environmentID),
      })),
    catalogs: array<APICatalog>(value.catalogs).map((d) => ({
      projectID: str(d.projectID),
      name: str(d.name),
      routes: array<{ method: string; url: string }>(d.routes).map((r) => ({ method: str(r.method), url: str(r.url) })),
    })),
  }
}
function stepRefs(c: TestCase) {
  return [...[c.script, c.egoScript, c.yaml, c.steps].join('\n').matchAll(/\{\{step:([^{}]+)\}\}/g)].map((m) => m[1]!)
}
export function subset(bundle: Bundle, ids: Set<string>, includeSuites: boolean) {
  const cases = bundle.cases.filter((c) => ids.has(c.id)),
    groupIds = new Set<string>(),
    stepIds = new Set<string>(),
    dataIds = new Set<string>(),
    envIds = new Set<string>(),
    missing = new Set<string>()
  if (!cases.length || cases.length !== ids.size) throw Error('请先选择有效用例')
  const parents = new Map(bundle.projects.map((p) => [p.id, p.parentID]))
  for (const c of cases) {
    validateCase(c)
    const seen = new Set<string>()
    let p = c.projectID
    while (p && !groupIds.has(p)) {
      if (!parents.has(p)) {
        missing.add('分组 ' + p)
        break
      }
      if (seen.has(p)) throw Error('分组存在循环引用')
      seen.add(p)
      p = parents.get(p)
    }
    for (const id of seen) groupIds.add(id)
    if (c.datasetID) dataIds.add(c.datasetID)
    for (const id of stepRefs(c)) stepIds.add(id)
  }
  const suites = includeSuites ? bundle.suites.filter((s) => s.browser === 'api' && s.caseIDs.some((id) => ids.has(id))) : []
  for (const s of suites) {
    for (const id of s.caseIDs) if (!ids.has(id)) missing.add('套件「' + s.name + '」的用例 ' + id)
    if (s.environmentID) envIds.add(s.environmentID)
  }
  function required<T extends { id: string }>(list: T[], refs: Set<string>, title: string) {
    const selected = list.filter((x) => refs.has(x.id)),
      found = new Set(selected.map((x) => x.id))
    for (const ref of refs) if (!found.has(ref)) missing.add(title + ' ' + ref)
    return selected
  }
  const projects = bundle.projects.filter((p) => groupIds.has(p.id)),
    datasets = required(bundle.datasets, dataIds, '数据集'),
    environments = required(bundle.environments, envIds, '环境'),
    sharedSteps = required(bundle.sharedSteps, stepIds, '公共步骤')
  if (missing.size) throw Error('缺少依赖 · ' + [...missing].slice(0, 12).join('、'))
  const catalogs = bundle.catalogs.filter(
    (d) => (!d.projectID || groupIds.has(d.projectID)) && cases.some((c) => c.api?.document === d.name),
  )
  return {
    format: assetFormat,
    settings,
    cases,
    projects,
    datasets,
    sharedSteps,
    environments,
    suites,
    catalogs,
  } satisfies Bundle
}
export function bundleFrom(lib: Library): Bundle {
  const { projects, cases, datasets, sharedSteps, environments, suites } = lib
  return {
    format: assetFormat,
    settings,
    projects,
    cases: cases.map(portable),
    datasets,
    sharedSteps,
    environments,
    suites: suites.filter((s) => s.browser === 'api'),
    catalogs: lib.catalogs ?? [],
  }
}
export function copyBundle(raw: string, ids: string[]): Library {
  const b = subset(parseBundle(raw), new Set(ids), true),
    out = emptyLibrary()
  const create = (rows: { id: string }[]) => new Map(rows.map((x) => [x.id, randomId()]))
  const project = create(b.projects),
    caseIds = create(b.cases),
    datasets = create(b.datasets),
    steps = create(b.sharedSteps),
    env = create(b.environments)
  const root = randomId()
  out.projects = [
    { id: root, parentID: '', name: '备份恢复' },
    ...b.projects.map((g) => ({ ...g, id: project.get(g.id)!, parentID: project.get(g.parentID) || root })),
  ]
  out.datasets = b.datasets.map((d) => ({ ...d, id: datasets.get(d.id)! }))
  out.environments = b.environments.map((e) => ({ ...e, id: env.get(e.id)! }))
  out.sharedSteps = b.sharedSteps.map((s) => ({ ...s, id: steps.get(s.id)! }))
  const replace = (s: string) => s.replace(/\{\{step:([^{}]+)\}\}/g, (_, id: string) => '{{step:' + steps.get(id) + '}}')
  out.cases = b.cases.map((c) => ({
    ...c,
    id: caseIds.get(c.id)!,
    projectID: project.get(c.projectID ?? '') || root,
    datasetID: datasets.get(c.datasetID ?? ''),
    script: replace(c.script),
    egoScript: replace(c.egoScript),
    steps: replace(c.steps),
    yaml: replace(c.yaml),
  }))
  out.catalogs = b.catalogs.map((d) => ({ ...d, projectID: project.get(d.projectID) || root }))
  out.suites = b.suites.map((s) => ({
    ...s,
    id: randomId(),
    environmentID: env.get(s.environmentID) || '',
    caseIDs: s.caseIDs.map((id) => caseIds.get(id)!),
  }))
  return out
}
