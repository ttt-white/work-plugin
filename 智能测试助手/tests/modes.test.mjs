import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createModes } from '../ui/core/modes.ts';
import { Client } from '../ui/web/client.ts';
import { Workspace } from '../ui/web/workspace.ts';
import { emptyAssets } from '../ui/web/model.ts';

function host({ memory = null, visible = true } = {}) {
  const listeners = new Map(), calls = [];
  const available = new Set(['work.setProjectSwitchBlocked', 'work.enableProjectUpdates', 'plugin.request']);
  const work = {
    visible,
    surface: 'page',
    pageState: { get: () => memory, set: (value) => { memory = structuredClone(value); } },
    on(name, fn) {
      const group = listeners.get(name) ?? new Set();
      listeners.set(name, group);
      group.add(fn);
      return { dispose: () => group.delete(fn) };
    },
    plugin: { async request(name, params) {
      calls.push({ name, params });
      if (name === 'web.assets.list') return { ...emptyAssets(), revision: 'v1' };
      if (name === 'web.reports.list') return { items: [], total: 0, used: 0, limit: 2 };
      return true;
    } },
    host: {
      has(name) { assert.equal(this, work.host); return available.has(name); },
      async call(name, params, options) {
        assert.equal(this, work.host);
        calls.push({ name, params, options });
        if (name === 'testing.assets.list') return { ...emptyAssets(), revision: 'v1' };
        if (name === 'testing.reports.list') return { items: [], total: 0, used: 0, limit: 2 };
        return true;
      },
    },
  };
  return { work, calls, available, memory: () => memory, listeners, emit: (name, data) => {
    for (const fn of listeners.get(name) ?? []) fn(data);
  } };
}

test('两个模式各自收到可见性事件，隐藏宿主时切换仍保持隐藏，卸载释放监听', () => {
  const h = host(), m = createModes(h.work), trial = [], web = [];
  const off = m.mount();
  const one = m.trial.on('visibility.changed', (value) => trial.push(value.visible));
  m.web.on('visibility.changed', (value) => web.push(value.visible));
  assert.equal(m.trial.visible, true);
  assert.equal(m.web.visible, false);
  m.select('web');
  m.select('web');
  h.emit('visibility.changed', { visible: false });
  m.select('trial');
  h.emit('visibility.changed', { visible: true });
  assert.deepEqual(trial, [false, false, false, true]);
  assert.deepEqual(web, [true, false, false, false]);
  one.dispose();
  m.select('web');
  assert.equal(trial.length, 4);
  off();
  assert.equal(h.listeners.get('visibility.changed').size, 0);
  assert.equal(h.listeners.get('host.methodsChanged').size, 0);
});

test('模式草稿分别缓存，清除一份保留另一份，重新挂载恢复所选模式', () => {
  const h = host(), m = createModes(h.work);
  m.trial.pageState.set({ text: '快速试跑草稿' });
  m.select('web');
  m.web.pageState.set({ text: '回归用例草稿' });
  assert.deepEqual(m.trial.pageState.get(), { text: '快速试跑草稿' });
  assert.deepEqual(m.web.pageState.get(), { text: '回归用例草稿' });
  const restored = createModes(h.work);
  assert.equal(restored.initial, 'web');
  restored.trial.pageState.set(null);
  assert.deepEqual(h.memory(), { version: 1, mode: 'web', trial: null, web: { text: '回归用例草稿' } });
  assert.equal(restored.trial.pageState.get(), null);
  assert.deepEqual(restored.web.pageState.get(), { text: '回归用例草稿' });
});

test('项目切换拦截聚合两个模式，隐藏模式可以释放拦截，宿主隐藏时只缓存状态', async () => {
  const h = host(), m = createModes(h.work), options = { signal: new AbortController().signal };
  const off = m.mount();
  await m.trial.host.call('work.setProjectSwitchBlocked', { blocked: true }, options);
  m.select('web');
  await m.web.host.call('work.setProjectSwitchBlocked', { blocked: false });
  assert.equal(h.calls.at(-1).params.blocked, true);
  await m.trial.host.call('work.setProjectSwitchBlocked', { blocked: false });
  assert.equal(h.calls.at(-1).params.blocked, false);
  assert.equal(h.calls[0].options, options);
  h.emit('visibility.changed', { visible: false });
  const before = h.calls.length;
  await m.web.host.call('work.setProjectSwitchBlocked', { blocked: true });
  assert.equal(h.calls.length, before);
  h.emit('visibility.changed', { visible: true });
  assert.equal(h.calls.at(-1).params.blocked, true);
  h.available.delete('work.setProjectSwitchBlocked');
  await m.web.host.call('work.setProjectSwitchBlocked', { blocked: false });
  h.available.add('work.setProjectSwitchBlocked');
  h.emit('host.methodsChanged');
  assert.equal(h.calls.at(-1).params.blocked, false);
  off();
});

test('宿主缓存异常仍能打开并切换模式，草稿写入失败继续交给编辑器处理', () => {
  const h = host();
  h.work.pageState.get = () => { throw Error('缓存不可用'); };
  h.work.pageState.set = () => { throw Error('容量已满'); };
  const m = createModes(h.work);
  assert.equal(m.initial, 'trial');
  m.select('web');
  assert.equal(m.web.visible, true);
  assert.equal(m.trial.visible, false);
  assert.throws(() => m.web.pageState.set({ text: '保留编辑器的错误提示' }), /容量已满/);
});

test('恢复时初始隐藏的回归模式不读取或轮询，显示后连接，隐藏后再次暂停', async (t) => {
  const h = host({ memory: { version: 1, mode: 'web' }, visible: false });
  const m = createModes(h.work), d = new Workspace(new Client(m.web));
  const off = m.mount(), close = d.start();
  t.after(() => { close(); off(); });
  await wait(20);
  assert.equal(d.snapshot().visible, false);
  assert.equal(d.client.visible, false);
  assert.deepEqual(h.calls, []);
  h.emit('visibility.changed', { visible: true });
  await wait(20);
  assert.equal(d.snapshot().visible, true);
  assert.equal(d.snapshot().loading, false);
  assert.ok(h.calls.some((call) => call.name === 'work.enableProjectUpdates'));
  assert.ok(h.calls.some((call) => call.name === 'web.reports.list'));
  h.emit('visibility.changed', { visible: false });
  const before = h.calls.length;
  await wait(1150);
  assert.equal(h.calls.length, before);
});

test('冻结的真实宿主接口可封装，模式读写不会违反 Proxy 不变量', async () => {
  const h = host();
  Object.freeze(h.work.host);
  Object.freeze(h.work.pageState);
  Object.freeze(h.work);
  const m = createModes(h.work);
  assert.equal(m.trial.visible, true);
  assert.ok(m.trial.host.has('plugin.request'));
  await m.web.host.call('work.setProjectSwitchBlocked', { blocked: true });
  m.web.pageState.set({ text: '回归草稿' });
  m.select('web');
  assert.equal(m.web.visible, true);
  assert.deepEqual(m.web.pageState.get(), { text: '回归草稿' });
});
