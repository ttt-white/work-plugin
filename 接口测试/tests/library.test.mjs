import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localDocument, inspectDocument, selectedImport, mergeRequest, validBase } from '../ui/domain/document.ts'
import { bundleFrom, copyBundle, parseBundle, subset } from '../ui/domain/assets.ts'
import { scratchLibrary, updateScratch } from '../ui/domain/scratch.ts'
import { apiPending } from '../ui/domain/api.ts'
import { sampleRequest } from '../ui/domain/model.ts'
import { spec } from './service.mjs'
const parse = (value) => localDocument(JSON.stringify(value))
const domain = 'https://shop.example'
function importAll(lib, document, sync = false) {
  const { rows } = inspectDocument(document, lib, '')
  const input = selectedImport(document, '', undefined, rows, new Set(rows.map((r) => r.index)), sync)
  return updateScratch(lib, 'api.import', { apiImport: input }, [])
}
test('OpenAPI、Swagger 仅解析内联和内部引用，识别认证和文档上限', () => {
  const api = spec(domain),
    op = api.paths['/orders/{id}'].get
  api.components.parameters = { id: op.parameters[0] }
  op.parameters = [{ $ref: '#/components/parameters/id' }]
  op.security = [{ bearer: [] }]
  const request = parse(api).operations.find((o) => o.request.method === 'GET').request
  assert.equal(request.params[0].name, 'id')
  assert.equal(request.auth, 'pending')
  op.parameters[0].$ref = 'https://other.example/meta'
  assert.throws(() => parse(api), /内部引用/)
  op.parameters[0].$ref = '#/missing'
  assert.throws(() => parse(api), /无法解析/)
  op.parameters[0].$ref = '#/components/parameters/loop'
  api.components.parameters.loop = op.parameters[0]
  assert.throws(() => parse(api), /循环/)
  const v2 = parse({
    swagger: '2.0',
    host: 'shop.example',
    basePath: '/v1',
    schemes: ['https'],
    paths: { '/send': { post: { parameters: [{ name: 'file', in: 'formData', type: 'file', required: true }] } } },
  })
  assert.equal(v2.baseURL, domain + '/v1')
  assert.equal(v2.operations[0].request.bodyKind, 'multipart')
  assert.equal(v2.operations[0].request.form[0].file, true)
  for (const s of [domain + '/?id=1', 'https://user:pass@host.example', 'http://127.0.0.1:0', 'https://{host}'])
    assert.equal(validBase(s), false)
  assert.throws(() => localDocument('测'.repeat(3 * 1024 * 1024)), /8 MiB/)
  const large = { openapi: '3.0.3', paths: Object.fromEntries(Array.from({ length: 5000 }, (_, i) => ['/v' + i, { get: {} }])) }
  assert.equal(parse(large).operations.length, 5000)
  large.paths['/extra'] = { get: {} }
  assert.throws(() => parse(large), /5,000/)
})
test('文档重复同步按标签匹配，保留手填值、认证和断言，阻止歧义覆盖', () => {
  const api = spec(domain),
    doc = parse(api),
    empty = scratchLibrary()
  const { next: lib, result } = importAll(empty, doc)
  assert.equal(result.added, 2)
  assert.equal(result.pending, 1)
  assert.equal(empty.cases.length, 0)
  assert.equal(lib.projects.length, 1)
  assert.equal(lib.projects[0].name, '订单')
  assert.throws(() => importAll(lib, doc), /勾选/)
  const row = lib.cases.find((c) => c.api.method === 'GET')
  row.api.params[0].value = 'example'
  row.api.auth = 'bearer'
  row.api.assertions.push({ kind: 'exists', path: 'data.id', value: '' })
  api.paths['/orders/{id}'].get.parameters.push({ name: 'tenant', in: 'query', required: true })
  const changed = parse(api)
  assert.match(inspectDocument(changed, lib, '').rows.find((r) => r.id === row.id).tag, /参数变更/)
  const { next } = importAll(lib, changed, true)
  const saved = next.cases.find((c) => c.id === row.id)
  assert.equal(saved.api.params[0].value, 'example')
  assert.equal(saved.api.auth, 'bearer')
  assert.deepEqual(saved.api.assertions, row.api.assertions)
  assert.match(apiPending(saved), /tenant/)
  next.cases.push({ ...saved, id: 'duplicate' })
  const conflict = inspectDocument(changed, next, '').rows.find((r) => r.id === row.id)
  assert.ok(conflict.blocked)
  assert.match(conflict.tag, /多条/)
  assert.throws(() => selectedImport(changed, '', undefined, [conflict], new Set([conflict.index]), true), /勾选/)
})
test('同步保留有效文件引用，字段类型不兼容时保持原用例', () => {
  const old = sampleRequest('').api
  old.bodyKind = 'multipart'
  old.form = [{ name: 'photo', value: '', file: true, upload: { id: 'f', bytes: 1 } }]
  const changed = { ...old, form: [{ name: 'photo', file: true, required: true, value: '' }] }
  assert.equal(mergeRequest(old, changed).form[0].upload.id, 'f')
  changed.form[0].file = false
  assert.equal(mergeRequest(old, changed), old)
})
function libraryFixture() {
  const row = { ...sampleRequest('child'), id: 'C', hasLogin: true, secret: 'remove-this', datasetID: 'data' }
  const lib = {
    ...scratchLibrary(),
    cases: [row],
    projects: [
      { id: 'parent', name: '根目录', parentID: '' },
      { id: 'child', name: '订单', parentID: 'parent' },
    ],
    datasets: [{ name: '订单号', id: 'data', data: row.data }],
    environments: [{ name: '集成', id: 'preview', mappings: [{ from: domain, to: 'https://pre.example' }] }],
    suites: [{ name: '回归', id: 'suite', browser: 'api', caseIDs: ['C'], environmentID: 'preview', workers: 1 }],
  }
  return bundleFrom(lib)
}
test('备份选择依赖闭包，重映射全部 ID，跳过历史、账号、授权及定时任务', () => {
  const raw = JSON.stringify({
    ...libraryFixture(),
    timed: ['timer-marker'],
    history: ['run-marker'],
    accounts: ['secret-marker'],
  })
  const bundle = parseBundle(raw)
  assert.doesNotMatch(JSON.stringify(bundle), /remove-this|timer-marker|run-marker|secret-marker|hasLogin/)
  const ids = new Set(['C'])
  assert.equal(subset(bundle, ids, false).environments.length, 0)
  const copy = copyBundle(raw, [...ids])
  assert.equal(copy.projects.length, 3)
  assert.equal(copy.cases.length, 1)
  assert.notEqual(copy.cases[0].id, 'C')
  assert.equal(copy.cases[0].projectID, copy.projects[2].id)
  assert.equal(copy.projects[2].parentID, copy.projects[1].id)
  assert.equal(copy.cases[0].datasetID, copy.datasets[0].id)
  assert.deepEqual(copy.suites[0].caseIDs, [copy.cases[0].id])
  assert.equal(copy.suites[0].environmentID, copy.environments[0].id)
  assert.notEqual(copyBundle(raw, ['C']).projects[0].id, copy.projects[0].id)
})
test('缺少分组、数据集、环境或套件成员时没有部分写入', () => {
  const lib = scratchLibrary(),
    before = structuredClone(lib)
  for (const kind of ['projects', 'datasets', 'environments', 'cases']) {
    const data = libraryFixture()
    if (kind === 'cases') data.suites[0].caseIDs.push('missing')
    else data[kind] = []
    assert.throws(() => updateScratch(lib, 'assets.import', { text: JSON.stringify(data), ids: ['C'] }, []), /缺少依赖/)
    assert.deepEqual(lib, before)
  }
  const cyclic = libraryFixture()
  cyclic.projects[0].parentID = 'child'
  assert.throws(() => copyBundle(JSON.stringify(cyclic), ['C']), /循环引用/)
})
