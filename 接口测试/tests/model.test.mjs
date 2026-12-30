import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apiPending, apiSaveIssue, formatJSON, newAPI, syncPaths } from '../ui/domain/api.ts'
import { responseSuggestions } from '../ui/domain/apiSuggestions.ts'
import { csvRows, testRows } from '../ui/domain/data.ts'
import {
  debugTarget,
  destination,
  flowIssue,
  newRequest,
  readyIssue,
  sampleRequest,
  site,
  sourceIssue,
  suggestValue,
  withURL,
} from '../ui/domain/model.ts'
import { checkPatch, importSource, selectedClicks } from '../ui/domain/source.ts'

const request = () => ({ ...newRequest(), url: 'https://store.example/orders', name: '订单' })

test('请求保存允许待补充项，调试前核对必填路径和嵌套字段', () => {
  const row = withURL(request(), 'https://store.example/a/{id}/{id}')
  assert.equal(apiSaveIssue(row), '')
  assert.equal(row.api.params.length, 1)
  assert.match(apiPending(row), /路径参数 id/)
  row.api.params[0].value = '42'
  assert.equal(readyIssue(row), '')
  assert.equal(syncPaths(row.api, '/different').params.length, 0)
  Object.assign(row.api, { method: 'POST', bodyRequired: true, requiredFields: ['/items', '/items/~2/a~1b', '/optional/value'] })
  assert.match(readyIssue(row), /必填 JSON/)
  row.api.body = '{"items":[{"a/b":0},{"a/b":null}]}'
  assert.match(readyIssue(row), /必填字段/)
  row.api.body = '{"items":[{"a/b":false}]}'
  assert.equal(readyIssue(row), '')
})
test('拒绝无效站点、明文认证、传输控制头、非法请求体和超出范围的配置', () => {
  for (const addr of [
    'file:///orders',
    'https://user:pw@orders.example',
    'https://api.example:0',
    'https://api.example/path#abc',
    'https://api.example/?%74oken=hidden',
    'https://api.example/%q',
  ])
    assert.ok(apiSaveIssue({ ...request(), url: addr }), addr)
  for (const name of ['Authorization', 'cookie', 'Host', 'Content-Length', 'X-API-Key', 'x\r\nInvalid']) {
    const c = request()
    c.api.params = [{ in: 'header', name, value: 'v' }]
    assert.ok(apiSaveIssue(c), name)
  }
  const c = request()
  c.api.body = '{}'
  assert.match(apiSaveIssue(c), /GET/)
  c.api.method = 'POST'
  c.api.body = '"' + '汉'.repeat(700000) + '"'
  assert.match(apiSaveIssue(c), /2 MiB/)
  c.api.body = ''
  c.api.timeoutMs = 60001
  assert.match(apiSaveIssue(c), /60000/)
  c.api.timeoutMs = 60000
  c.api.bodyKind = 'form'
  c.api.form = [{ name: 'token', value: 'unsafe' }]
  assert.match(apiSaveIssue(c), /认证/)
  c.api.form = [{ name: 'description', value: '好'.repeat(700000) }]
  assert.match(apiSaveIssue(c), /2 MiB/)
  c.api.form = []
  c.api.bodyKind = 'json'
  c.api.assertions.push({ kind: 'range', path: 'data.id', value: '[9,3]' })
  assert.match(apiSaveIssue(c), /第 2 条/)
})
test('路径、重复查询、环境和调试行按同一测试数据展开', () => {
  const c = sampleRequest('group')
  c.data = '[{"id":"上海/东"},{"id":2}]'
  c.api.params.push({ in: 'query', name: 'include', value: '{{data.id}}' })
  const env = [{ id: 'pre', mappings: [{ from: site(c.url), to: 'https://pre.example' }] }]
  assert.equal(debugTarget(c, destination(c.url, 'pre', env), 2), 'https://pre.example/orders/2?include=items&include=2')
  assert.match(debugTarget(c, site(c.url), 1), /%E4%B8%8A%E6%B5%B7%2F/)
  assert.equal(debugTarget(c, site(c.url), 3), '')
  assert.equal(destination(c.url, 'unknown', env), '')
  c.api.form = [{ name: 'pic', file: true, value: '', upload: { name: 'demo', bytes: 1 } }]
  assert.ok(withURL(c, site(c.url) + '/items').api.form[0].upload)
  assert.equal(withURL(c, 'https://next.example.com/items').api.form[0].upload, undefined)
})
test('变量必须占完整值，禁用列、缺失列和敏感目标不会进入预览', () => {
  const c = sampleRequest('')
  const p = c.api.params[0]
  c.data = '[{"id":false},{"n":1}]'
  assert.match(readyIssue(c), /第 2 行缺少数据列 id/)
  c.data = '[{"id":".."}]'
  assert.match(readyIssue(c), /路径参数/)
  c.data = '[{"id":0}]'
  p.value = 'foo-{{data.id}}'
  assert.match(readyIssue(c), /整个/)
  p.value = '123'
  assert.match(readyIssue(c), /至少绑定/)
  p.value = '{{flow.id}}'
  assert.match(readyIssue(c), /上游/)
  p.value = '{{data.id}}'
  c.api.params.push({ in: 'header', name: 'X-Trace', value: p.value })
  assert.match(readyIssue(c), /请求头/)
  c.api.params.at(-1).disabled = true
  assert.equal(readyIssue(c), '')
  c.api.method = 'POST'
  c.api.body = '{"{{data.id}}":0}'
  assert.match(readyIssue(c), /键名/)
  c.api.body = '{"session":["{{data.id}}"]}'
  assert.match(readyIssue(c), /敏感/)
  c.api.body = '{"items":["{{data.id}}"]}'
  assert.equal(readyIssue(c), '')
})
test('CSV 含逗号、引号、BOM、空值和换行，JSON 保留长编号', () => {
  assert.deepEqual(csvRows('\ufeffid,name\r\n001,"甲,""乙""\n两行"\r\n002,\r\n'), [
    { id: '001', name: '甲,"乙"\n两行' },
    { id: '002', name: '' },
  ])
  for (const raw of ['a,a\n1,2', 'a,b\n1', 'a\n"x', 'a\n"a"b', 'a\nb"']) assert.throws(() => csvRows(raw), /CSV/)
  assert.throws(() => testRows('[{"id":9007199254740993}]'), /安全整数/)
  assert.throws(() => testRows('[{"obj":{}}]'), /第 1 行/)
  assert.throws(() => testRows(JSON.stringify([{ q: 'x'.repeat(512 * 1024) }])), /512/)
  assert.match(formatJSON('{"n":9007199254740993,"s":"a,b"}'), /9007199254740993/)
})
test('响应建议默认只列结构，只有明确选择的非敏感字段才可读取等值', () => {
  const body = '{"data":{"state":"paid","token":"private","list":[{"id":42}],"large":9007199254740993}}'
  assert.doesNotMatch(JSON.stringify(responseSuggestions(body)), /paid|token|private|900719/)
  assert.deepEqual(suggestValue(body, 'data.state'), { kind: 'equals', path: 'data.state', value: '"paid"' })
  assert.equal(suggestValue(body, 'data.list[0].id').value, '42')
  for (const p of ['data.token', 'data.large', 'data.list', 'constructor', '__proto__'])
    assert.equal(suggestValue(body, p), undefined)
  assert.deepEqual(responseSuggestions('X'.repeat(262145)), [])
})
test('动线变量限同一来源与站点，失效、截断和上游跳过时阻止执行', () => {
  const ref = { runID: 'r', caseID: 'c', rowID: 'row1' },
    source = { ref, count: 2, origin: 'https://store.example', name: '订单' }
  const first = {
    call: { path: '/orders' },
    request: { ...newAPI(), method: 'POST', extracts: [{ name: 'orderId', path: 'data.id' }] },
  }
  const next = {
    call: { path: '/orders/{id}' },
    request: { ...newAPI(), params: [{ in: 'path', name: 'id', value: '{{flow.orderId}}', required: true }] },
  }
  const flow = { ref, steps: [first, next] },
    check = () => flowIssue(flow, source, 'original', [])
  assert.equal(check(), '')
  first.disabled = true
  assert.match(check(), /调用 2.*缺少上游/)
  first.disabled = false
  next.call.origin = 'https://next.example'
  assert.match(check(), /跨站点/)
  delete next.call.origin
  first.request.extracts.push(first.request.extracts[0])
  assert.match(check(), /不重复/)
  first.request.extracts.pop()
  first.request.extracts[0].path = 'data.token'
  assert.match(check(), /非敏感/)
  flow.ref = { ...ref, rowID: 'row2' }
  assert.match(check(), /批次/)
  for (const extra of [{ count: 201 }, { truncated: true }, { changed: true }, { unavailable: true }, { count: 0 }, { ref: {} }])
    assert.ok(sourceIssue({ ...source, ...extra }))
})
test('网页来源导入只保留可编辑配置，联合验证只监听原点击', () => {
  const src = importSource(
    JSON.stringify({
      id: 'old',
      mode: 'script',
      name: '订单',
      url: 'https://store.example',
      script: 'await page.title()\n  await page.locator("#go").click()\n',
      hasLogin: true,
      token: 'example',
    }),
    'g',
  )
  assert.equal(src.id, '')
  assert.equal(src.hasLogin, undefined)
  assert.equal(src.token, undefined)
  assert.equal(selectedClicks(src.script)[0].index, 1)
  const fields = { method: 'GET', path: '/orders', status: '200', field: 'data.state', target: '#status', query: 'q=1&q=2' }
  const { script } = checkPatch(src, 1, fields)
  assert.equal((script.match(/\.click\(/g) ?? []).length, 1)
  assert.match(script, /waitForResponse/)
  assert.doesNotMatch(script, /fetch\(|request\.get/)
  assert.throws(() => checkPatch(src, 1, { ...fields, query: 'token=1' }), /凭据/)
  assert.throws(() => checkPatch(src, 1, { ...fields, path: '//other.example/x' }), /同站点/)
})
