import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, emptyAssets, normalizeAssets, orderExample, matrixPreset, token } from '../../ui/web/model.ts';
import {
  bodyKey,
  canonicalData,
  httpURL,
  inspectPlan,
  mappedURL,
  marker,
  normalizeDraft,
  origin,
  parseData,
  retryRequest,
  validateEnvironment,
  validatePreview,
} from '../../ui/web/planning.ts';
import { appendCopies, chatDraft, changes, importDraft, readBundle, selectedBundle, subset } from '../../ui/web/transfer.ts';
import { LocalLibrary, checkGroup, references } from '../../ui/web/library.ts';
import { runSamples } from '../../ui/shared/contracts/runs.ts';
import { checkedImage, cleanFrames, failureIndex, fromIndex, readReplay, usage } from '../../ui/shared/replay/timeline.ts';
const seed = () => {
  const c = { ...orderExample('default'), id: 'case-1' };
  const a = { ...emptyAssets(), revision: 'before', cases: [c] };
  const suite = {
    id: 'suite-1',
    caseIDs: [c.id],
    name: '多端回归',
    browser: 'headless',
    workers: 2,
    profiles: matrixPreset(),
    environmentID: '',
  };
  a.suites = [suite];
  return { a, c, suite };
};

test('CSV 引号、换行、BOM、前导零、布尔与安全整数', () => {
  const data = parseData('\uFEFForder,note\r\n01,"订单,一"\r\n02,"a""b\nc"\r\n');
  assert.deepEqual(data, [
    { order: '01', note: '订单,一' },
    { order: '02', note: 'a"b\nc' },
  ]);
  assert.deepEqual(parseData('[{"flag":true,"total":2.5}]'), [{ flag: true, total: 2.5 }]);
  assert.equal(canonicalData('order\n001'), '[{"order":"001"}]');
  assert.deepEqual(parseData('  '), []);
  for (const bad of [
    'a,a\n1,2',
    'a,\n1,2',
    'a\n"unfinished',
    'a,b\n1',
    'a\n1"2',
    'a\n"k"x',
    '[]',
    '{}',
    '[{"order":9007199254740992}]',
    '[null]',
    '[{"":1}]',
    '[{}]',
    '[{"a":null}]',
    '[{"a":{}}]',
    '[[],[]]',
    'not-json',
    'col\n' + '单'.repeat(180000),
  ])
    assert.throws(() => parseData(bad), undefined, bad.slice(0, 16));
});
test('入口站点只替换 origin，保留路径、参数与片段，拦截跨站账号', () => {
  const { c } = seed();
  c.url = 'https://TEST.invalid:443/a%2Fb?x=%23#保留';
  const env = validateEnvironment({
    id: 'qa',
    name: '预发',
    mappings: [{ from: 'https://test.invalid/', to: 'http://[::1]:8181' }],
  });
  assert.equal(mappedURL(c, env), 'http://[::1]:8181/a%2Fb?x=%23#保留');
  assert.equal(mappedURL(c), c.url);
  assert.throws(() => mappedURL({ ...c, hasLogin: true }, env), /跨站点/);
  assert.throws(() => validateEnvironment({ ...env, mappings: [...env.mappings, ...env.mappings] }), /映射一次/);
  for (const bad of [
    'file:///tmp',
    'ftp://example.org',
    'https://user:token@test.invalid',
    'http://@host',
    '//host',
    'http://localhost:0',
    'https://site\\@x/',
    'javascript:void(0)',
  ])
    assert.throws(() => httpURL(bad));
  for (const bad of ['https://host/f', 'https://host?', 'https://host/#x', 'https://host/a/..']) assert.throws(() => origin(bad));
});
test('双执行器各自保留内容，缺少目标脚本不转用另一份', () => {
  const { a, c, suite } = seed();
  assert.equal(bodyKey(c, 'ego'), 'egoScript');
  assert.equal(bodyKey(c, 'headed'), 'script');
  const original = c.script;
  c.script = '';
  assert.throws(() => inspectPlan(a, suite), /Playwright/);
  assert.equal(inspectPlan(a, { ...suite, browser: 'ego', profiles: [] }).total, 2);
  c.script = original;
  c.egoScript = '';
  assert.throws(() => inspectPlan(a, { ...suite, browser: 'ego', profiles: [] }), /缺少 ego/);
  assert.equal(normalizeDraft(c, a).script, original);
  assert.equal(inspectPlan(a, suite).total, 8);
  c.hasLogin = true;
  assert.throws(() => normalizeDraft({ ...c, url: 'https://other.invalid' }, a), /解除/);
});
test('矩阵数量、尺寸、上限和 Firefox / WebKit 的账号与类型限制', () => {
  const { a, c, suite } = seed();
  const p = matrixPreset()[0];
  const check = (patch) => inspectPlan(a, { ...suite, ...patch });
  for (const width of [0, 239, 4097, 250.3, NaN]) assert.throws(() => check({ profiles: [{ ...p, width }] }), /240/);
  assert.equal(check({ profiles: [{ ...p, width: 240, height: 4096 }] }).total, 2);
  assert.throws(() => check({ profiles: [p, p] }), /重复/);
  assert.throws(() => check({ profiles: Array(37).fill(p) }), /36/);
  assert.throws(() => check({ browser: 'ego' }), /真实窗口/);
  assert.throws(() => check({ caseIDs: [] }), /选择/);
  assert.throws(() => check({ workers: 3 }), /并行/);
  for (const engine of ['firefox', 'webkit']) {
    const profiles = [{ ...p, engine }];
    c.hasLogin = true;
    assert.throws(() => check({ profiles }), /未绑定/);
    c.hasLogin = false;
    c.mode = 'ai';
    assert.throws(() => check({ profiles }), /未绑定/);
    c.mode = 'script';
    assert.equal(check({ profiles }).total, 2);
  }
  c.data = JSON.stringify(Array(2501).fill({ x: '1' }));
  assert.throws(() => check({}), /10,000/);
  c.data = JSON.stringify(Array(2500).fill({ x: '1' }));
  c.script = 'x'.repeat(8000);
  assert.throws(() => check({}), /64 MiB/);
});
test('模拟规则和视觉遮罩校验保持与运行程序一致', () => {
  const { a, suite } = seed();
  const mock = { method: 'GET', path: '/orders', status: 200, body: '{}', delay: 0 };
  const check = (checks) => inspectPlan(a, { ...suite, checks });
  for (const patch of [
    { method: 'FAKE' },
    { path: '/token' },
    { path: '//other' },
    { path: '/a/../b' },
    { path: '/a?q=2' },
    { body: 'x' },
    { method: 'HEAD' },
    { status: 302 },
    { status: 204 },
    { status: 0 },
    { delay: 30001 },
  ])
    assert.throws(() => check({ mocks: [{ ...mock, ...patch }] }));
  assert.throws(() => check({ mocks: [mock, mock] }), /重复/);
  const visual = { pixels: 0, tolerance: 10, percent: 1, masks: ['.date'] };
  assert.equal(check({ mocks: [mock], visual }).total, 8);
  for (const patch of [{ pixels: 2 }, { percent: 101 }, { masks: [''] }, { masks: Array(31).fill('a') }, { tolerance: 256 }])
    assert.throws(() => check({ visual: { ...visual, ...patch } }));
});
test('共享步骤与数据绑定失效，阻止预览', () => {
  const { a, c, suite } = seed();
  const step = { id: 'shared', name: '前置', kind: 'script', body: 'await page.title()' };
  c.script = marker(c, step);
  assert.throws(() => inspectPlan(a, suite), /失效/);
  a.sharedSteps.push(step);
  assert.equal(inspectPlan(a, suite).total, 8);
  c.mode = 'ai';
  c.expected = '{{data.missing}}';
  assert.throws(() => inspectPlan(a, suite), /缺少数据列/);
  c.mode = 'script';
  c.datasetID = 'unknown';
  assert.throws(() => normalizeDraft(c, a), /数据集/);
  c.datasetID = '';
  assert.equal(marker({ ...c, mode: 'yaml' }, step), '      - aiAct: "{{step:shared}}"');
});
test('只复测原行，拒绝修改过的行标识、执行器和缺失的预览', () => {
  const { detail, retry, preview } = runSamples;
  const req = retryRequest(detail.runId, detail.rows[0]);
  assert.deepEqual(req, retry.request);
  validatePreview(preview.result, req);
  assert.throws(() => retryRequest(detail.runId, { ...detail.rows[0], status: 'passed' }));
  assert.throws(() => validatePreview(preview.result, { ...req, caseIDs: ['changed'] }), /执行行/);
  assert.throws(() => validatePreview(preview.result, { browser: 'ego' }), /执行器/);
  assert.throws(() => validatePreview({ ...preview.result, total: 0 }, req), /不完整/);
});
test('复制仅包含所选用例和完整依赖，重建引用并剔除账号、授权和历史', () => {
  const { a, c, suite } = seed();
  c.hasLogin = true;
  a.projects.push({ id: 'orders', name: '订单', parentID: 'default' });
  c.projectID = 'orders';
  a.sharedSteps = [
    { id: 'before', kind: 'script', body: 'await page.title()', name: '检查标题' },
    { id: 'unused', kind: 'ai', body: '忽略', name: '其他' },
  ];
  c.script = '// {{step:before}}';
  c.datasetID = 'dataset';
  a.datasets = [{ id: 'dataset', data: c.data, name: '两笔订单' }];
  suite.environmentID = 'before-env';
  a.environments = [{ id: 'before-env', name: 'QA', mappings: [{ from: 'https://old.invalid', to: 'https://new.invalid' }] }];
  a.timed = [{ suiteID: suite.id, at: '10:00', frequency: 'daily' }];
  a.providers = [{ id: 'secret', name: 'secret', models: [] }];
  assert.deepEqual(references(a, 'dataset', c.datasetID), { caseIDs: [c.id], suiteIDs: [suite.id], timedIDs: [suite.id] });
  const selected = selectedBundle(a, [c]);
  const raw = JSON.stringify(selected);
  assert.doesNotMatch(raw, /secret|unused|timed|10:00/);
  assert.equal(selected.cases[0].hasLogin, false);
  const source = readBundle(raw);
  const copy = appendCopies(emptyAssets(), subset(source, source.cases));
  const item = copy.cases[0];
  assert.notEqual(item.id, c.id);
  assert.equal(copy.suites[0].caseIDs[0], item.id);
  assert.equal(item.datasetID, copy.datasets[0].id);
  assert.equal(copy.suites[0].environmentID, copy.environments[0].id);
  assert.equal(item.script, '// {{step:' + copy.sharedSteps[0].id + '}}');
  assert.ok(copy.projects.some((g) => g.id === item.projectID && g.name === '订单'));
  assert.throws(() => appendCopies(emptyAssets(), { ...source, sharedSteps: [] }), /缺少关联/);
  assert.throws(() => readBundle(JSON.stringify({ ...source, cases: [c, c] })), /重复/);
  assert.throws(() => checkGroup({ id: 'a', parentID: 'b' }, [{ id: 'b', parentID: 'a' }]), /自身/);
});
test('聊天草稿仅带勾选字段，核对来源和类型后保留其他脚本', () => {
  const { a, c } = seed();
  const input = JSON.parse(chatDraft(c, a.revision, { target: false, body: true }, true));
  assert.equal(input.egoScript, c.egoScript);
  for (const key of ['url', 'script', 'name', 'data', 'hasLogin', 'failure']) assert.ok(!(key in input));
  const patched = importDraft(JSON.stringify({ ...input, egoScript: 'await page.snapshot()' }), 'json', c, a.revision, true);
  assert.equal(patched.script, c.script);
  assert.deepEqual(
    changes(c, patched).map((x) => x.field),
    ['ego lite'],
  );
  assert.throws(() => importDraft(JSON.stringify(input), 'json', c, 'next', true), /版本/);
  assert.throws(() => importDraft(JSON.stringify({ ...input, mode: 'yaml' }), 'json', c, a.revision, true), /类型/);
  const fresh = importDraft(JSON.stringify({ ...c, hasLogin: true }), 'json', c, 'v');
  assert.equal(fresh.id, '');
  assert.equal(fresh.hasLogin, false);
  assert.throws(() => importDraft('```yaml\nfoo\n```', 'script', c, 'v'), /语言/);
});
test('项目私有存储按工作区隔离，拒绝过期版本和切换项目后写入', async () => {
  let workspaceId = 'A';
  const data = new Map();
  const work = {
    host: { call: async () => ({ workspaceId, displayName: '项目' }) },
    storage: { get: async (k) => structuredClone(data.get(k)), set: async (k, v) => data.set(k, structuredClone(v)) },
  };
  const store = new LocalLibrary(),
    peer = new LocalLibrary();
  await store.connect(work);
  await peer.connect(work);
  const old = await peer.load();
  const operation = { method: 'assets.save', data: { case: { ...orderExample(), hasLogin: true } } };
  const saved = await store.write(operation, old.revision);
  assert.equal(saved.hasLogin, false);
  assert.equal((await peer.load()).cases.length, 1);
  await assert.rejects(peer.write(operation, old.revision), /冲突/);
  workspaceId = 'B';
  await assert.rejects(store.load(), /切换/);
  const b = new LocalLibrary();
  await b.connect(work);
  assert.equal((await b.load()).cases.length, 0);
  workspaceId = '订单'.repeat(60);
  const third = new LocalLibrary();
  await third.connect(work);
  assert.ok(third.key.length <= 128);
  await assert.rejects(
    third.write({ method: 'assets.save', data: { case: { ...orderExample(), script: 'a'.repeat(260000) } } }, 'new'),
    /256 KiB/,
  );
  assert.equal(data.size, 1);
});
test('兼容服务返回 null 数组，过滤非网页资产', () => {
  const assets = normalizeAssets({
    revision: token(),
    cases: [{ ...blank(), mode: 'api' }, orderExample()],
    providers: null,
    suites: null,
  });
  assert.equal(assets.cases.length, 1);
  assert.deepEqual(assets.providers, []);
  assert.deepEqual(assets.suites, []);
});
test('回放去重排序，不借用邻行图片，缺失帧回退为真实步骤', async () => {
  const ref = { runId: 'batch', rowId: 'two' };
  const step = { seq: 1, title: '打开', source: 'playwright', status: 'passed' };
  const clean = cleanFrames(
    [{ ...step, seq: 2, status: 'failed' }, step, { ...step, title: '更新' }, { ...step, seq: 3, rowId: 'one', image: true }],
    ref,
  );
  assert.deepEqual(
    clean.map((x) => x.title),
    ['更新', '打开'],
  );
  assert.equal(failureIndex({ items: clean }), 1);
  const data = fromIndex(ref, 2, [{ index: 1, title: '其他行', image: 'abc' }], [{ text: '本行真实步骤', status: 'passed' }]);
  assert.equal(data.items[0].source, 'playwright');
  assert.ok(!data.items[0].image);
  let page = 0;
  const result = await readReplay(
    {
      list: async () => {
        if (++page === 2) throw Error('损坏');
        return { items: [step], total: 2 };
      },
    },
    ref,
  );
  assert.equal(result.items.length, 1);
  assert.match(result.warning, /部分/);
  assert.equal(usage(clean), '用量未知');
  await assert.rejects(readReplay({ list: async () => ({ items: [], rowId: 'another' }) }, ref), /不符/);
  for (const link of ['file:///tmp/a', 'http://127.0.0.1/image', 'data:image/svg+xml;base64,aaaa'])
    assert.throws(() => checkedImage(link));
});
test('导入前拒绝循环分组、失效引用、跨执行器步骤和损坏的套件参数', () => {
  const { a, c } = seed();
  c.data = canonicalData(c.data);
  c.datasetID = 'orders';
  a.datasets = [{ id: 'orders', name: '订单数据', data: c.data }];
  c.script = '// {{step:title}}';
  a.sharedSteps = [{ id: 'title', name: '标题', kind: 'script', body: 'await page.title()' }];
  const bundle = selectedBundle(a, [c]);
  const read = (x) => readBundle(JSON.stringify(x));
  assert.equal(read(bundle).suites.length, 1);
  for (const invalid of [
    { projects: [{ id: 'default', name: '组', parentID: 'default' }] },
    { projects: [{ id: 'default', name: '组', parentID: 'missing' }] },
    {
      projects: [
        { id: 'default', name: '组' },
        { id: 'other', name: '组' },
      ],
    },
    { datasets: [{ id: 'orders', name: '坏数据', data: 123 }] },
    { datasets: [{ id: 'orders', name: '坏数据', data: '' }] },
    { datasets: [{ id: 'orders', name: '坏数据', data: 'order\n777' }] },
    { sharedSteps: [{ ...a.sharedSteps[0], body: '{{step:title}}' }] },
    { sharedSteps: [{ ...a.sharedSteps[0], kind: 'ego' }] },
    { sharedSteps: [] },
    { cases: [{ ...c, mode: 'other' }] },
    { cases: [{ ...c, script: '// {{step:title' }] },
    { environments: [{ id: 'qa', name: '测试', mappings: [null] }] },
    { cases: [] },
    { cases: [{ ...c, id: ' ' }] },
    ...[
      { caseIDs: null },
      { caseIDs: ['missing'] },
      { caseIDs: [c.id, c.id] },
      { workers: 0 },
      { browser: 'unknown' },
      { environmentID: 'absent' },
      { profiles: [null] },
      { profiles: [{}] },
      { checks: { mocks: [null] } },
      { checks: { visual: { masks: [111] } } },
      { checks: { evidence: 'true' } },
    ].map((p) => ({ suites: [{ ...a.suites[0], ...p }] })),
  ])
    assert.throws(
      () => read({ ...bundle, ...invalid }),
      (e) => e instanceof Error && !(e instanceof TypeError),
    );
  const again = appendCopies(appendCopies(emptyAssets(), read(bundle)), read(bundle));
  for (const key of ['sharedSteps', 'datasets', 'suites']) assert.equal(new Set(again[key].map((item) => item.name)).size, 2);
  assert.notEqual(again.cases[0].datasetID, again.cases[1].datasetID);
});

test('共享数据与公共步骤变更先校验引用，错误不写入本地库', async () => {
  const store = new LocalLibrary();
  const op = async (method, data) => store.write({ method: 'assets.' + method, data }, (await store.load()).revision);
  const dataset = await op('dataset', { dataset: { name: '订单数据', id: '', data: 'order\n01' } });
  const shared = await op('shared', { shared: { name: '查询', id: '', kind: 'ai', body: '输入 {{data.order}}' } });
  const c = await op('save', {
    case: {
      ...blank('default'),
      url: 'https://example.invalid',
      name: '查询',
      mode: 'ai',
      steps: '{{step:' + shared.id + '}}',
      expected: '成功',
      datasetID: dataset.id,
      data: dataset.data,
    },
  });
  const before = await store.load();
  await assert.rejects(op('shared', { shared: { ...shared, body: '输入 {{data.missing}}' } }), /缺少数据列/);
  await assert.rejects(op('shared', { shared: { ...shared, kind: 'ego' } }), /类型/);
  await assert.rejects(op('dataset', { dataset: { ...dataset, data: 'name\nexample' } }), /缺少数据列/);
  for (const [kind, id] of [
    ['shared', shared.id],
    ['dataset', dataset.id],
  ])
    await assert.rejects(op('delete', { kind, id }), /引用/);
  await assert.rejects(op('move', { ids: [c.id, 'missing'], id: 'default' }), /变化/);
  await assert.rejects(op('import', { ids: [], text: JSON.stringify(selectedBundle(before, [c])) }), /不一致/);
  assert.deepEqual(await store.load(), before);
  await op('dataset', { dataset: { ...dataset, data: 'order\n02' } });
  assert.equal((await store.load()).cases[0].data, '[{"order":"02"}]');
});
