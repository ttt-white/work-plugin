import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { defaults, fallbackStatus, project, type Kind, type ListQuery } from '../shared/protocol.ts';
import { SnapshotStore, type Storage } from '../worker/cache.ts';
import { calendar, type Raw } from '../worker/data.ts';
import { TapdReader } from '../worker/tapd.ts';
import { limitCalls } from '../worker/limits.ts';
import { decode } from '../worker/mcp.ts';
import { requestError } from '../worker/errors.ts';
const person = '示例用户';

const signal = new AbortController().signal;
const workspace = project.id;
const id = (n: number) => '11' + workspace + String(n).padStart(9, '0');
const input: ListQuery = {
  workspace,
  session: 'test-session',
  kind: 'story',
  iteration: 'all',
  related: true,
  query: '',
  statuses: defaults.story,
  page: 1,
};
const bug: ListQuery = { ...input, kind: 'bug', statuses: defaults.bug };
const target = { workspace, kind: 'story' as const, id: id(1) };
function local() {
  const db = new Map<string, unknown>();
  const storage: Storage = {
    get: async (k) => structuredClone(db.get(k)),
    set: async (k, v) => {
      db.set(k, structuredClone(v));
    },
    delete: async (k) => {
      db.delete(k);
    },
  };
  return { storage, db };
}
function connect(storage: Storage, scope = 'one') {
  const calls: string[] = [];
  const flags = { fail: '', title: '标题', comment: '仅保留在内存中', many: false };
  const reader = new TapdReader(
    async (name, args) => {
      calls.push(name);
      assert.equal(args.workspace_id, 68905005);
      if (name === flags.fail) throw new Error('429');
      const options = args.options as Raw;
      if (name === 'get_iterations')
        return {
          data: [1, 2].map((i) => ({
            id: id(10 + i),
            startdate: calendar().start,
            enddate: calendar().end,
            name: '迭代' + i,
          })),
        };
      if (name === 'get_workflows_status_map') return { data: fallbackStatus[options.system as Kind] };
      if (name === 'get_workflows_last_steps') return { data: { closed: '已完成' } };
      if (name === 'get_entity_attachments') return { data: [] };
      if (name === 'get_comments')
        return {
          data: [
            {
              id: id(500),
              workspace_id: workspace,
              entry_id: options.entry_id,
              entry_type: 'stories',
              description: flags.comment,
            },
          ],
        };
      if (name === 'get_stories_or_tasks' || name === 'get_bug') {
        const count = flags.many ? 901 : 2;
        const data = Array.from({ length: count }, (_, i) => ({
          workspace_id: workspace,
          id: id(1 + i),
          name: flags.title + i,
          title: 'Bug ' + i,
          owner: i % 2 ? '其他人' : person,
          current_owner: person,
          iteration_id: id(11 + (i % 2)),
          status: 'new',
          description: '机密正文',
          cc: '机密用户',
          creator: '仅源数据',
        }));
        return { data: data.slice((Number(options.page) - 1) * 100, Number(options.page) * 100), count };
      }
      throw Error(name);
    },
    'https://www.tapd.cn',
    new SnapshotStore(storage, scope),
    person,
  );
  return { reader, flags, calls };
}
test('会话重建复用同日迭代、进度和完整默认列表，切换人员和迭代零额外 MCP 调用', async () => {
  const { storage, db } = local();
  const a = connect(storage);
  await a.reader.restore();
  const win = await a.reader.iterations(signal);
  const mine = await a.reader.list(input, signal);
  assert.equal(mine.total, 1);
  const all = await a.reader.list({ ...input, related: false }, signal);
  assert.equal(all.total, 2);
  assert.equal(a.calls.filter((c) => c === 'get_stories_or_tasks').length, 1);
  assert.equal((await a.reader.list(bug, signal)).total, 2);
  const stats = await a.reader.progress([id(11), id(12)], signal);
  assert.equal(stats[id(11)]!.total, 2);
  const b = connect(storage);
  await b.reader.restore();
  assert.deepEqual(await b.reader.iterations(signal), win);
  assert.deepEqual(await b.reader.list(input, signal), mine);
  assert.deepEqual(await b.reader.list({ ...input, related: false }, signal), all);
  assert.equal((await b.reader.list({ ...input, iteration: id(12), related: false }, signal)).total, 1);
  assert.deepEqual(await b.reader.progress([id(11)], signal), { [id(11)]: stats[id(11)] });
  assert.equal((await b.reader.list(bug, signal)).total, 2);
  assert.deepEqual(b.calls, []);
  assert.equal(db.size, 4);
  assert.doesNotMatch(JSON.stringify([...db]), /机密|仅源数据|test-session|description|access_token/);
  const c = connect(storage, 'another');
  await c.reader.restore();
  await c.reader.list(input, signal);
  assert.ok(c.calls.includes('get_iterations') && c.calls.includes('get_stories_or_tasks'));
});
test('正文和评论只在内存复用，各自手动刷新，编辑并发校验始终绕过摘要', async () => {
  const { storage, db } = local();
  const { reader, calls, flags } = connect(storage);
  await reader.list(input, signal);
  calls.length = 0;
  const page = { ...target, page: 1 };
  const item = await reader.detail(target, signal);
  const notes = await reader.comments(page, signal);
  assert.deepEqual(calls, ['get_stories_or_tasks', 'get_entity_attachments', 'get_comments']);
  calls.length = 0;
  assert.deepEqual(await reader.detail(target, signal), item);
  assert.deepEqual(await reader.comments(page, signal), notes);
  assert.deepEqual(calls, []);
  flags.comment = '修改过的评论';
  const updated = await reader.comments({ ...page, refresh: true }, signal);
  assert.notDeepEqual(updated.comments, notes.comments);
  assert.deepEqual(calls, ['get_comments']);
  calls.length = 0;
  flags.title = '改动';
  const changed = await reader.detail({ ...target, refresh: true }, signal);
  assert.notEqual(changed.title, item.title);
  await reader.one(target, signal);
  await reader.one(target, signal);
  assert.deepEqual(calls, [
    'get_stories_or_tasks',
    'get_entity_attachments',
    'get_stories_or_tasks',
    'get_stories_or_tasks',
  ]);
  assert.doesNotMatch(JSON.stringify([...db]), /机密|仅源数据|修改过|正文|仅保留|改动/);
  flags.fail = 'get_comments';
  await assert.rejects(reader.comments({ ...page, refresh: true }, signal));
  assert.deepEqual((await reader.comments(page, signal)).comments, updated.comments);
});
test('强制刷新只覆盖对应分区，失败保留已有结果，写入后仅对应类型和进度失效', async () => {
  const { storage } = local();
  const { reader, calls, flags } = connect(storage);
  const win = await reader.iterations(signal);
  const old = await reader.list(input, signal);
  await reader.list(bug, signal);
  await reader.progress([id(11), id(12)], signal);
  calls.length = 0;
  flags.fail = 'get_stories_or_tasks';
  await assert.rejects(reader.list({ ...input, refresh: true }, signal));
  assert.deepEqual(await reader.list(input, signal), old);
  assert.deepEqual(calls, ['get_stories_or_tasks']);
  flags.fail = 'get_iterations';
  await assert.rejects(reader.iterations(signal, true));
  assert.deepEqual(await reader.iterations(signal), win);
  flags.fail = '';
  flags.title = '新版标题';
  calls.length = 0;
  assert.equal((await reader.list({ ...input, refresh: true }, signal)).items[0]!.title, '新版标题0');
  await reader.list(bug, signal);
  assert.deepEqual(calls, ['get_stories_or_tasks']);
  calls.length = 0;
  await reader.progress([id(12)], signal, true);
  assert.deepEqual(calls.sort(), ['get_bug', 'get_stories_or_tasks']);
  await reader.afterSave(target, [id(11)]);
  const b = connect(storage);
  await b.reader.restore();
  await b.reader.list(bug, signal);
  await b.reader.progress([id(12)], signal);
  assert.equal(b.calls.length, 0);
  await b.reader.list(input, signal);
  assert.deepEqual(b.calls, ['get_stories_or_tasks']);
  await b.reader.progress([id(11)], signal);
  assert.ok(b.calls.includes('get_bug'));
});
test('损坏、过期、超限、部分扫描或含临时链接的缓存不落入下次查询，不影响收藏', async () => {
  const { storage, db } = local();
  const a = connect(storage);
  db.set('favorites.v1.0', ['保留']);
  await a.reader.list(input, signal);
  const slot = 'cache.cps.v1.story';
  const stored = db.get(slot) as { value: { rows: Raw[] } };
  stored.value.rows[0]!.workspace = '88888888';
  const b = connect(storage);
  await b.reader.restore();
  await b.reader.list(input, signal);
  assert.deepEqual(b.calls, ['get_stories_or_tasks']);
  const old = db.get('cache.cps.v1.window') as { day: string };
  old.day = '1999-01-01';
  const c = connect(storage);
  await c.reader.restore();
  await c.reader.iterations(signal);
  assert.equal(c.calls[0], 'get_iterations');
  c.flags.title = 'https://file.tapd.cn/attachments/tmp_download/mock?token=secret';
  await c.reader.list({ ...input, refresh: true }, signal);
  assert.ok(!db.has(slot));
  c.flags.many = true;
  c.flags.title = '大'.repeat(600);
  const page = await c.reader.list({ ...input, refresh: true }, signal);
  assert.ok(page.scanning);
  assert.ok(!db.has(slot));
  const end = await c.reader.list(input, signal);
  assert.equal(end.scanning, false);
  assert.equal(end.total, 451);
  assert.ok(!db.has(slot));
  storage.set = async () => {
    throw Error('quota');
  };
  assert.ok((await c.reader.iterations(signal, true)).iterations.length);
  assert.deepEqual(db.get('favorites.v1.0'), ['保留']);
});
test('MCP 限制并发，429 立即终止排队调用，冷却时不发出请求，也不自动重放写入', async () => {
  let seen = 0,
    active = 0,
    max = 0;
  const limited = limitCalls(async () => {
    seen++;
    active++;
    max = Math.max(max, active);
    await delay(10);
    active--;
    return seen;
  }, 0);
  await Promise.all(Array.from({ length: 10 }, () => limited('get_bug', {}, signal)));
  assert.equal(max, 2);
  let calls = 0;
  const gate = limitCalls(
    async () => {
      if (++calls === 1) throw Error('429 upstream token=x');
      return 1;
    },
    5,
    70,
  );
  const pending = await Promise.allSettled(Array.from({ length: 10 }, () => gate('create_comments', {}, signal)));
  assert.equal(calls, 1);
  assert.ok(pending.every((r) => r.status === 'rejected' && /429/.test(r.reason.message)));
  await assert.rejects(gate('get_comments', {}, signal), /429/);
  assert.equal(calls, 1);
  await delay(85);
  assert.equal(calls, 1);
  assert.equal(await gate('get_bug', {}, signal), 1);
  assert.equal(calls, 2);
  assert.doesNotMatch(requestError('429 token=private').message, /private/);
});

test('手动刷新汇总、单迭代和搜索后不会重新使用重叠的旧结果，Bug 与待规划独立', async () => {
  const { storage, db } = local();
  const { reader, flags, calls } = connect(storage);
  const single = { ...input, iteration: id(11) };
  await reader.list(bug, signal);
  await reader.list({ ...input, iteration: '0' }, signal);
  await reader.list(input, signal);
  await reader.list({ ...single, refresh: true }, signal);
  assert.ok(!db.has('cache.cps.v1.story'));
  flags.title = '新汇总';
  await reader.list({ ...input, refresh: true }, signal);
  calls.length = 0;
  assert.equal((await reader.list(single, signal)).items[0]?.title, '新汇总0');
  assert.deepEqual(calls, []);
  flags.title = '调整后';
  await reader.list({ ...single, query: '调整', refresh: true }, signal);
  assert.equal((await reader.list(input, signal)).items[0]?.title, '调整后0');
  assert.equal((await reader.list(single, signal)).items[0]?.title, '调整后0');
  await reader.list(bug, signal);
  await reader.list({ ...input, iteration: '0' }, signal);
  assert.deepEqual(calls, ['get_stories_or_tasks', 'get_stories_or_tasks']);
});

test('相同列表同时请求复用一次 MCP，失败不会触发第二轮读取', async () => {
  const { reader, flags, calls } = connect(local().storage);
  await reader.iterations(signal);
  calls.length = 0;
  flags.fail = 'get_stories_or_tasks';
  const result = await Promise.allSettled(Array.from({ length: 8 }, () => reader.list(input, signal)));
  assert.ok(result.every((v) => v.status === 'rejected'));
  assert.deepEqual(calls, ['get_stories_or_tasks']);
  flags.fail = '';
  const pages = await Promise.all(Array.from({ length: 8 }, () => reader.list(input, signal)));
  assert.ok(pages.every((p) => p.total === 1));
  assert.equal(calls.length, 2);
});

test('MCP 嵌套的计数响应或错误信息触发限流，正常数量 429 仍可展示', async () => {
  for (const error of [
    { structuredContent: { status: 1, data: [], count: { status: 429, info: 'private' } } },
    { structuredContent: { result: JSON.stringify({ status: 0, info: { code: 429, message: 'private' } }) } },
    { isError: true, structuredContent: { error: { code: 429, message: 'private' } } },
    { structuredContent: { error: { code: 429, message: 'private' } } },
  ]) {
    let calls = 0;
    const call = limitCalls(async () => {
      calls++;
      return decode(error);
    }, 0);
    for (let i = 0; i < 2; i++)
      await assert.rejects(
        call('get_bug', {}, signal),
        (e) => e instanceof Error && e.message.includes('429') && !e.message.includes('private'),
      );
    assert.equal(calls, 1);
  }
  const data = { status: 1, count: 429, data: [{ title: '429' }] };
  assert.deepEqual(decode({ structuredContent: data }), data);
});

test('跨午夜换年后迭代、进度、默认列表和内存缓存重取，旧扫描不能覆盖新日期', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 31, 23, 59, 59) });
  const { storage, db } = local();
  const { reader, flags, calls } = connect(storage);
  const day = calendar().today;
  await reader.list(input, signal);
  await reader.progress([id(11)], signal);
  await reader.detail(target, signal);
  await reader.comments({ ...target, page: 1 }, signal);
  calls.length = 0;
  flags.title = '跨年';
  flags.comment = '次日';
  t.mock.timers.tick(2000);
  const info = await reader.iterations(signal);
  assert.equal(info.start, '2026-10-01');
  assert.equal(info.end, '2027-02-28');
  assert.equal((await reader.list(input, signal)).items[0]?.title, '跨年0');
  await reader.progress([id(11)], signal);
  assert.ok(calls.includes('get_bug'));
  assert.equal((await reader.detail(target, signal)).title, '跨年0');
  assert.deepEqual((await reader.comments({ ...target, page: 1 }, signal)).comments[0]?.blocks, [
    { type: 'text', value: '次日' },
  ]);
  const stored = db.get('cache.cps.v1.story');
  await new SnapshotStore(storage, 'one').save('story', { updatedAt: Date.now(), rows: [] }, day);
  assert.equal(db.get('cache.cps.v1.story'), stored);
  const restored = connect(storage);
  await restored.reader.restore();
  assert.equal((await restored.reader.list(input, signal)).items[0]?.title, '跨年0');
  assert.deepEqual(restored.calls, []);
});
