import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { Client } from '../../ui/web/client.ts';
import { Workspace, current, dirty, draftKeys, getRow, pageSize } from '../../ui/web/workspace.ts';
import { blank, emptyAssets, orderExample } from '../../ui/web/model.ts';
import { runSamples as sample } from '../../ui/shared/contracts/runs.ts';

function fake(t, { panel = false, methods = {}, noGrants = false, pageState } = {}) {
  const assets = { ...emptyAssets(), cases: [{ ...orderExample('default'), id: 'sample-order' }], revision: 'v1' };
  const history = { items: [], used: 0, limit: 2, total: 0 };
  const calls = [],
    listeners = new Map();
  const handlers = {
    'assets.list': () => assets,
    'reports.list': () => history,
    'runs.get': () => sample.detail,
    'runs.preview': () => sample.preview.result,
    'runs.start': () => sample.start.result,
    'capture.start': () => ({ jobId: 'capture' }),
    'jobs.get': () => ({ status: 'running' }),
    'jobs.cancel': () => ({ status: 'cancelled' }),
    'capture.finish': () => ({ status: 'done', result: 'await page.title()' }),
    ...methods,
  };
  const allowed = new Set(noGrants ? [] : ['plugin.request', ...Object.keys(handlers).filter((name) => name.startsWith('work.'))]);
  const invoke = async (method, payload) => {
    calls.push({ method, payload });
    return structuredClone(handlers[method] ? await handlers[method](payload) : true);
  };
  const work = {
    pageState,
    surface: panel ? 'panel' : 'page',
    api: { protocol: 0, major: 0, minor: 1, patch: 0 },
    on(name, fn) {
      listeners.set(name, fn);
      return { dispose: () => listeners.delete(name) };
    },
    plugin: { request: (name, payload) => invoke(name.replace(/^web\./, ''), payload) },
    host: {
      has: (name) => allowed.has(name),
      call: invoke,
    },
  };
  const client = new Client(work);
  const d = new Workspace(client, panel);
  const close = d.start();
  t.after(close);
  return {
    d,
    client,
    history,
    calls,
    handlers,
    assets,
    allowed,
    emit: (name, data) => listeners.get(name)?.(data),
    count: (method) => calls.filter((item) => item.method === method).length,
    close,
    listeners,
  };
}

test('首次授权连接服务并保留未保存草稿，撤权清空已显示的资产、批次和固定证据', async (t) => {
  const { d, allowed, handlers, emit, client, history } = fake(t, { noGrants: true });
  await turn();
  assert.equal(client.source, 'memory');
  d.edit({ name: '待保存的草稿' });
  allowed.add('plugin.request');
  Object.assign(history, sample.list);
  emit('host.methodsChanged');
  await turn();
  assert.equal(client.source, 'runner');
  assert.equal(d.snapshot().rowId, sample.detail.rows[0].rowId);
  d.patch({ pinned: true });
  assert.equal(current(d.snapshot()).name, '待保存的草稿');
  allowed.clear();
  emit('host.methodsChanged');
  await turn();
  const s = d.snapshot();
  assert.equal(s.pinned, false);
  assert.equal(s.reports.total, 0);
  assert.equal(s.run, undefined);
  assert.equal(s.rowId, '');
  assert.equal(s.assets.cases.length, 0);
  assert.equal(current(s).name, '待保存的草稿');
  assert.ok(s.syncIssue);
  allowed.add('plugin.request');
  emit('host.methodsChanged');
  await turn();
  assert.equal(d.snapshot().assets.cases.length, 1);
  assert.equal(current(d.snapshot()).name, '待保存的草稿');
});

test('临时库已保存时不静默切换到另一测试库', async (t) => {
  const { d, client, emit, allowed, handlers } = fake(t, { noGrants: true });
  await turn();
  d.example();
  d.save();
  await turn();
  assert.equal(d.snapshot().assets.cases.length, 1);
  const id = current(d.snapshot()).id;
  allowed.add('plugin.request');
  emit('host.methodsChanged');
  await turn();
  assert.equal(client.source, 'memory');
  assert.equal(current(d.snapshot()).id, id);
  d.previewCases();
  await turn();
  assert.equal(d.snapshot().modal.kind, 'unavailable');
});

test('启动超时按原 requestId 查询一次，失败或拒绝均不重提', async (t) => {
  const { client, handlers, count, calls } = fake(t);
  await turn();
  handlers['runs.start'] = () => {
    throw new Error('Host timed out');
  };
  assert.equal(await client.start('pre', 'key'), sample.detail.runId);
  assert.deepEqual(calls.at(-1), { method: 'runs.get', payload: { requestId: 'key' } });
  handlers['runs.get'] = () => {
    throw Error('找不到');
  };
  await assert.rejects(client.start('pre', 'key2'), /未重复提交/);
  handlers['runs.start'] = () => {
    throw Error('已取消本次审阅');
  };
  await assert.rejects(client.start('pre', 'key3'), /已取消/);
  assert.equal(count('runs.start'), 3);
  assert.equal(count('runs.get'), 2);
});

test('保存冲突二次变化仍需重看差异，删除后保留为无账号副本', async (t) => {
  const { d, assets, count } = fake(t);
  await turn();
  d.edit({ name: '本地编辑' });
  assets.revision = 'v2';
  assets.cases[0].name = '另一窗口';
  await d.refresh();
  d.save();
  await turn();
  assert.equal(d.snapshot().modal.base.name, '另一窗口');
  assets.revision = 'v3';
  assets.cases[0].name = '再修改';
  await d.refresh();
  d.acceptProposal();
  assert.equal(d.snapshot().modal.base.name, '再修改');
  assert.equal(d.snapshot().modal.proposal.name, '本地编辑');
  d.acceptProposal();
  assert.equal(d.snapshot().modal, undefined);
  assert.equal(d.snapshot().drafts['sample-order'].base.name, '再修改');
  assets.cases = [];
  assets.revision = 'v4';
  await d.refresh();
  d.save();
  await turn();
  d.acceptProposal();
  const c = current(d.snapshot());
  assert.equal(c.id, '');
  assert.equal(c.name, '本地编辑');
  assert.equal(c.hasLogin, false);
  assert.equal(draftKeys(d.snapshot()).length, 1);
  assert.equal(count('assets.save'), 0);
});

test('保存响应延迟时保留新输入，只有提交时的版本变为已保存状态', async (t) => {
  const pending = Promise.withResolvers();
  const { d, assets } = fake(t, {
    methods: {
      'assets.save': async ({ case: updated, revision }) => {
        assert.equal(revision, 'v1');
        await pending.promise;
        assets.cases[0] = updated;
        assets.revision = 'v2';
        return updated;
      },
    },
  });
  await turn();
  d.edit({ name: '第一次' });
  d.save();
  d.edit({ name: '第二次' });
  pending.resolve();
  await turn();
  const s = d.snapshot();
  assert.equal(s.assets.cases[0].name, '第一次');
  assert.equal(current(s).name, '第二次');
  assert.equal(dirty(s, s.focus), true);
});

test('预览与工作区绑定，修改执行条件、库版本或权限均作废，未发生改变时允许刷新', async (t) => {
  const { d, assets, count, emit, allowed } = fake(t);
  await turn();
  d.previewCases();
  await turn();
  assert.equal(d.snapshot().modal.kind, 'preview');
  await d.refresh();
  assert.equal(d.snapshot().modal.kind, 'preview');
  d.patch({ workers: 2 });
  assert.equal(d.snapshot().modal, undefined);
  d.previewCases();
  await turn();
  assets.revision = 'next';
  await d.refresh();
  assert.equal(d.snapshot().modal, undefined);
  d.previewCases();
  await turn();
  allowed.delete('plugin.request');
  emit('host.methodsChanged');
  await turn();
  assert.equal(d.snapshot().modal, undefined);
  d.launch([]);
  await turn();
  assert.equal(count('runs.start'), 0);
});

test('宿主直接处理普通请求时仍先预览，取消不启动，重复确认只提交一次', async (t) => {
  const { d, client, handlers, count } = fake(t);
  client.work.host.reviewsTestRuns = true;
  handlers['runs.start'] = () => { throw Error('Work 已取消本次审阅'); };
  await turn();
  d.previewCases();
  await turn();
  assert.equal(d.snapshot().modal.kind, 'preview');
  assert.equal(count('runs.start'), 0);
  d.close();
  d.launch([]);
  await turn();
  assert.equal(count('runs.start'), 0);
  d.previewCases();
  await turn();
  d.launch([]);
  d.launch([]);
  await turn();
  assert.equal(d.snapshot().modal, undefined);
  assert.equal(count('runs.start'), 1);
  assert.match(d.snapshot().error, /取消/);
  const p = structuredClone(sample.preview.result);
  p.plan.unmapped = ['https://example.test'];
  handlers['runs.preview'] = () => p;
  d.previewCases();
  await turn();
  assert.equal(d.snapshot().modal.kind, 'preview');
  assert.equal(count('runs.start'), 1);
});

test('未映射站点逐项核对，重新预览内容发生变化则拦截', async (t) => {
  const { client, handlers, count } = fake(t);
  await turn();
  const p = structuredClone(sample.preview.result);
  p.plan.unmapped = ['https://one.invalid', 'https://two.invalid'];
  const request = { caseIDs: ['sample-order'] };
  await assert.rejects(client.withOrigins(request, p, [p.plan.unmapped[0]]), /逐项/);
  assert.equal(count('runs.preview'), 0);
  handlers['runs.preview'] = ({ request }) => {
    assert.deepEqual(request.keepOrigins, p.plan.unmapped);
    return { ...p, video: 'all' };
  };
  await assert.rejects(client.withOrigins(request, p, p.plan.unmapped), /变化/);
  handlers['runs.preview'] = () => ({ ...p, previewId: 'new' });
  assert.equal((await client.withOrigins(request, p, p.plan.unmapped)).previewId, 'new');
});

test('跨页自动定位首条失败，手动返回首页及固定证据不会被轮询改变', async (t) => {
  const rows = Array.from({ length: pageSize + 3 }, (_, index) => ({
    ...sample.detail.rows[0],
    index,
    rowId: 'r' + index,
    status: index === pageSize + 1 ? 'failed' : 'passed',
  }));
  const { d, handlers, count } = fake(t, {
    methods: {
      'runs.get': ({ runId, cursor, size }) => ({
        ...sample.detail,
        runId,
        total: rows.length,
        firstFailed: pageSize + 1,
        rows: rows.slice(cursor, cursor + size),
      }),
    },
  });
  await turn();
  await d.loadRun('batch');
  assert.equal(getRow(d.snapshot()).index, pageSize + 1);
  assert.equal(d.snapshot().cursor, pageSize);
  await d.loadRun('batch', 0);
  assert.equal(d.snapshot().cursor, 0);
  assert.equal(getRow(d.snapshot()).index, 0);
  d.patch({ pinned: true });
  const before = count('runs.get');
  assert.equal(d.selectRow(rows[1]), false);
  assert.equal(await d.loadRun('another'), false);
  assert.equal(await d.loadRun('batch', pageSize), false);
  assert.equal(count('runs.get'), before);
  await d.loadRun('batch', 0, '', false);
  assert.equal(getRow(d.snapshot()).index, 0);
  d.patch({ pinned: false });
  handlers['runs.get'] = () => ({ ...sample.detail, runId: 'batch', rows: [rows[1]] });
  await assert.rejects(d.loadRun('batch'), /不匹配/);
});

test('隐藏后暂停轮询，恢复同步库版本，卸载释放订阅', async (t) => {
  const { d, assets, emit, calls, close, listeners, client } = fake(t);
  await turn();
  d.edit({ name: '未保存' });
  emit('visibility.changed', { visible: false });
  const before = calls.length;
  assets.revision = 'new';
  emit('testing.runs.changed');
  emit('testing.assets.changed');
  await d.refresh();
  await turn();
  await assert.rejects(client.call('runs.get', { runId: 'batch' }), /隐藏/);
  assert.equal(calls.length, before);
  emit('visibility.changed', { visible: true });
  await turn();
  assert.equal(d.snapshot().assets.revision, 'new');
  assert.equal(current(d.snapshot()).name, '未保存');
  close();
  assert.equal(listeners.size, 0);
});

for (const method of ['jobs.cancel', 'capture.finish'])
  test('录制轮询期间点击 ' + method + ' 不丢操作，不自动保存', async (t) => {
    const poll = Promise.withResolvers();
    const { d, count } = fake(t, { methods: { 'jobs.get': () => poll.promise } });
    await turn();
    d.record();
    await turn();
    assert.equal(count('jobs.get'), 1);
    const action = d.updateRecording(method);
    poll.resolve({ status: 'running' });
    await action;
    await turn();
    assert.equal(count(method), 1);
    assert.equal(d.snapshot().jobId, '');
    assert.equal(count('assets.save'), 0);
    if (method === 'capture.finish') assert.equal(d.snapshot().modal.proposal.script, 'await page.title()');
    else assert.equal(d.snapshot().modal, undefined);
  });

test('录制时修改用例，生成独立草稿，原稿保留', async (t) => {
  const { d } = fake(t);
  await turn();
  d.record();
  await turn();
  d.edit({ script: '我正在编写的内容' });
  await d.updateRecording('capture.finish');
  const s = d.snapshot();
  assert.equal(s.modal, undefined);
  assert.equal(current(s).script, '我正在编写的内容');
  assert.equal(draftKeys(s).length, 1);
  assert.equal(current(s, draftKeys(s)[0]).script, 'await page.title()');
});

test('录制查询已经完成时，用户取消仍丢弃结果，不第二次取回', async (t) => {
  const poll = Promise.withResolvers();
  const { d, count } = fake(t, { methods: { 'jobs.get': () => poll.promise } });
  await turn();
  d.record();
  await turn();
  const cancel = d.updateRecording('jobs.cancel');
  poll.resolve({ status: 'done', result: 'await page.title()' });
  await cancel;
  assert.equal(count('jobs.cancel'), 0);
  assert.equal(d.snapshot().modal, undefined);
  assert.equal(d.snapshot().jobId, '');
  assert.equal(draftKeys(d.snapshot()).length, 0);
});

test('侧栏只查询批次摘要，授权移除后不能继续读取记录', async (t) => {
  const { d, client, allowed, emit, history, count } = fake(t, { panel: true, noGrants: true });
  await turn();
  Object.assign(history, sample.list);
  allowed.add('plugin.request');
  emit('host.methodsChanged');
  await turn();
  assert.equal(client.source, 'runner');
  assert.equal(count('assets.list'), 0);
  assert.equal(count('runs.get'), 0);
  assert.equal(d.snapshot().reports.total, 1);
  allowed.clear();
  emit('host.methodsChanged');
  await turn();
  assert.equal(d.snapshot().reports.total, 0);
});
test('菜单回收后只恢复已编辑草稿，保留双脚本和冲突基准，不恢复预览或证据', async (t) => {
  let data = null;
  const pageState = {
    get: () => structuredClone(data),
    set: (value) => {
      data = structuredClone(value);
    },
  };
  const first = fake(t, { pageState });
  await turn();
  first.d.edit({ name: '未保存修改', script: 'await page.title()', egoScript: 'await page.snapshot()' });
  first.d.patch({
    browser: 'ego',
    run: sample.detail,
    rowId: 'private-row',
    jobId: 'private-job',
    modal: { kind: 'preview', preview: { previewId: 'private-approval' } },
  });
  first.emit('visibility.changed', { visible: false });
  first.close();
  assert.doesNotMatch(JSON.stringify(data), /private-|runId|previewId|jobId/);
  const next = fake(t, { pageState });
  next.assets.cases[0].name = '另一个窗口的版本';
  await turn();
  assert.equal(current(next.d.snapshot()).name, '未保存修改');
  assert.equal(next.d.snapshot().browser, 'ego');
  assert.equal(current(next.d.snapshot()).script, 'await page.title()');
  assert.equal(current(next.d.snapshot()).egoScript, 'await page.snapshot()');
  assert.equal(next.d.snapshot().modal, undefined);
  assert.equal(next.d.snapshot().run, undefined);
  next.d.save();
  await turn();
  assert.equal(next.d.snapshot().modal.kind, 'compare');
  assert.equal(next.count('assets.save'), 0);
  next.d.discard();
  next.close();
  assert.equal(data, null);
});
test('菜单临时容量不足时保留页面编辑，释放旧缓存，避免恢复到旧文案', async (t) => {
  let data = null;
  const pageState = {
    get: () => data,
    set: (v) => {
      data = v;
    },
  };
  const { d, emit } = fake(t, { pageState });
  await turn();
  d.edit({ name: '旧文案' });
  emit('visibility.changed', { visible: false });
  assert.ok(data);
  emit('visibility.changed', { visible: true });
  await turn();
  d.edit({ script: 'x'.repeat(140000) });
  emit('visibility.changed', { visible: false });
  assert.equal(data, null);
  assert.equal(current(d.snapshot()).script.length, 140000);
  assert.match(d.snapshot().notice, /临时容量/);
});

test('工作区授权前不读取用例或创建草稿，授权后使用别名，撤权后不显示原项目', async (t) => {
  let project = null;
  const { client, d, emit, count, calls, assets } = fake(t, {
    methods: {
      'work.currentProject': () => project,
      'work.openProjectPicker': () => ({ opened: true }),
    },
  });
  client.work.surface = 'page';
  await turn();
  assert.equal(client.needsProject, true);
  assert.equal(count('assets.list'), 0);
  assert.equal(count('reports.list'), 0);
  assert.deepEqual(d.snapshot().drafts, {});
  d.chooseProject();
  await turn();
  assert.deepEqual(calls.at(-1), { method: 'work.openProjectPicker', payload: undefined });
  project = { displayName: '聊天工作区' };
  emit('host.methodsChanged');
  await turn();
  assert.equal(client.display, '聊天工作区');
  assert.equal(client.needsProject, false);
  assert.equal(current(d.snapshot()).id, assets.cases[0].id);
  d.edit({ name: '修改尚未保存' });
  d.chooseProject();
  assert.match(d.snapshot().error, /未保存/);
  assert.equal(count('work.openProjectPicker'), 1);
  project = null;
  emit('host.methodsChanged');
  await turn();
  assert.equal(client.needsProject, true);
  assert.equal(client.display, '');
  assert.equal(d.snapshot().assets.cases.length, 0);
  assert.equal(d.snapshot().reports.total, 0);
  project = { displayName: '更名后的聊天工作区' };
  emit('host.methodsChanged');
  await turn();
  assert.equal(client.display, project.displayName);
  assert.equal(current(d.snapshot()).name, '修改尚未保存');
  d.patch({ jobId: 'recording' });
  d.chooseProject();
  assert.match(d.snapshot().error, /录制/);
  assert.equal(count('work.openProjectPicker'), 1);
});

test('同名工作区按原有身份读取旧库，老版宿主仍可直接读取当前项目', async () => {
  const library = new Map();
  const open = (workspaceId, modern) => {
    const methods = {
      'workspace.readContext': () => ({ workspaceId, displayName: '原目录名' }),
      'storage.get': () => {},
      'storage.set': () => {},
      ...(modern && { 'work.currentProject': () => ({ displayName: '同名项目' }), 'work.openProjectPicker': () => ({ opened: true }) }),
    };
    return new Client({
      surface: 'page',
      host: { has: (name) => name in methods, call: async (name) => methods[name]() },
      storage: { get: async (key) => structuredClone(library.get(key)), set: async (key, value) => library.set(key, value) },
    });
  };
  const legacy = open('chat', false);
  const initial = await legacy.open();
  assert.equal(legacy.canChooseProject, false);
  assert.equal(legacy.display, '原目录名');
  await legacy.write('assets.save', { case: { ...orderExample('default'), name: '11' } }, initial.revision);
  const chat = open('chat', true);
  const testProject = open('test', true);
  const saved = await chat.open();
  assert.equal(saved.cases[0].name, '11');
  assert.equal(saved.projects[0].name, '默认项目');
  assert.equal(saved.projects[0].id, 'default');
  assert.equal(chat.local.key, legacy.local.key);
  assert.equal((await testProject.open()).cases.length, 0);
  assert.equal(chat.display, testProject.display);
  assert.notEqual(chat.local.key, testProject.local.key);
  assert.equal(library.size, 1);
});

test('原位切换只替换项目数据，清理运行条件并忽略旧项目的延迟响应', async (t) => {
  let project = '项目 A';
  const { d, client, emit, count, handlers, assets } = fake(t, {
    methods: {
      'work.enableProjectUpdates': () => {},
      'work.currentProject': () => ({ displayName: project }),
    },
  });
  await turn();
  assert.equal(count('work.enableProjectUpdates'), 1);
  d.patch({ view: 'assets', selected: [assets.cases[0].id], environmentID: 'old-env', browser: 'ego', pinned: true });
  let finish;
  handlers['assets.list'] = () => new Promise((resolve) => { finish = resolve; });
  const oldRead = d.refresh();
  await turn();
  const next = structuredClone(assets);
  next.cases[0].name = '项目 B 的用例';
  next.revision = 'project-b';
  handlers['assets.list'] = () => next;
  project = '项目 B';
  emit('work.projectChanging');
  assert.equal(d.snapshot().switching, true);
  assert.equal(d.snapshot().loading, false);
  await emit('work.projectChanged');
  finish(assets);
  await oldRead;
  const s = d.snapshot();
  assert.equal(client.display, '项目 B');
  assert.equal(s.view, 'assets');
  assert.equal(s.assets.revision, 'project-b');
  assert.equal(current(s).name, '项目 B 的用例');
  assert.deepEqual(s.selected, []);
  assert.deepEqual(s.drafts, {});
  assert.equal(s.environmentID, '');
  assert.equal(s.browser, 'headless');
  assert.equal(s.pinned, false);
  assert.equal(s.switching, false);
});
