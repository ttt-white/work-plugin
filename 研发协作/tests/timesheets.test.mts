import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Timesheets } from '../worker/timesheets.ts';
import { TapdReader } from '../worker/tapd.ts';
import type { Method, Tool } from '../worker/mcp.ts';
import type { Raw } from '../worker/data.ts';
import { project, type Kind, type TimesheetSubmission } from '../shared/protocol.ts';
import { todayDate, validSpentDate, validTimeSpent } from '../shared/timesheets.ts';
import { row } from './fixture.mts';

const signal = new AbortController().signal;
const item = row('story', 0);
const record = (extra: Raw = {}): Raw => ({ id: '1168905005001045546', workspace_id: project.id, entity_type: 'story', entity_id: item.id, owner: '示例用户', spentdate: '2026-12-18', timespent: '1', memo: '实现筛选', modified: '2026-12-18 10:00:00', ...extra });
let sequence = 0;
const submission = (extra: Partial<TimesheetSubmission> = {}): TimesheetSubmission => ({ ...item, session: crypto.randomUUID(), owner: '示例用户', date: '2026-12-18', duration: '1.5', memo: '排查并修复\n补充测试', confirm: true, submissionId: (++sequence).toString(16).padStart(32, '0'), ...extra });
function service(initial: Raw[] = [], user = '示例用户') {
  const records = [...initial];
  const calls: { name: Method; args: Record<string, unknown> }[] = [];
  const unavailable = new Set<Method>();
  const options = { deny: false, timeout: false, ignoreWrite: false, readFailure: false, missingIssue: false, invalidMembers: false, afterWriteReadFailure: false, beforeWrite: undefined as (() => Promise<void>) | undefined };
  let wrote = false;
  const call: Tool = async (name, args) => {
    calls.push({ name, args });
    assert.equal(args.workspace_id, 68905005);
    const opts = args.options as Raw;
    if (name === 'get_stories_or_tasks' || name === 'get_bug') return { data: options.missingIssue ? [] : [{ id: item.id, workspace_id: project.id }] };
    if (name === 'get_workspace_users') return { data: options.invalidMembers ? [] : [{ WorkspaceUser: { user: '示例用户' } }, { WorkspaceUser: { user: '陈晓' } }] };
    if (name === 'get_timesheets') {
      if (options.readFailure || (wrote && options.afterWriteReadFailure)) throw Error('403 secret');
      return { data: records.filter((r) => (!opts.owner || r.owner === opts.owner) && (!opts.spentdate || r.spentdate === opts.spentdate)).map((r) => ({ Timesheet: r })) };
    }
    if (name === 'add_timesheets' || name === 'update_timesheets') {
      await options.beforeWrite?.();
      if (options.deny) throw Error('403 secret credential');
      wrote = true;
      if (!options.ignoreWrite) {
        if (name === 'add_timesheets') records.push(record({ ...opts, id: '1168905005001045547' }));
        else { const current = records.find((r) => r.id === opts.id)!; Object.assign(current, opts, { modified: '2026-12-18 11:00:00' }); }
      }
      if (options.timeout) throw Error('timeout secret credential');
      return { data: { Timesheet: records.at(-1) } };
    }
    throw Error('unexpected ' + name);
  };
  const reader = new TapdReader(call, 'https://www.tapd.cn', undefined, user);
  return { sheets: new Timesheets(reader, call, (name) => !unavailable.has(name)), records, calls, options, unavailable, writes: () => calls.filter((c) => c.name === 'add_timesheets' || c.name === 'update_timesheets') };
}

test('日期按本地生成，严格校验真实日期和正数时长', () => {
  assert.equal(todayDate(new Date(2026, 11, 30, 23)), '2026-12-30');
  for (const date of ['2024-02-29', '2026-12-30']) assert.ok(validSpentDate(date));
  for (const date of ['2026-02-29', '2026-13-01', '2026-04-31', '2026-1-01', '']) assert.ok(!validSpentDate(date), date);
  for (const duration of ['1', '0.25', '1.50']) assert.ok(validTimeSpent(duration));
  for (const duration of ['0', '-1', 'NaN', 'Infinity', '1e2', '1,5', '']) assert.ok(!validTimeSpent(duration), duration);
});
test('花费登记人使用当前用户，不在成员中或未知身份时保留空选择', async () => {
  for (const user of ['示例用户', '陈晓', '不在项目中', '']) {
    const form = await service([], user).sheets.form(item, signal);
    assert.equal(form.defaultOwner, ['示例用户', '陈晓'].includes(user) ? user : '');
  }
});

test('花费只查询当前工单和所选日期，完整保留小数、备注和修改时间，拒绝越界记录', async () => {
  const s = service([record({ timespent: 1.5, memo: null })]);
  const page = await s.sheets.list({ ...submission(), page: 1 }, signal);
  assert.deepEqual(page.records[0], { id: '1168905005001045546', owner: '示例用户', date: '2026-12-18', duration: '1.5', memo: '', modified: '2026-12-18 10:00:00' });
  const opts = s.calls[0]!.args.options as Raw;
  assert.equal(opts.entity_type, 'story'); assert.equal(opts.entity_id, item.id);
  assert.equal(opts.include_parent_story_timesheet, 0); assert.equal(opts.is_delete, 0);
  assert.equal(opts.spentdate, '2026-12-18'); assert.equal(opts.owner, '示例用户');
  for (const invalid of [{ workspace_id: '12345678' }, { entity_id: row('story', 1).id }, { entity_type: 'bug' }, { id: '123' }, { spentdate: '2026-02-30' }]) {
    const bad = service([record(invalid)]);
    await assert.rejects(bad.sheets.list({ ...item, session: '', page: 1 }, signal), /项目|工单|数据/);
  }
});

test('新增花费先核对工单、成员和当天记录，只提交日期、时长、备注，并回读核实', async () => {
  for (const kind of ['story', 'bug'] as Kind[]) {
    const s = service();
    const input = submission({ kind });
    const result = await s.sheets.submit(input, signal);
    assert.equal(result.status, 'saved');
    assert.deepEqual(s.writes(), [{ name: 'add_timesheets', args: { workspace_id: 68905005, options: { entity_type: kind, entity_id: item.id, owner: '示例用户', spentdate: input.date, timespent: '1.5', memo: input.memo } } }]);
    assert.equal(s.calls.filter((c) => c.name === 'get_timesheets').length, 2);
    await assert.rejects(s.sheets.submit(input, signal), /已处理/);
    assert.equal(s.writes().length, 1);
  }
});

test('同人员同日期已有花费时先返回冲突，显式确认后只更新原记录，并检测并发修改', async () => {
  const s = service([record()]);
  const first = await s.sheets.submit(submission(), signal);
  assert.equal(first.status, 'conflict'); assert.equal(s.writes().length, 0);
  assert.ok(first.status === 'conflict');
  const original = first.record;
  s.records[0]!.modified = '2026-12-18 10:30:00';
  const stale = await s.sheets.submit(submission({ record: { id: original.id, modified: original.modified } }), signal);
  assert.equal(stale.status, 'conflict'); assert.equal(s.writes().length, 0);
  const saved = await s.sheets.submit(submission({ record: { id: original.id, modified: String(s.records[0]!.modified) } }), signal);
  assert.equal(saved.status, 'saved');
  assert.deepEqual(s.writes()[0], { name: 'update_timesheets', args: { workspace_id: 68905005, options: { id: original.id, timespent: '1.5', memo: '排查并修复\n补充测试' } } });
});

test('缺少工具、人员、工单、有效输入或原记录时均不写入，重复历史记录不会被覆盖', async () => {
  for (const setup of [
    (s: ReturnType<typeof service>) => { s.options.missingIssue = true; },
    (s: ReturnType<typeof service>) => { s.options.invalidMembers = true; },
    (s: ReturnType<typeof service>) => { s.unavailable.add('add_timesheets'); },
    (s: ReturnType<typeof service>) => { s.options.readFailure = true; },
    (s: ReturnType<typeof service>) => { s.records.push(record(), record({ id: '1168905005001045547' })); },
  ]) {
    const s = service(); setup(s);
    assert.equal((await s.sheets.submit(submission(), signal)).status, 'failed');
    assert.equal(s.writes().length, 0);
  }
  for (const patch of [{ date: '2026-02-30' }, { duration: '-1' }, { memo: 'x'.repeat(1001) }, { confirm: false }, { workspace: '123' }]) {
    const s = service();
    await assert.rejects(s.sheets.submit({ ...submission(), ...patch } as TimesheetSubmission, signal), /有效/);
    assert.equal(s.calls.length, 0);
  }
});

test('权限拒绝和未知结果保留草稿且不重发，丢失回执时以回读结果为准', async () => {
  for (const [patch, expected] of [[{ deny: true }, 'failed'], [{ timeout: true }, 'saved'], [{ ignoreWrite: true }, 'unknown'], [{ afterWriteReadFailure: true }, 'unknown']] as const) {
    const s = service(); Object.assign(s.options, patch);
    const input = submission(); const result = await s.sheets.submit(input, signal);
    assert.equal(result.status, expected); assert.equal(s.writes().length, 1);
    assert.doesNotMatch(JSON.stringify(result), /secret|credential/);
    assert.equal(input.duration, '1.5'); assert.equal(input.memo, '排查并修复\n补充测试');
  }
});

test('同时提交同一天花费只发起一次写入，只读连接仍能查看记录', async () => {
  const s = service(); const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  s.options.beforeWrite = async () => { entered.resolve(); await release.promise; };
  const saving = s.sheets.submit(submission(), signal); await entered.promise;
  await assert.rejects(s.sheets.submit(submission(), signal), /正在提交/);
  release.resolve(); assert.equal((await saving).status, 'saved'); assert.equal(s.writes().length, 1);
  s.unavailable.add('add_timesheets'); s.unavailable.add('update_timesheets');
  const form = await s.sheets.form(item, signal);
  assert.equal(form.create, false); assert.equal(form.update, false); assert.match(form.disabledReason, /查看已有记录/);
  assert.equal((await s.sheets.list({ ...submission(), page: 1 }, signal)).records.length, 1);
});
