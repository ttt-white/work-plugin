import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { loadLibrary, refreshSaved, toggleSaved } from '../ui/bridge.ts';
import { itemKey, type Batch, type Connection, type Saved } from '../shared/protocol.ts';
import { row } from './fixture.mts';

const connection: Connection = {
  session: 'session',
  writes: { story: true, bug: true },
  commentDisabledReason: '',
  relatedDisabledReason: '',
  timesheets: true,
  source: 'codex',
  transport: 'stdio',
  projects: [{ id: '68905005', name: '项目 A' }],
};
const signal = new AbortController().signal;
function snapshots(count: number) {
  const saved = new Map<string, Saved>();
  for (let i = 0; i < count; i++) {
    const item = { ...row('story', i), project: '项目 A' };
    saved.set(itemKey(item), item);
  }
  return saved;
}
function setup(t: TestContext) {
  const store = new Map<string, unknown>();
  const calls: Batch[] = [];
  const fail = { write: false, read: false };
  const work = {
    api: { protocol: 0, major: 0, minor: 1, patch: 0 },
    visible: true,
    host: { has: (method: string) => method === 'plugin.request' },
    storage: {
      get: async (key: string) => store.get(key),
      keys: async () => Array.from(store.keys()),
      set: async (key: string, value: unknown) => {
        if (fail.write) throw new Error('write failed');
        store.set(key, value);
      },
    },
    plugin: {
      request: async (name: string, batch: Batch) => {
        assert.equal(name, 'tapd.batch');
        calls.push(batch);
        if (fail.read) throw new Error('not available');
        return batch.ids.map((id) => ({ ...row(batch.kind, 0, batch.workspace), id, status: '已上线' }));
      },
    },
  };
  Object.defineProperty(globalThis, 'work', { configurable: true, value: work });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'work');
  });
  return { calls, store, fail };
}

test('star and unstar are durable and failed storage writes leave the current collection intact', async (t) => {
  const { fail } = setup(t);
  const saved = new Map<string, Saved>();
  const a = { ...row('story', 0), project: 'A' };
  const b = { ...a, kind: 'bug' as const };
  const added = await toggleSaved(await toggleSaved(saved, a), b);
  assert.equal(added.size, 2);
  assert.equal(saved.size, 0);
  const restored = await loadLibrary();
  assert.deepEqual(restored.saved, added);
  fail.write = true;
  await assert.rejects(toggleSaved(added, a));
  assert.equal(added.size, 2);
  fail.write = false;
  const after = await toggleSaved(added, a);
  assert.equal(after.size, 1);
  assert.ok(after.has(itemKey(b)));
  assert.deepEqual((await loadLibrary()).saved, after);
});

test('refresh batches only visible projects by item kind and preserves inaccessible snapshots', async (t) => {
  const { calls } = setup(t);
  const saved = snapshots(21);
  const external = { ...row('story', 1, '23456789'), project: 'B' };
  const bug = { ...row('bug', 1), project: 'A' };
  saved.set(itemKey(external), external);
  saved.set(itemKey(bug), bug);
  const result = await refreshSaved(saved, connection, signal);
  assert.deepEqual(
    calls.map(({ kind, ids }) => [kind, ids.length]),
    [
      ['story', 20],
      ['story', 1],
      ['bug', 1],
    ],
  );
  assert.equal(result.saved.size, 23);
  assert.equal(result.missing, 0);
  assert.equal(result.saved.get(itemKey(external)), external);
  assert.equal(result.saved.get(itemKey(bug))?.status, '已上线');
  const restored = await loadLibrary();
  assert.deepEqual(restored.saved, result.saved);
});

test('failed, canceled and interrupted favorites refresh cannot remove saved rows', async (t) => {
  const { fail } = setup(t);
  const saved = snapshots(2);
  fail.read = true;
  const partial = await refreshSaved(saved, connection, signal);
  assert.equal(partial.missing, 2);
  assert.deepEqual(partial.saved, saved);
  fail.read = false;
  fail.write = true;
  const failed = await refreshSaved(saved, connection, signal);
  assert.equal(failed.failed, true);
  assert.deepEqual(failed.saved, saved);
  await assert.rejects(refreshSaved(saved, connection, AbortSignal.abort()));
});

test('编辑已收藏的 Bug 后只更新当前工单，不拉取所有收藏或同号需求', async (t) => {
  const { calls } = setup(t);
  const saved = snapshots(35);
  const bug = { ...row('bug', 1), project: '项目 A' };
  const selected = itemKey(bug);
  saved.set(selected, bug);
  const result = await refreshSaved(saved, connection, signal, selected);
  assert.deepEqual(
    calls.map(({ kind, ids }) => [kind, ids]),
    [['bug', [bug.id]]],
  );
  assert.equal(result.missing, 0);
  assert.equal(result.saved.get(selected)?.status, '已上线');
  for (const [key, old] of saved) if (key !== selected) assert.equal(result.saved.get(key), old);
});
