import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, plan, type Ticket } from '../shared/builds.ts';
import { catalog, definition, status, log, redactLog, advance } from '../worker/platform.ts';
import { decode } from '../worker/mcp.ts';
import { fixture, mono, project, baseValues, front, records, sampleOps, sampleJob } from './fixtures.mts';

const ctx = () => new AbortController().signal;
const start = (ticket: Ticket) => ({ id: ticket.id, confirmed: true as const });

test('产品分支可来自选项列表，保留确认摘要，默认部署开关可关闭', async () => {
  const { call, state } = sampleOps();
  state.params = [
    { name: 'BRANCH', type: 'ChoiceParameterDefinition', choices: ['main', 'dev'], default: 'main' },
    { name: 'cps_web', type: 'BooleanParameterDefinition', default: true },
    { name: 'deploy_to_test_server', type: 'BooleanParameterDefinition', default: true },
  ];
  const spec = await definition(call, { kind: 'product', key: 'dt_crm' });
  const values = defaults(spec);
  assert.equal(plan(spec, values).deploy, true);
  const custom = plan(spec, { ...values, BRANCH: 'dev', deploy_to_test_server: false });
  assert.equal(custom.branch, 'dev');
  assert.equal(custom.deploy, false);
  assert.equal(custom.params.deploy_to_test_server, false);
  assert.throws(() => plan(spec, { ...values, BRANCH: 'other' }), /重新选择/);
});

test('整页提交后，侧栏中同一任务的旧确认也随即失效', async () => {
  const { state, service, calls } = fixture();
  const a = (await service('review', front, ctx())).value!;
  const b = (await service('review', front, ctx())).value!;
  assert.equal((await service('start', start(a), ctx())).value?.state, '排队中');
  state.number = 287;
  assert.match((await service('start', start(b), ctx())).error!, /失效/);
  assert.equal(calls.filter((item) => item.tool === 'trigger_dev_build').length, 1);
});

test('MCP 解析结构化和文本结果，保留 Jenkins 的 result，不回显服务端错误', () => {
  const sample = { number: 19, result: 'SUCCESS' };
  for (const value of [
    { content: [{ type: 'text', text: JSON.stringify(sample) }] },
    { structuredContent: sample },
    { structuredContent: { result: JSON.stringify(sample) } },
  ])
    assert.deepEqual(decode(value), sample);
  assert.throws(
    () => decode({ isError: true, content: [{ type: 'text', text: 'Bearer HIDDEN 403' }] }),
    (e) => e instanceof Error && !e.message.includes('HIDDEN') && e.message.includes('授权'),
  );
  assert.throws(
    () => decode({ structuredContent: { error: 'PRIVATE' } }),
    (e) => e instanceof Error && !e.message.includes('PRIVATE'),
  );
});
test('产品目录只展示可构建的产品，不接受生产作业及非白名单字段', async () => {
  const { service, calls, call, state } = fixture();
  const list = await catalog(call, 'test', 'product', '', 0);
  assert.equal(list.items[0]?.key, mono.key);
  assert.equal(list.items.length, 11);
  assert.ok(list.items.some((v) => v.key.endsWith('前端')));
  for (const key of ['prod_main', 'phoenix_release_web', 'project_demo', 'dt_../other', 'dt_'])
    assert.ok((await service('describe', { kind: 'product', key }, ctx())).error);
  assert.ok((await service('review', { ...front, tool: 'trigger_build' }, ctx())).error);
  assert.equal(calls.length, 1);
  state.params = [{ name: 'api_token', type: 'StringParameterDefinition', default: 'DO_NOT_FORWARD' }];
  const def = await definition(call, mono);
  assert.ok(def.blocked);
  assert.doesNotMatch(JSON.stringify(def), /DO_NOT_FORWARD/);
  assert.throws(() => plan(def, {}));
});
test('使用实时分支默认值、选择组件并校验分支与镜像标签', async () => {
  const { call } = sampleOps();
  const spec = await definition(call, mono);
  assert.deepEqual(defaults(spec), baseValues);
  assert.throws(() => plan(spec, baseValues), /组件/);
  const product = plan(spec, { ...front.values, BRANCH: '' });
  assert.deepEqual(product.params, { cps_frontend: true, BRANCH: '9.3.0.release', IMAGE_TAG: 'latest' });
  assert.deepEqual(product.images, ['harbor.masterlink.cloud/phoenix/cps-web-stable:latest']);
  assert.equal(product.deploy, false);
  assert.throws(() => plan(spec, { ...front.values, extra: true }), /参数已变化/);
  assert.throws(() => plan(spec, { ...front.values, cps_h5: 'true' }), /类型/);
  for (const BRANCH of ['a/../b', 'a.lock', 'a\n', 'feat//b', 'a..b', '.a', ' a', 'a/', 'a;echo'])
    assert.throws(() => plan(spec, { ...front.values, BRANCH }));
  for (const IMAGE_TAG of ['latest:dev', 'a/b', '-test', 'a'.repeat(129)])
    assert.throws(() => plan(spec, { ...front.values, IMAGE_TAG }));
  assert.equal(plan(spec, { ...front.values, BRANCH: 'refs/tags/v1.0' }).branch, 'refs/tags/v1.0');
});
test('DMP 默认全量包，允许单独 DLL。实际部署参数优先于流水线用途', async () => {
  const { call } = sampleOps();
  const spec = await definition(call, { kind: 'product', key: 'phoenix_test_dmp16' });
  const data = defaults(spec);
  assert.equal(plan(spec, data).deploy, false);
  const item = plan(spec, { ...data, build_dmp: false, build_dll: true, deploy_to: '测试环境' });
  assert.equal(item.deploy, true);
  assert.deepEqual(item.params, { BRANCH: 'master', build_dmp: false, build_dll: true, deploy_to: '测试环境' });
  assert.throws(() => plan(spec, { ...data, deploy_to: '未知' }), /重新选择/);
  const crm = await definition(call, { kind: 'product', key: 'dt_unimetra_crm' });
  assert.match(plan(crm, defaults(crm)).impact, /自动部署/);
});
test('客户项目仅允许配置仓库的组件，部署默认关闭，区分不同代的后端', async () => {
  const { call, state, service, calls } = fixture();
  const spec = await definition(call, project);
  assert.doesNotMatch(JSON.stringify(spec), /do-not-pass|demo-api/);
  const v = defaults(spec);
  assert.throws(() => plan(spec, v), /组件/);
  assert.deepEqual(plan(spec, { ...v, cps_api: true }).params, { deploy: false, cps_api: true });
  assert.equal(v.cps_blade, undefined);
  state.overrides = { version: '1.6' };
  assert.equal(defaults(await definition(call, project)).cps_blade, false);
  state.overrides = {};
  const review = await service(
    'review',
    { target: project, values: { ...v, cps_web: true, deploy: true, branch: 'feature/x' } },
    ctx(),
  );
  assert.equal(review.value?.job, sampleJob);
  assert.equal(review.value?.deploy, true);
  const run = await service('start', start(review.value!), ctx());
  assert.equal(run.value?.state, '排队中');
  assert.deepEqual(calls.find((c) => c.tool === 'trigger_build')?.args, {
    short_name: 'wmzn',
    params: { cps_web: true, deploy: true, branch: 'feature/x' },
  });
  await service('follow', { id: run.value!.id }, ctx());
  assert.match(JSON.stringify((await service('workloads', { id: run.value!.id }, ctx())).value), /cps-web/);
});
test('必须用一次性确认，重复提交只触发一次，跟踪使用长轮询，历史不存日志', async () => {
  const { state, service, calls, storage } = fixture();
  const ticket = (await service('review', front, ctx())).value!;
  assert.ok(ticket);
  assert.equal(state.triggered, false);
  assert.ok((await service('start', { id: ticket.id }, ctx())).error);
  assert.ok((await service('start', { ...start(ticket), params: { deploy: true } }, ctx())).error);
  const result = await Promise.all([1, 2].map(() => service('start', start(ticket), ctx())));
  const run = result.find((v) => v.value)?.value!;
  assert.equal(run.state, '排队中');
  assert.equal(run.remaining, 130);
  assert.equal(run.queueId, '21');
  assert.equal(calls.filter((c) => c.tool === 'trigger_dev_build').length, 1);
  assert.deepEqual(calls.find((c) => c.tool === 'trigger_dev_build')?.args, {
    job_name: mono.key,
    params: ticket.params,
  });
  assert.ok((await service('start', start(ticket), ctx())).error);
  state.building = true;
  assert.equal((await service('follow', { id: ticket.id }, ctx())).value?.state, '构建中');
  state.building = false;
  state.success = false;
  const failed = (await service('follow', { id: ticket.id }, ctx())).value!;
  assert.equal(failed.state, '失败');
  assert.equal(failed.number, 288);
  assert.deepEqual(calls.at(-1)?.args, { job_name: mono.key, wait_seconds: 50 });
  const item = await service('log', { target: mono, job: mono.key, number: 288 }, ctx());
  assert.match(item.value!, /TS2339/);
  assert.doesNotMatch(item.value!, /BEHIND_THE_SCENES/);
  assert.doesNotMatch(JSON.stringify(await storage.get('build-center.library.v1')), /TS2339|BEHIND_THE_SCENES/);
  assert.equal((await service('library', {}, ctx())).value?.runs.length, 1);
  assert.ok((await service('workloads', { id: ticket.id }, ctx())).error);
});
test('已排队、尚未创建、确认后配置、连接或编号发生变化均不触发', async () => {
  for (const change of ['inQueue', 'building', 'missing', 'parameter', 'connection', 'baseline', 'storage'] as const) {
    const { state, service, storage } = fixture();
    const ticket = (await service('review', front, ctx())).value!;
    if (change === 'inQueue' || change === 'building') state[change] = true;
    if (change === 'missing') state.configured = false;
    if (change === 'parameter') state.params = [];
    if (change === 'connection') state.identity = 'other';
    if (change === 'baseline') state.number++;
    if (change === 'storage')
      storage.set = async () => {
        throw Error('test');
      };
    assert.ok((await service('start', start(ticket), ctx())).error, change);
    assert.equal(state.triggered, false, change);
  }
});
test('回执异常保留待核对记录，不自动重试', async () => {
  for (const receipt of [
    { triggered: false },
    { queue_url: 'invalid' },
    { job_url: 'https://mismatch.example.org/job/dt_cps_mono/' },
    { params_sent: { cps_backend: true } },
    { job_name: 'other' },
  ]) {
    const { state, service, calls } = fixture();
    state.receipt = receipt;
    const ticket = (await service('review', front, ctx())).value!;
    const run = await service('start', start(ticket), ctx());
    assert.equal(run.value?.state, '待核对');
    assert.equal((await service('library', {}, ctx())).value?.runs[0]?.state, '待核对');
    await service('follow', { id: ticket.id }, ctx());
    assert.equal(calls.filter((c) => c.tool === 'trigger_dev_build').length, 1);
  }
});
test('排队阶段不能复用旧成功记录，最新编号跳跃或日志错位时停止归因', async () => {
  const { call, state } = sampleOps();
  const waiting = { ...records().runs[0]!, state: '排队中' as const, number: null, baseline: 287 };
  assert.equal(advance(waiting, await status(call, mono)).state, '排队中');
  state.number = 289;
  assert.equal(advance(waiting, await status(call, mono)).state, '已被取代');
  state.number = 288;
  state.inQueue = true;
  assert.equal(advance(waiting, await status(call, mono)).state, '待核对');
  await assert.rejects(log(call, { target: mono, job: mono.key, number: 288 }), /编号已变化/);
  assert.doesNotMatch(
    redactLog('hello\nhttps://u:p@example.org/x?secret=1\npassword=abc\nBearer sensitive'),
    /abc|sensitive|u:p/,
  );
});
test('多入口保存常用配置不丢数据。保存、重命名、移除没有构建副作用', async () => {
  const { service, state } = fixture();
  const items = await Promise.all(['一', '二', '三'].map((name) => service('save', { name, ...front }, ctx())));
  assert.equal((await service('library', {}, ctx())).value?.presets.length, 3);
  const id = items[0]!.value!.id;
  assert.ok((await service('save', { name: '二', ...front }, ctx())).error);
  assert.equal((await service('save', { name: '新名字', ...front, id }, ctx())).value?.id, id);
  await service('remove', { id }, ctx());
  assert.equal((await service('library', {}, ctx())).value?.presets.length, 2);
  assert.equal(state.triggered, false);
});
