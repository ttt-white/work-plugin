import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { fixture, methods, sampleCode, testingApi } from './fixture.mjs';
import { workLabel } from '../ui/core/client.ts';
import { TrialSession } from '../ui/core/session.ts';
import { editForm, editScript, example } from '../ui/core/trial.ts';
import { keyFor } from '../ui/core/project.ts';

async function until(ok, limit = 2000) {
  const t = Date.now();
  while (!ok()) {
    if (Date.now() - t > limit) throw Error('未在期限内到达预期状态');
    await wait(10);
  }
}
async function create(t, f = fixture(), surface = 'page') {
  const s = new TrialSession(testingApi(f, surface));
  const dispose = s.mount();
  t.after(dispose);
  await until(() => !s.snapshot().loading);
  return { s, f, dispose, state: s.snapshot };
}
function fill(s) {
  s.edit(editForm(s.snapshot().project.draft, example));
}
const count = (f, method) => f.calls.filter((c) => c.method === method).length;
test('回放按运行时的模型记录显示推理强度，未匹配的自定义模型名保持原样', () => {
  const { workModels } = fixture();
  const { id, label } = workModels[0];
  assert.equal(workLabel(id, workModels), label);
  assert.equal(workLabel(id + '#effort=high', workModels), label + ' · 推理强度 高');
  for (const name of ['work/custom/demo#effort=high', 'test#effort=low', id + '#effort=low#effort=high'])
    assert.equal(workLabel(name, workModels), name);
});
test('即使宿主标记支持审阅，试跑和复跑也只在用户明确确认后提交', async (t) => {
  const { s, f, state } = await create(t);
  s.api.work.host.reviewsTestRuns = true;
  fill(s);
  await Promise.all([s.preview(false), s.preview(false)]);
  assert.ok(state().review);
  assert.equal(count(f, 'trial.runs.start'), 0);
  s.closeReview();
  await s.start();
  assert.equal(f.modelCalls, 0);
  assert.equal(count(f, 'trial.runs.start'), 0);
  await s.preview(false);
  await s.start();
  await s.preview(true);
  assert.equal(count(f, 'trial.runs.start'), 1);
  s.closeReview();
  await s.start();
  assert.equal(count(f, 'trial.runs.start'), 1);
  await s.preview(true);
  await s.start();
  assert.equal(count(f, 'trial.runs.start'), 2);
  assert.ok(state().project.draft.script.verifiedBy);
});
test('审批取消不触发试跑，不丢当前草稿，重复确认绑定同一个 requestId', async (t) => {
  const { s, f, state } = await create(t);
  fill(s);
  await s.preview(false);
  s.closeReview();
  await s.start();
  assert.equal(f.starts, 0);
  f.cancelStart = true;
  await s.preview(false);
  await s.start();
  assert.equal(f.modelCalls, 0);
  assert.equal(state().project.ticket, undefined);
  f.cancelStart = false;
  await s.preview(false);
  await Promise.all([s.start(), s.start(), s.start()]);
  assert.equal(f.starts, 1);
  assert.equal(state().project.draft.script.text, sampleCode);
  assert.equal(state().project.history.length, 1);
  await s.preview(true);
  await s.start();
  assert.equal(f.starts, 2);
  assert.equal(f.modelCalls, 3);
  const { draft, history } = state().project;
  assert.ok(draft.script.verifiedBy);
  assert.equal(history.length, 2);
  assert.equal(draft.script.source.runId, history[1].runId);
  s.edit({ ...draft, script: editScript(draft.script, draft.script.text + '\n// changed') });
  assert.equal(state().project.draft.script.version, 2);
  assert.equal(state().project.draft.script.verifiedBy, undefined);
  await s.flush();
  assert.equal(state().conflict, false);
});
test('回复超时按原请求找回，隐藏不轮询，侧栏读取同一项目并停止指定批次', async (t) => {
  const { s, f, state } = await create(t, fixture({ slow: true, timeout: true }));
  fill(s);
  await s.preview(false);
  await s.start();
  await s.flush();
  assert.ok(state().project.ticket.runId);
  assert.equal(f.starts, 1);
  const start = f.calls.find((c) => c.method === 'trial.runs.start');
  const lookup = f.calls.find((c) => c.method === 'trial.runs.get');
  assert.equal(lookup.args.requestId, start.args.requestId);
  assert.equal(count(f, 'trial.runs.start'), 1);
  f.notify('visibility.changed', { visible: false });
  const before = f.calls.length;
  await wait(1100);
  assert.equal(before, f.calls.length);
  const panel = await create(t, f, 'panel');
  await until(() => panel.state().project.latest?.status === 'running');
  const runId = panel.state().project.ticket.runId;
  await panel.s.stop();
  assert.equal(f.calls.find((c) => c.method === 'trial.runs.stop').args.runId, runId);
  f.notify('visibility.changed', { visible: true });
  await until(() => state().project.latest?.status === 'canceled');
  assert.equal(count(f, 'trial.drafts.generated'), 0);
  assert.equal(f.starts, 1);
});
test('刷新期间保留批次与输入快照，切换项目隔离草稿，不使用全局后备键', async (t) => {
  const { s, f, state, dispose } = await create(t, fixture({ slow: true }));
  fill(s);
  await s.preview(false);
  await s.start();
  await s.flush();
  const runId = state().project.ticket.runId;
  const old = f.workspace;
  dispose();
  f.workspace = 'another-project';
  const next = await create(t, f);
  assert.equal(next.state().project.draft.form.address, '');
  assert.equal(next.state().project.latest, undefined);
  f.workspace = old;
  await next.s.refresh();
  await until(() => next.state().project.latest?.runId === runId);
  assert.equal(next.state().project.draft.form.address, example.address);
  assert.equal(f.starts, 1);
  assert.equal(f.storage.size, 1);
  assert.ok(f.storage.has(keyFor(old)));
});
test('读取草稿失败可重试，无额外网站提交；手写版本与已有历史不被覆盖', async (t) => {
  const { s, f, state } = await create(t, fixture({ noDraft: true }));
  fill(s);
  await s.preview(false);
  await s.start();
  assert.match(state().generationError, /缺少/);
  await s.generate();
  assert.equal(f.starts, 1);
  assert.equal(count(f, 'trial.drafts.generated'), 2);
  const d = state().project.draft;
  s.edit({ ...d, script: editScript(d.script, '// manual') });
  f.noDraft = false;
  await s.generate();
  assert.equal(state().project.draft.script.text, '// manual');
  assert.equal(count(f, 'trial.drafts.generated'), 2);
});
test('聊天关闭、网页插件缺席，另存同名用例新增副本，取消文件选择保留编辑', async (t) => {
  const f = fixture();
  f.available.delete('work.openTask');
  const { s, state } = await create(t, f);
  fill(s);
  await s.preview(false);
  await s.start();
  await s.saveCase('同名');
  await s.saveCase('同名');
  assert.equal(state().cases.length, 2);
  assert.notEqual(state().cases[0].asset.id, state().cases[1].asset.id);
  f.cancelExport = true;
  await s.export('output');
  assert.match(f.exported.text, /page\.goto/);
  assert.match(state().notice, /取消/);
  s.replace();
  s.openCase(state().cases[1]);
  assert.equal(state().project.draft.script.text, sampleCode);
  assert.equal(f.starts, 1);
});
test('旧宿主只读写本项目的插件草稿和另存副本，恢复能力后废弃旧预览', async (t) => {
  const f = fixture({ available: new Set(methods.filter((v) => v !== 'plugin.request')) });
  const { s, state } = await create(t, f);
  fill(s);
  s.edit({ ...state().project.draft, format: 'yaml' });
  await s.saveCase('本地用例');
  await s.flush();
  assert.equal(state().cases[0].local, true);
  assert.equal(f.calls.filter((c) => c.method.startsWith('trial.')).length, 0);
  f.available = new Set(methods);
  f.notify('host.methodsChanged', methods);
  await until(() => state().library.revision);
  await s.preview(false);
  assert.ok(state().review);
  f.notify(
    'host.methodsChanged',
    methods.filter((v) => v !== 'trial.runs.start'),
  );
  assert.equal(state().review, undefined);
  await s.start();
  assert.equal(f.starts, 0);
  assert.equal(state().project.draft.form.address, example.address);
});
test('组件准备、取消、模型选择均不自动启动试跑', async (t) => {
  const { s, f, state } = await create(t, fixture({ holdJob: true }));
  fill(s);
  await s.ensure('chromium');
  assert.ok(state().project.jobId);
  await s.cancelInstall();
  assert.equal(state().job.status, 'canceled');
  assert.equal(state().project.jobId, undefined);
  await s.configure('mock:Local Vision');
  assert.equal(f.starts, 0);
  assert.equal(f.modelCalls, 0);
});

test('缺少组件属于明确启动失败，保留原稿并立即解除锁定，不轮询不存在的批次', async (t) => {
  const { s, f, state } = await create(t);
  fill(s);
  f.intercept = async (method) => {
    if (method === 'trial.runs.start') throw Error('[RUNTIME_MISSING] 请前往运行环境修复 Chromium');
  };
  await s.preview(false);
  await s.start();
  await s.flush();
  assert.match(state().error, /Chromium/);
  assert.equal(state().project.ticket, undefined);
  assert.equal(count(f, 'trial.runs.get'), 0);
  assert.equal(f.modelCalls, 0);
  assert.deepEqual(state().project.draft.form, example);
  f.intercept = undefined;
  await s.preview(false);
  assert.ok(state().review);
  assert.equal(f.starts, 0);
});

test('整页已关闭时侧栏单独保存终态，重新打开整页必须核对原批次', async (t) => {
  const { s, f, dispose, state } = await create(t, fixture({ slow: true }));
  fill(s);
  await s.preview(false);
  await s.start();
  await s.flush();
  const runId = state().project.ticket.runId;
  dispose();
  const side = await create(t, f, 'panel');
  await until(() => side.state().project.latest?.status === 'running');
  await side.s.stop();
  assert.equal(side.state().project.latest.status, 'canceled');
  side.dispose();
  const before = count(f, 'trial.runs.get');
  const again = await create(t, f, 'panel');
  await until(() => again.state().project.latest?.status === 'canceled');
  assert.equal(count(f, 'trial.runs.get'), before);
  assert.equal(again.state().project.ticket, undefined);
  assert.equal(count(f, 'trial.drafts.generated'), 0);
  const resumed = await create(t, f);
  await until(() => resumed.state().project.latest?.status === 'canceled');
  assert.equal(count(f, 'trial.runs.get'), before + 1);
  assert.equal(resumed.state().project.latest.runId, runId);
  assert.equal(resumed.state().project.history.length, 1);
  assert.equal(f.starts, 1);
});

test('同项目的两个编辑器保留未提交更改，明确选取项目版本或本页版本', async (t) => {
  const first = await create(t);
  const second = await create(t, first.f);
  fill(first.s);
  second.s.edit(editForm(second.state().project.draft, { prompt: '保留另一页输入' }));
  await first.s.flush();
  await until(() => second.state().conflict);
  assert.equal(second.state().project.draft.form.prompt, '保留另一页输入');
  await assert.rejects(second.s.flush(), /冲突/);
  await second.s.flush(true);
  await until(() => first.state().project.draft.form.prompt === '保留另一页输入');
  fill(second.s);
  first.s.edit(editForm(first.state().project.draft, { prompt: '未保存' }));
  await second.s.flush();
  await until(() => first.state().conflict);
  await first.s.refresh(true);
  assert.deepEqual(first.state().project.draft.form, example);
  assert.equal(first.f.starts, 0);
});

test('切换项目时未落盘的文字仅在原项目恢复，撤权立即废弃预览、模型和用例', async (t) => {
  const { s, f, state } = await create(t);
  await until(() => state().library.selected);
  fill(s);
  const original = f.workspace;
  f.workspace = 'another';
  f.notify('workspace.changed', {});
  await until(() => state().workspace === 'another' && !state().loading);
  assert.equal(state().project.draft.form.prompt, '');
  assert.equal(state().project.history.length, 0);
  s.edit(editForm(state().project.draft, { prompt: '另一个项目' }));
  await s.flush();
  f.workspace = original;
  f.notify('workspace.changed', {});
  await until(() => state().workspace === original && !state().loading);
  assert.deepEqual(state().project.draft.form, example);
  await s.flush();
  await s.preview(false);
  assert.ok(state().review);
  f.available = new Set(methods.filter((m) => m !== 'plugin.request'));
  f.notify('host.methodsChanged', [...f.available]);
  await until(() => !state().library.selected);
  assert.equal(state().review, undefined);
  assert.equal(state().runtime, undefined);
  assert.deepEqual(state().project.draft.form, example);
  assert.equal(f.starts, 0);
});

test('停止正在确认时迟到的成功回执不会生成草稿，也不会覆盖已取消的终态', async (t) => {
  const { s, f, state } = await create(t, fixture({ slow: true }));
  fill(s);
  await s.preview(false);
  await s.start();
  await s.flush();
  const pending = Promise.withResolvers(),
    stopped = Promise.withResolvers();
  const run = f.runs.get(state().project.ticket.runId);
  let awaited = false;
  f.intercept = async (method) => {
    if (method === 'trial.runs.get' && !awaited) {
      awaited = true;
      return pending.promise;
    }
    if (method === 'trial.runs.stop') await stopped.promise;
  };
  const reading = s.sync();
  const stop = s.stop();
  pending.resolve({ ...run, status: 'passed', rows: [{ ...run.rows[0], status: 'passed' }] });
  await reading;
  stopped.resolve();
  await stop;
  await until(() => state().project.latest.status === 'canceled');
  assert.equal(count(f, 'trial.drafts.generated'), 0);
  assert.equal(state().project.history.length, 1);
  assert.equal(state().project.draft.script.source, undefined);
});

test('Work 1.7 菜单缓存淘汰只恢复同项目未落盘的草稿，初始隐藏不请求宿主', async (t) => {
  const f = fixture();
  let value = null;
  const pageState = {
    get: () => structuredClone(value),
    set: (v) => {
      value = structuredClone(v);
    },
  };
  function cached(visible) {
    const work = testingApi(f);
    Object.assign(work, { pageState, visible });
    const s = new TrialSession(work);
    const dispose = s.mount();
    t.after(dispose);
    return { s, dispose };
  }
  const a = cached(false);
  assert.equal(f.calls.length, 0);
  f.notify('visibility.changed', { visible: true });
  await until(() => !a.s.snapshot().loading);
  fill(a.s);
  assert.equal(value.draft.form.prompt, example.prompt);
  assert.equal(Object.hasOwn(value, 'ticket'), false);
  a.dispose();
  const b = cached(true);
  await until(() => !b.s.snapshot().loading);
  assert.deepEqual(b.s.snapshot().project.draft.form, example);
  await b.s.flush();
  assert.equal(value, null);
  b.s.edit(editForm(b.s.snapshot().project.draft, { address: 'https://name:secret@localhost' }));
  assert.equal(value, null);
  b.dispose();
  f.workspace = 'foreign';
  value = { workspace: 'test-project', stamp: 'stale', draft: b.s.snapshot().project.draft };
  const other = cached(true);
  await until(() => !other.s.snapshot().loading);
  assert.equal(other.s.snapshot().project.draft.form.prompt, '');
  assert.equal(f.starts, 0);
});

test('两个编辑器同时另存同名私有用例，各自产生独立副本，切换项目不读取其他项目的正文', async (t) => {
  const f = fixture({ available: new Set(methods.filter((v) => v !== 'plugin.request')) });
  const a = await create(t, f);
  const b = await create(t, f);
  for (const [page, prompt] of [
    [a, '填写第一条'],
    [b, '填写第二条'],
  ]) {
    fill(page.s);
    page.s.edit({ ...editForm(page.state().project.draft, { prompt }), format: 'yaml' });
  }
  await Promise.all([a.s.saveCase('同名'), b.s.saveCase('同名')]);
  await until(() => a.state().cases.length === 2 && b.state().cases.length === 2);
  const keys = Array.from(f.storage.keys()).filter((key) => key.includes('.c.'));
  assert.equal(keys.length, 2);
  a.dispose();
  b.dispose();
  const reopened = await create(t, f);
  await until(() => reopened.state().cases.length === 2);
  assert.deepEqual(
    new Set(reopened.state().cases.map(({ asset }) => asset.steps)),
    new Set(['填写第一条', '填写第二条']),
  );
  assert.equal(new Set(reopened.state().cases.map(({ asset }) => asset.id)).size, 2);
  reopened.dispose();
  f.workspace = 'another-project';
  const before = f.calls.length;
  const other = await create(t, f);
  await other.s.refresh();
  assert.equal(other.state().cases.length, 0);
  assert.equal(
    f.calls.slice(before).some((entry) => keys.includes(entry.args.key)),
    false,
  );
  assert.equal(f.starts, 0);
});

test('YAML 副本和大脚本副本可同时重开，单份脚本正文只存一次', async (t) => {
  const f = fixture({ available: new Set(methods.filter((v) => v !== 'plugin.request')) });
  const { s, state, dispose } = await create(t, f);
  fill(s);
  s.edit({ ...state().project.draft, format: 'yaml' });
  await s.saveCase('待办用例');
  const previous = state().cases[0];
  const body = '// ' + '长'.repeat(50000) + '\n' + sampleCode;
  s.edit({ ...state().project.draft, format: 'script', script: { text: body, version: 1 } });
  await s.saveCase('大脚本');
  await s.flush();
  assert.equal(state().error, '');
  dispose();
  const reopened = await create(t, f);
  await until(() => reopened.state().cases.length === 2);
  const latest = reopened.state().cases.find(({ asset }) => asset.mode === 'script');
  const old = reopened.state().cases.find(({ asset }) => asset.mode === 'yaml');
  assert.equal(old.asset.id, previous.asset.id);
  assert.equal(latest.asset.script, body);
  reopened.s.openCase(latest);
  assert.equal(reopened.state().project.draft.script.text, body);
  assert.equal(f.starts, 0);
});

test('网页试跑按项目授权，允许和撤销会重新检测，不会启动测试或丢失本地草稿', async (t) => {
  let granted = false;
  const f = fixture({ available: new Set([...methods, 'trial.access']) });
  f.intercept = (method) => method === 'trial.access' ? { supported: true, granted } : undefined;
  const { s, state } = await create(t, f);
  fill(s);
  await s.flush();
  assert.match(state().accessIssue, /允许读取项目/);
  assert.equal(s.api.supportsRuns(), false);
  assert.equal(count(f, 'trial.runtime.status') + count(f, 'trial.assets.list'), 0);
  granted = true;
  f.notify('host.methodsChanged', {});
  await until(() => !!state().library.revision);
  assert.equal(s.api.supportsRuns(), true);
  await s.preview(false);
  assert.ok(state().review);
  granted = false;
  f.notify('host.methodsChanged', {});
  await until(() => state().accessIssue.includes('允许读取项目'));
  assert.equal(state().runtime, undefined);
  assert.equal(state().library.revision, '');
  assert.equal(state().review, undefined);
  assert.equal(state().project.draft.form.prompt, example.prompt);
  assert.equal(f.starts, 0);
});

test('内置组件未就绪时不请求测试库，刷新状态后加载模型配置版本', async (t) => {
  const f = fixture({ runtime: { tools: false, browsers: {} } });
  const { s, state } = await create(t, f);
  await until(() => state().runtime?.tools === false);
  assert.equal(count(f, 'trial.assets.list'), 0);
  f.runtime.tools = true;
  await s.checkEnvironment();
  assert.ok(state().library.revision);
  assert.equal(state().error, '');
  assert.equal(f.starts, 0);
});

test('获取模型只读取公开名称，切换来源会清除预览，恢复同一 Work 选择不重复添加', async (t) => {
  const { s, f, state } = await create(t);
  fill(s);
  await s.preview(false);
  assert.ok(state().review);
  f.workModels[0].unrelated = 'discard';
  await s.fetchWorkModels();
  assert.deepEqual(state().workModels, [{ id: 'work/codex/gpt-5', label: 'Codex · GPT-5', agent: 'codex', model: 'gpt-5', efforts: ['low', 'high'] }]);
  await s.configure(f.workModels[0].id);
  assert.equal(state().review, undefined);
  await s.preview(false);
  assert.equal(state().review.preview.plan.model, 'work/codex/gpt-5');
  await s.configure('mock:Local Vision');
  await s.fetchWorkModels();
  await s.configure(f.workModels[0].id);
  assert.equal(f.providers.length, 2);
  await s.refresh();
  assert.equal(state().library.selected, 'provider-1:work/codex/gpt-5');
  assert.equal(f.modelCalls + f.starts, 0);
});
test('空目录、取消、已下架模型、拒绝与迟到结果都不覆盖原选择', async (t) => {
  const { s, f, state } = await create(t);
  const current = f.selected;
  const model = f.workModels[0];
  await s.fetchWorkModels();
  f.intercept = async (method) => method === 'trial.models.select' ? { cancelled: true } : undefined;
  await s.configure(model.id);
  assert.match(state().notice, /取消/);
  f.intercept = undefined;
  f.workModels = [];
  await s.configure(model.id);
  assert.match(state().error, /不可用/);
  await s.fetchWorkModels();
  assert.deepEqual(state().workModels, []);
  f.intercept = async (method) => { if (method === 'trial.models.list') throw Error('权限不足'); };
  await s.fetchWorkModels();
  assert.match(state().catalogError, /权限不足/);
  const pending = Promise.withResolvers();
  f.intercept = async (method) => method === 'trial.models.list' ? pending.promise : undefined;
  const fetching = s.fetchWorkModels();
  f.notify('visibility.changed', { visible: false });
  pending.resolve([model]);
  await fetching;
  assert.equal(state().workModels, undefined);
  assert.equal(f.selected, current);
  assert.equal(f.modelCalls + f.starts, 0);
});
test('已核对的 Work 模型在启动前被移除，保留需求并允许直接重新配置', async (t) => {
  const { s, f, state } = await create(t);
  fill(s);
  await s.fetchWorkModels();
  await s.configure(f.workModels[0].id);
  await s.preview(false);
  f.intercept = async (method) => {
    if (method === 'trial.runs.start') throw Error('Work 模型不可用，请在运行环境重新选择模型，或自行配置');
  };
  await s.start();
  assert.match(state().error, /Work 模型不可用/);
  assert.ok(!state().project.ticket && !state().needsLookup);
  assert.equal(state().project.draft.form.prompt, example.prompt);
  await s.configure('mock:Local Vision');
  assert.equal(f.selected, 'mock:Local Vision');
  assert.equal(f.modelCalls + f.starts, 0);
});

test('自动读取模型目录，按模型和推理强度复用配置并核对预览', async (t) => {
  const { s, f, state } = await create(t);
  fill(s);
  const base = f.workModels[0].id;
  assert.equal(count(f, 'trial.models.list'), 1);
  await s.configure(base + '#effort=max');
  assert.match(state().error, /推理强度已不可用/);
  assert.equal(count(f, 'trial.models.select'), 0);
  for (const ref of [base, base + '#effort=high', base, base + '#effort=high']) {
    await s.configure(ref);
    await s.preview(false);
    assert.equal(state().review?.preview.plan.model, ref);
  }
  assert.equal(f.providers.length, 3);
  assert.equal(f.starts + f.modelCalls, 0);
});
