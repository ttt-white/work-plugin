import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import test from 'node:test';
import { defaults, type Draft, type Library } from '../shared/builds.ts';
import type { JSONValue, WorkerAPI } from '../src/sdk.ts';
import { createService } from '../worker/index.ts';
import { definition } from '../worker/platform.ts';
import { baseValues, front, mono, project, records, sampleOps } from './fixtures.mts';

function runner(initial?: Library) {
  const ops = sampleOps();
  let saved: JSONValue = initial ?? null;
  const storage: WorkerAPI['storage'] = {
    get: async (key) => key === 'build-center.library.v1' ? structuredClone(saved) : null,
    compareAndSet: async (_, expected, next) => {
      if (!isDeepStrictEqual(saved, expected)) return false;
      saved = structuredClone(next);
      return true;
    },
    set: async () => {
      throw Error('Non-atomic write');
    },
    delete: async () => {},
    keys: async () => [],
    onDidChange: () => ({ dispose() {} }),
  };
  const service = () =>
    createService(
      {
        storage,
        host: {
          has: (m) => m === 'storage.get',
          call: async () => {
            throw Error('unexpected host call');
          },
        },
      },
      async () => ({
        identity: ops.state.identity,
        source: 'Codex',
        allowed: () => true,
        call: ops.call,
        close: async () => {},
      }),
    );
  const invoke = async (input: unknown, signal = new AbortController().signal) =>
    service().automation(input, { signal });
  const preview = async (draft: Draft = front, mode = 'build') => {
    const result = await invoke({ kind: 'preview', input: { draft, mode } });
    assert.ok('plan' in result && result.plan, JSON.stringify(result));
    return result.plan;
  };
  const run = (plan: unknown, runId = 'run1') => invoke({ kind: 'run', runId, plan });
  const history = () => saved as Library;
  return { ...ops, run, service, storage, invoke, preview, history };
}

test('自动化使用固定预览，成功才算完成，同一运行不能重放，记录只保存摘要', async () => {
  const { state, run, calls, preview, history, service } = runner();
  const plan = await preview();
  assert.equal(state.triggered, false);
  assert.equal(plan.deploy, false);
  assert.equal(
    (await service()('automation' as never, {} as never, new AbortController().signal)).error,
    '不支持的请求。',
  );
  const result = await run(JSON.parse(JSON.stringify(plan)));
  assert.ok('ok' in result && result.ok, JSON.stringify(result));
  assert.match(result.message, /#288.*队列 21.*成功/);
  assert.equal(history().runs[0]?.automationRun, 'run1');
  assert.equal(history().runs[0]?.state, '成功');
  assert.ok('error' in (await run(plan)));
  assert.equal(calls.filter((c) => c.tool === 'trigger_dev_build').length, 1);
  assert.doesNotMatch(JSON.stringify(history()), /fingerprint|identity|test-only|TS2339/);
});

test('常用配置只在审阅时解析，改名、改参数、删除均不扩大授权', async () => {
  const { invoke, run, service, calls, history } = runner(records());
  const id = records().presets[0]!.id;
  assert.deepEqual(await invoke({ kind: 'presets' }), { presets: [{ id, name: '前端日常构建' }] });
  const result = await invoke({ kind: 'preview', input: { mode: 'build', presetId: id } });
  assert.ok('plan' in result && result.plan);
  const signal = new AbortController().signal;
  await service()('save', { id, name: '改为后端', target: mono, values: { ...baseValues, cps_backend: true } }, signal);
  await service()('remove', { id }, signal);
  assert.equal(history().presets.length, 0);
  assert.ok('error' in (await invoke({ kind: 'preview', input: { mode: 'build', presetId: id } })));
  assert.ok('ok' in (await run(result.plan)));
  assert.deepEqual(calls.find((c) => c.tool === 'trigger_dev_build')?.args.params, {
    BRANCH: baseValues.BRANCH,
    IMAGE_TAG: 'latest',
    cps_frontend: true,
  });
});

test('项目保留显式部署选项，仓库、授权范围、作业和连接变化时拒绝执行', async () => {
  for (const change of [
    'none',
    'deploy',
    'component',
    'repo',
    'connection',
    'queue',
    'config',
    'claim',
    'hash',
    'readOnly',
    'cancel',
  ]) {
    const { call, state, run, calls, preview, invoke } = runner();
    const values = {
      ...defaults(await definition(call, project)),
      cps_web: true,
      branch: 'feature/review',
      deploy: true,
    };
    const plan = await preview({ target: project, values });
    assert.doesNotMatch(JSON.stringify(plan), /demo-web|demo-api|do-not-pass/);
    if (change === 'deploy') plan.draft.values.deploy = false;
    if (change === 'component') plan.draft.values.cps_api = true;
    if (change === 'repo') state.overrides = { git_web: 'other' };
    if (change === 'connection') state.identity = 'new';
    if (change === 'queue') state.inQueue = true;
    if (change === 'config') state.overrides = { version: '1.3' };
    if (change === 'claim') plan.deploy = false;
    if (change === 'hash') plan.fingerprint = '0'.repeat(64);
    if (change === 'readOnly') plan.mode = 'inspect';
    const result =
      change === 'cancel' ? await invoke({ kind: 'run', plan, runId: 'stop' }, AbortSignal.abort()) : await run(plan);
    assert.equal(state.triggered, change === 'none', change);
    if (change === 'none') {
      assert.ok('ok' in result && result.ok);
      assert.deepEqual(calls.find((c) => c.tool === 'trigger_build')?.args, {
        short_name: project.key,
        params: { cps_web: true, deploy: true, branch: 'feature/review' },
      });
    } else assert.ok('error' in result, change);
  }
});

test('只读巡检不需要勾选组件，不触发构建，失败仅记录匹配编号的分类结论', async () => {
  const { preview, run, state, calls, history } = runner();
  const plan = await preview({ target: mono, values: baseValues }, 'inspect');
  assert.deepEqual(plan.draft.values, {});
  state.success = false;
  const failure = await run(plan);
  assert.ok('ok' in failure && !failure.ok);
  assert.match(failure.message, /失败.*编译错误/);
  assert.doesNotMatch(JSON.stringify(failure), /BEHIND|TS2339|authorization/i);
  state.logNumber++;
  assert.match(JSON.stringify(await run(plan)), /编号已变化/);
  state.success = true;
  assert.match(JSON.stringify(await run(plan)), /成功/);
  assert.ok(calls.every((c) => ['list_dev_jobs', 'get_build_status', 'get_build_log'].includes(c.tool)));
  assert.equal(history(), null);
});

test('独立 Worker 同时触发时原子占用提交位置，保存常用不覆盖新记录', async () => {
  const { run, preview, state, calls, service, history } = runner();
  const plan = await preview();
  const [a, b, saved] = await Promise.all([
    run(plan, 'a'),
    run(plan, 'b'),
    service()('save', { name: '例子', ...front }, new AbortController().signal),
  ]);
  assert.equal([a, b].filter((v) => 'ok' in v && v.ok).length, 1);
  assert.equal(saved.value?.name, '例子');
  assert.equal(history().presets.length, 1);
  assert.equal(history().runs.length, 1);
  assert.equal(state.number, 288);
  assert.equal(calls.filter((x) => x.tool === 'trigger_dev_build').length, 1);
});

test('失败和不明回执都不会成功，不明回执且编号未变时阻止下次自动提交', async () => {
  for (const missing of [false, true]) {
    const { preview, run, state, calls, history } = runner();
    const plan = await preview();
    state.success = false;
    if (missing) state.receipt = { queue_url: 'invalid' };
    const result = await run(plan);
    assert.ok('ok' in result && !result.ok);
    assert.equal(history().runs[0]?.state, missing ? '待核对' : '失败');
    if (missing) {
      state.number = 287;
      assert.ok('error' in (await run(plan, 'next')));
    }
    assert.equal(calls.filter((x) => x.tool === 'trigger_dev_build').length, 1);
  }
});

test('上次回执不明时须等待并人工确认，自动化不能代为解锁', async () => {
  const { preview, run, state, history, calls, service } = runner();
  const plan = await preview();
  state.receipt = { queue_url: 'invalid' };
  await run(plan);
  state.number = 287;
  const panel = service(),
    signal = new AbortController().signal;
  const review = () => panel('review', front, signal);
  assert.match((await review()).error ?? '', /稍后/);
  const prior = history().runs[0]!;
  prior.started -= 81000;
  assert.ok('error' in (await run(plan, 'second')));
  const first = (await review()).value!;
  assert.deepEqual(first.previous, [prior.id]);
  assert.match((await panel('start', { id: first.id, confirmed: true }, signal)).error ?? '', /核对上次/);
  assert.equal(calls.filter((c) => c.tool === 'trigger_dev_build').length, 1);
  const checked = (await review()).value!;
  await panel('start', { id: checked.id, confirmed: true, previousChecked: true }, signal);
  assert.equal(history().runs[1]?.state, '已核对');
  assert.equal(calls.filter((c) => c.tool === 'trigger_dev_build').length, 2);
});
