import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decode, type ReadTool } from '../worker/mcp.ts';
import { TapdReader } from '../worker/tapd.ts';
import { calendar, related, searchOptions, type Raw } from '../worker/data.ts';
import { project, defaults, fallbackStatus, itemKey, type ListQuery } from '../shared/protocol.ts';

const person = '示例用户';

const workspace = project.id,
  base = 'https://www.tapd.cn',
  signal = new AbortController().signal;
const idOf = (n: number) => '11' + workspace + String(n).padStart(9, '0');
const id = idOf(1012481),
  iteration = idOf(500),
  second = idOf(501);
const input: ListQuery = {
  session: 'unused',
  workspace,
  kind: 'story',
  related: true,
  query: '',
  statuses: defaults.story,
  iteration: 'all',
  page: 1,
};
const { start, end, today } = calendar();
const dates = [
  { id: iteration, name: '跨月', startdate: start, enddate: end },
  { id: second, name: '一天', startdate: today, enddate: today },
];
const story = {
  id,
  name: '消息中心',
  status: 'in_progress',
  iteration_id: iteration,
  developer: person + ';',
  owner: '李明;周宁;',
  priority_label: 'High',
  description: '<p>验收</p>',
  creator: '测试',
  due: '2026-12-31',
};
const bug = {
  id,
  title: '页面加载问题',
  status: 'new',
  iteration_id: second,
  current_owner: '测试;',
  priority_label: 'urgent',
  severity: 'serious',
  reporter: '创建人',
  participator: '陈晓；示例用户',
  deadline: '2026-12-20',
};
function mock(override?: (name: string, options: Raw) => unknown, user = person) {
  const calls: { name: string; options: Raw }[] = [];
  const call: ReadTool = async (name, args) => {
    assert.equal(args.workspace_id, Number(workspace));
    const options = args.options as Raw;
    calls.push({ name, options });
    const custom = override?.(name, options);
    if (custom !== undefined) return custom;
    if (name === 'get_iterations') return { data: dates.map((Iteration) => ({ Iteration })) };
    if (name === 'get_workflows_status_map') return { data: fallbackStatus[options.system as 'bug' | 'story'] };
    if (name === 'get_workflows_last_steps')
      return {
        data:
          options.system === 'bug'
            ? { closed: '已关闭', rejected: '待讨论' }
            : options.workitem_type_id === idOf(10)
              ? { done: '已完成' }
              : { closed: '完成' },
      };
    if (name === 'get_stories_or_tasks')
      return { data: [{ Story: story }], count: { status: 1, data: { count: '1' } } };
    if (name === 'get_bug') return { data: [{ Bug: bug }], count: 1 };
    if (name === 'get_entity_attachments') return { data: [] };
    throw Error(name);
  };
  return { calls, reader: new TapdReader(call, base, undefined, user) };
}
test('FastMCP and legacy JSON envelopes preserve 19-digit IDs', () => {
  const raw = '{"status":1,"data":[{"id":' + id + '}]}';
  for (const reply of [
    { structuredContent: { result: raw } },
    { content: [{ type: 'text', text: raw }] },
    { content: [{ type: 'text', text: JSON.stringify(raw) }] },
    { structuredContent: { status: 1, data: [{ id }] } },
  ])
    assert.deepEqual(decode(reply), { status: 1, data: [{ id }] });
});

test('transport and TAPD errors are distinguished from empty results and never echoed', () => {
  for (const reply of [
    { isError: true, content: [{ type: 'text', text: '401 abc-private' }] },
    { structuredContent: { result: '{"status":0,"info":"abc-private","data":[]}' } },
    { content: [{ type: 'text', text: 'invalid response with abc-private' }] },
  ])
    assert.throws(
      () => decode(reply),
      (e) => e instanceof Error && !e.message.includes('abc-private'),
    );
  assert.deepEqual(decode({ structuredContent: { result: '{"status":1,"data":[]}' } }), { status: 1, data: [] });
});

test('local calendar crosses year and leap month, using strict TAPD ranges', () => {
  assert.deepEqual(calendar(new Date(2026, 11, 27)), {
    today: '2026-12-27',
    start: '2026-09-01',
    end: '2027-01-31',
    startdate: '<2027-02-01',
    enddate: '>2026-08-31',
  });
  assert.deepEqual(calendar(new Date(2024, 0, 31, 23, 59)), {
    today: '2024-01-31',
    start: '2023-10-01',
    end: '2024-02-29',
    startdate: '<2024-03-01',
    enddate: '>2023-09-30',
  });
});
test('window includes both boundary days, long overlaps, many current iterations and no invalid rows', async () => {
  const past = '1900-01-01',
    future = '3000-12-01';
  const { calls, reader } = mock((name) =>
    name === 'get_iterations'
      ? {
          data: [
            ...dates,
            ...[
              [past, start],
              [end, future],
              [past, future],
              [past, past],
              [future, future],
              [future, past],
              ['', end],
            ].map(([startdate, enddate], i) => ({ id: idOf(502 + i), startdate, enddate })),
            ...dates,
          ],
        }
      : undefined,
  );
  const [info, also] = await Promise.all([reader.iterations(signal), reader.iterations(signal)]);
  assert.deepEqual(info, also);
  assert.equal(info.iterations.length, 5);
  assert.equal(info.iterations.filter((i) => i.current).length, 3);
  assert.equal(calls.filter((c) => c.name === 'get_iterations').length, 1);
  assert.equal(calls[0]!.options.startdate, calendar().startdate);
  assert.equal(calls[0]!.options.enddate, calendar().enddate);
  await reader.iterations(signal, true);
  assert.equal(calls.filter((c) => c.name === 'get_iterations').length, 2);
});
test('all relationship roles match the complete person name only', () => {
  for (const kind of ['story', 'bug'] as const) {
    for (const k of kind === 'story'
      ? ['owner', 'developer', 'creator', 'cc', 'participator']
      : ['current_owner', 'de', 'reporter', 'cc', 'participator']) {
      assert.equal(related({ [k]: '乙；甲、 示例用户 ,丙;' }, kind, person), true);
      assert.equal(related({ [k]: '示例用户甲;乙示例用户' }, kind, person), false);
      assert.equal(related({ [k]: '乙；甲、 示例用户 ,丙;' }, kind, '其他用户'), false);
      assert.equal(related({ [k]: '' }, kind, ''), false);
    }
  }
});
test('工单默认关联随当前用户变化，未知身份只能查询全部人员', async () => {
  for (const kind of ['story', 'bug'] as const) {
    const mine = mock(undefined, person).reader;
    const other = mock(undefined, '其他用户').reader;
    assert.equal((await mine.list({ ...input, kind }, signal)).total, 1);
    assert.equal((await other.list({ ...input, kind }, signal)).total, 0);
    const unknown = mock(undefined, '').reader;
    await assert.rejects(unknown.list({ ...input, kind }, signal), /未能识别当前用户/);
    assert.equal((await unknown.list({ ...input, kind, related: false }, signal)).total, 1);
  }
});
test('fixed scope, translated fields, title search, detail and normal/mini project links', async () => {
  const { reader, calls } = mock();
  const page = await reader.list({ ...input, query: '消息' }, signal);
  const item = page.items[0]!;
  assert.equal(page.total, 1);
  assert.equal(page.hasMore, false);
  assert.equal(item.owner, '李明、周宁');
  assert.equal(item.status, '开发');
  assert.equal(item.priority, '高');
  assert.equal(item.iterationName, '跨月');
  assert.ok(!('description' in item));
  const options = calls.find((c) => c.name === 'get_stories_or_tasks')!.options;
  assert.equal(options.name, '%消息%');
  assert.equal(options.entity_type, 'stories');
  assert.equal(options.order, 'modified desc');
  assert.equal(options.status, 'new|in_progress');
  assert.ok(!String(options.fields).includes('description'));
  assert.ok(String(options.fields).includes('participator'));
  assert.deepEqual(String(options.iteration_id).split('|').sort(), [iteration, second]);
  const detail = await reader.detail(item, signal);
  assert.equal(detail.description, '验收');
  assert.equal(detail.link, base + '/' + workspace + '/prong/stories/view/' + id);
  const mini = mock((name) =>
    name === 'get_stories_or_tasks'
      ? { url_template: 'https://invalid.example/tapd_fe/t/index/anything', data: [story] }
      : undefined,
  );
  assert.equal(
    (await mini.reader.detail(item, signal)).link,
    base + '/tapd_fe/t/index/' + workspace + '?workitemId=' + id,
  );
  const detailLink = base + '/tapd_fe/' + workspace;
  for (const q of [id, '#1012481', detail.link, mini.reader.link(item), detailLink + '/story/detail/' + id + '?from=list'])
    assert.deepEqual(searchOptions(q, 'story'), { id });
  assert.deepEqual(searchOptions(detailLink + '/bug/detail/' + id + '/#comment', 'bug'), { id });
  assert.throws(() => searchOptions(detailLink + '/bug/detail/1199999999000000011', 'bug'), /仅支持/);
  for (const q of ['1199999999000000011', base + '/12345678/prong/stories/view/' + id])
    assert.throws(() => searchOptions(q, 'story'), /仅支持/);
});
test('bug defaults, independent workflow, detail and identifiers', async () => {
  const { reader, calls } = mock();
  const r = await reader.list({ ...input, kind: 'bug', statuses: defaults.bug, query: '加载' }, signal);
  const item = r.items[0]!;
  assert.equal(r.total, 1);
  assert.equal(item.status, '新');
  assert.equal(item.owner, '测试');
  assert.equal(item.priority, '紧急');
  const options = calls.find((c) => c.name === 'get_bug')!.options;
  assert.equal(options.title, '%加载%');
  assert.equal(options.status, 'new|in_progress|reopened');
  assert.equal(options.entity_type, undefined);
  const d = await reader.detail(item, signal);
  assert.equal(d.creator, '创建人');
  assert.equal(d.due, '2026-12-20');
  assert.equal(d.severity, '严重');
  assert.equal(d.link, base + '/' + workspace + '/bugtrace/bugs/view/' + id);
  assert.notEqual(itemKey(d), itemKey({ ...d, kind: 'story' }));
});
test('no default request for unplanned work, invalid selections or empty windows', async () => {
  const { reader, calls } = mock((n) =>
    n === 'get_iterations'
      ? { data: [] }
      : n === 'get_stories_or_tasks'
        ? { data: [{ ...story, iteration_id: '0' }] }
        : undefined,
  );
  for (const choice of ['all', idOf(888)])
    assert.equal((await reader.list({ ...input, iteration: choice }, signal)).total, 0);
  assert.ok(!calls.some((c) => c.name === 'get_stories_or_tasks'));
  const page = await reader.list({ ...input, iteration: '0' }, signal);
  assert.equal(page.items[0]?.iterationName, '待规划');
  assert.equal(calls.at(-1)!.options.iteration_id, '0');
});
test('paged scan deduplicates, checks filters locally and resumes large personal backlogs', async () => {
  const many = Array.from({ length: 632 }, (_, i) => ({
    ...story,
    id: idOf(i + 1),
    iteration_id: '0',
    developer: i % 2 ? '' : person,
    cc: i % 2 ? '' : person,
  }));
  many[100] = many[98]!;
  many[102] = { ...many[102]!, status: 'closed' };
  many[104] = { ...many[104]!, iteration_id: second };
  const { reader, calls } = mock((n, o) =>
    n === 'get_stories_or_tasks'
      ? { data: many.slice((Number(o.page) - 1) * 100, Number(o.page) * 100), count: many.length }
      : undefined,
  );
  const q = { ...input, iteration: '0' };
  const first = await reader.list(q, signal);
  assert.equal(first.scanning, true);
  assert.equal(first.total, null);
  assert.equal(first.items.length, 20);
  const p = await reader.list(q, signal);
  assert.equal(p.scanning, false);
  assert.equal(p.total, 313);
  assert.ok(p.hasMore);
  const two = await reader.list({ ...q, page: 2 }, signal);
  assert.equal(new Set([...p.items, ...two.items].map(itemKey)).size, 40);
  assert.equal(calls.filter((c) => c.name === 'get_stories_or_tasks').length, 7);
  const last = await reader.list({ ...q, page: 16 }, signal);
  assert.equal(last.items.length, 13);
  assert.equal(last.hasMore, false);
  const all = await reader.list({ ...q, related: false, statuses: [] }, signal);
  assert.equal(all.items.length, 20);
  assert.equal(calls.at(-1)!.options.status, undefined);
});
test('progress follows each story type and bug end statuses and ignores every list filter', async () => {
  const { reader, calls } = mock((name, o) => {
    if (name === 'get_stories_or_tasks' && o.order === 'id asc')
      return {
        data: [
          { ...story, status: 'closed' },
          { ...story, id: idOf(3), status: 'done', workitem_type_id: idOf(10), developer: '' },
          { ...story, id: idOf(4), status: 'done' },
          { ...story, id: idOf(4) },
          { ...story, id: idOf(5), iteration_id: '0' },
        ],
      };
    if (name === 'get_bug')
      return {
        data: [
          { ...bug, status: 'rejected', iteration_id: iteration },
          { ...bug, id: idOf(6), status: 'closed' },
          { ...bug, id: idOf(7) },
        ],
      };
    return undefined;
  });
  await reader.list(input, signal);
  const ids = [iteration, second, iteration, '0', idOf(2)];
  const actual = await reader.progress(ids, signal);
  assert.deepEqual(actual, { [iteration]: { total: 4, done: 3 }, [second]: { total: 2, done: 1 } });
  const n = calls.length;
  await reader.progress([iteration], signal);
  assert.equal(calls.length, n);
  for (const c of calls.filter((c) => c.options.order === 'id asc')) {
    assert.equal(c.options.status, undefined);
    assert.equal(c.options.owner, undefined);
    assert.equal(c.options.iteration_id, [iteration, second].join('|'));
  }
  reader.invalidate();
  await reader.progress([iteration], signal);
  assert.ok(calls.length > n);
});
test('repeated pages, count errors, malformed IDs and cross-project responses fail closed', async () => {
  for (const payload of [
    { data: Array(100).fill(story), count: 200 },
    { data: [], count: { status: 0 } },
    { data: [{ ...story, id: Number(id) }] },
    { data: [{ ...story, workspace_id: '12345678' }] },
  ]) {
    const { reader } = mock((n) => (n === 'get_stories_or_tasks' ? payload : undefined));
    await assert.rejects(reader.list(input, signal));
  }
  const { reader } = mock((n) => {
    if (n === 'get_workflows_status_map') throw Error('missing');
  });
  assert.equal((await reader.list(input, signal)).items[0]?.status, '开发');
  await assert.rejects(reader.detail({ ...input, id: idOf(15) }, signal), /未找到/);
});
