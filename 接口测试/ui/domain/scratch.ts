import { copyBundle, validateCase } from './assets.ts'
import { inspectDocument, mergeRequest } from './document.ts'
import { emptyLibrary, isRequest, newRequest, randomId, readyIssue } from './model.ts'
import type { APIImport, APIImportResult, CaseRevision, Library, TestingOperations, Write } from './types.ts'
import type { Params, Result } from './client.ts'

type Mutable = { [K in keyof TestingOperations]: Params<K> extends Write ? K : never }[keyof TestingOperations]
type Change = { [K in Mutable]: { op: K; data: Omit<Params<K>, 'revision'> } }[Mutable]
export function scratchLibrary() {
  return { ...emptyLibrary(), revision: randomId() }
}
function put<T extends { name: string; id: string }>(rows: T[], data: T) {
  const item = { ...data, id: data.id || randomId(), name: data.name.trim() }
  if (!item.name) throw Error('请输入名称')
  const i = rows.findIndex((r) => r.id === item.id)
  if (!data.id) rows.unshift(item)
  else if (i < 0) throw Error('项目已移除，请重新选择')
  else rows[i] = item
  return item
}
function importDocument(lib: Library, input: APIImport): APIImportResult {
  const { projectID, baseURL, operations } = input
  const { rows } = inspectDocument({ title: '', baseURL, version: '', operations }, lib, projectID)
  const done: APIImportResult = { firstID: '', added: 0, skipped: 0, pending: 0, updated: 0 },
    seen = new Set<string>()
  const groups = new Map(lib.projects.filter((p) => p.parentID === projectID).map((p) => [p.name.toLowerCase(), p.id]))
  const saved = new Map(lib.cases.map((c) => [c.id, c]))
  for (const { id, op, url, blocked, valid } of rows) {
    const tag = op.tag.trim().toLowerCase(),
      key = [tag, url, op.request.method].join('\n')
    if (!valid || blocked || seen.has(key) || (id && !input.updateContracts)) {
      done.skipped++
      continue
    }
    seen.add(key)
    let row = saved.get(id)
    if (row && isRequest(row)) {
      const next = mergeRequest(row.api, op.request)
      if (JSON.stringify(next) === JSON.stringify(row.api)) {
        done.skipped++
        continue
      }
      row.api = next
      done.updated = (done.updated ?? 0) + 1
    } else {
      if (tag && !groups.has(tag)) groups.set(tag, put(lib.projects, { id: '', name: op.tag, parentID: projectID }).id)
      row = { ...newRequest(groups.get(tag) ?? projectID), id: randomId(), name: op.name, url, api: op.request }
      lib.cases.unshift(row)
      done.added++
    }
    validateCase(row)
    if (isRequest(row) && readyIssue(row)) done.pending++
    done.firstID ||= row.id
  }
  if (input.catalog) {
    lib.catalogs = [
      ...(lib.catalogs ?? []).filter((d) => d.name !== input.catalog!.name || d.projectID !== input.catalog!.projectID),
      input.catalog,
    ]
  }
  return done
}
function apply(lib: Library, { op, data }: Change, versions: CaseRevision[]): unknown {
  switch (op) {
    case 'assets.save': {
      const c = data.case
      validateCase(c)
      const previous = lib.cases.find((r) => r.id === c.id)
      if (previous) versions.push({ at: Date.now(), version: lib.revision, case: previous })
      return put(lib.cases, c)
    }
    case 'assets.group': {
      let parent = data.project.parentID
      const seen = new Set([data.project.id])
      while (parent) {
        if (seen.has(parent)) throw Error('不能将分组移入自身')
        seen.add(parent)
        parent = lib.projects.find((p) => p.id === parent)?.parentID ?? ''
      }
      if (
        lib.projects.some(
          (p) =>
            p.id !== data.project.id &&
            p.parentID === data.project.parentID &&
            p.name.toLowerCase() === data.project.name.trim().toLowerCase(),
        )
      )
        throw Error('同一层级下已有这个分组')
      return put(lib.projects, data.project)
    }
    case 'assets.suite':
      return put(lib.suites, data.suite)
    case 'assets.dataset':
      return put(lib.datasets, data.dataset)
    case 'assets.environment':
      return put(lib.environments, data.environment)
    case 'assets.shared':
      return put(lib.sharedSteps, data.shared)
    case 'assets.delete': {
      const { kind, id } = data
      if (
        (kind === 'group' && (lib.cases.some((c) => c.projectID === id) || lib.projects.some((g) => g.parentID === id))) ||
        (kind === 'case' && lib.suites.some((s) => s.caseIDs.includes(id))) ||
        (kind === 'environment' && lib.suites.some((s) => s.environmentID === id)) ||
        (kind === 'dataset' && lib.cases.some((c) => c.datasetID === id)) ||
        (kind === 'shared' &&
          lib.cases.some((c) => [c.steps, c.script, c.egoScript, c.yaml].some((v) => v.includes('{{step:' + id + '}}'))))
      )
        throw Error('项目仍有引用，请先移除依赖')
      const rows = {
        case: lib.cases,
        group: lib.projects,
        suite: lib.suites,
        environment: lib.environments,
        dataset: lib.datasets,
        shared: lib.sharedSteps,
      }[kind]
      const i = rows.findIndex((x) => x.id === id)
      if (i < 0) throw Error('该项目已不存在')
      rows.splice(i, 1)
      return true
    }
    case 'api.import':
      return importDocument(lib, data.apiImport)
    case 'assets.import': {
      const added = copyBundle(data.text, data.ids ?? [])
      for (const key of ['projects', 'cases', 'suites', 'datasets', 'sharedSteps', 'environments'] as const)
        Object.assign(lib, { [key]: [...added[key], ...lib[key]] })
      lib.catalogs = [...(lib.catalogs ?? []), ...(added.catalogs ?? [])]
      return { cases: added.cases.length }
    }
    default:
      throw Error('本次临时编辑不支持此操作，请在已授权的测试服务中使用。')
  }
}
// No persistent storage and no substitute for a native execution method.
export function updateScratch<K extends Mutable>(
  lib: Library,
  op: K,
  data: Omit<Params<K>, 'revision'>,
  versions: CaseRevision[],
) {
  const next = structuredClone(lib)
  const result = apply(next, { op, data: structuredClone(data) } as Change, versions) as Result<K>
  next.revision = randomId()
  return { next, result }
}
