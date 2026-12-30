import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyFollowLine,
  clipFollowName,
  groupBotNotices,
  groupFollowRuns,
  localMinute,
  parseFollowLine,
} from '../ui/bot-follow.ts';
import { ambiguousConversation, bindConversation, mentionSessions, sessionExcerpts } from '../ui/bot-mentions.ts';
import type { SessionRecord } from '../ui/contracts.ts';
import { prependHistory, refreshHistory } from '../ui/bot-history.ts';
import type { BotConversation, BotFollowRun, BotInboxEntry, BotMessage } from '../ui/contracts.ts';
import { groupBotInbox, inboxMatches, inboxTime, nextInboxMorning } from '../ui/bot-inbox.ts';

const now = new Date(2026, 11, 31, 9, 30);
test('话题跟进逐项识别常用中文时间，已手工修改的字段不覆盖', () => {
  const weekly = parseFollowLine('请帮我每周一上午 10 点整理上周的周报', now)!;
  assert.deepEqual(weekly, { rule: '0 10 * * 1', name: '整理上周的周报', prompt: '整理上周的周报', once: '' });
  const draft = { name: '手改计划', prompt: '我只看摘要', rule: 'once', once: '2027-02-10T12:00' };
  assert.deepEqual(applyFollowLine(draft, weekly, new Set(['prompt', 'name'])), { ...draft, rule: weekly.rule, once: '' });
  assert.deepEqual(applyFollowLine(draft, weekly, new Set(['rule', 'once'])), {
    ...draft,
    name: weekly.name,
    prompt: weekly.prompt,
  });
  assert.equal(parseFollowLine('每个工作日下午两点半 检查')?.rule, '30 14 * * 1-5');
  assert.equal(parseFollowLine('每周天晚上八点十五分，对账')?.rule, '15 20 * * 0');
  assert.equal(parseFollowLine('每天凌晨十二点 查日志')?.rule, '0 0 * * *');
  assert.equal(parseFollowLine('工作日中午十一点查收')?.rule, '0 11 * * 1-5');
  assert.equal(parseFollowLine('每半小时')?.rule, '*/30 * * * *');
  assert.equal(parseFollowLine('每隔 15 分钟更新')?.rule, '*/15 * * * *');
  assert.equal(parseFollowLine('每小时请帮我检查')?.prompt, '检查');
  assert.deepEqual(parseFollowLine('明天早上 09:05 看计划', now), {
    name: '看计划',
    prompt: '看计划',
    rule: 'once',
    once: '2027-01-01T09:05',
  });
  assert.equal(localMinute(now), '2026-12-31T09:30');
  assert.equal(parseFollowLine('后天 18：20 做总结', now)?.once, '2027-01-02T18:20');
  assert.equal(clipFollowName('   ' + '🍋'.repeat(19) + 'A🪴' + '  '), '🍋'.repeat(19) + 'A');
  assert.equal(clipFollowName('请\n  复查', '请 复查'.length), '请 复查');
});
test('不能将无效、已过期或无法正确表达的间隔默认排期', () => {
  for (const input of [
    '每周一 35:30',
    '每周一上午 13 点',
    '今天 8:00 记录',
    '明天 08:60',
    '每天一点六十分',
    '每天二三点',
    '每天零十点',
    '每天十十点',
    '每隔5分钟',
    '每隔19分钟',
    '每隔90分钟',
    '2月31日',
    '过两天帮我查查',
    '每周二上午 08:123',
  ])
    assert.equal(parseFollowLine(input, now), undefined, input);
});

test('跟进按单个计划最近 30 条合并，已回传的成功项和话题消息隔开相邻错误', () => {
  const run = (at: number, status = 'failed', posted = false): BotFollowRun => ({ id: 'r' + at, createdAt: at, status, posted });
  const rows = [
    run(9),
    run(8),
    run(7, 'completed', true),
    run(6),
    run(5),
    run(4, 'running'),
    run(3, 'running'),
    run(2, 'completed'),
    run(1),
  ];
  const groups = groupFollowRuns(rows, [5.5]);
  assert.deepEqual(
    groups.map((g) => g.head.id),
    ['r9', 'r6', 'r5', 'r4', 'r3', 'r2', 'r1'],
  );
  assert.deepEqual(groups[0]?.older, [rows[1]]);
  assert.deepEqual(
    groups.filter((g) => g.retry).map((g) => g.head.id),
    ['r9'],
  );
  assert.equal(
    groupFollowRuns(rows.slice(2), []).some((g) => g.retry),
    false,
  );
  assert.equal(
    groupFollowRuns(
      Array.from({ length: 45 }, (_, i) => run(50 - i)),
      [],
    )[0]?.older.length,
    29,
  );
  const notice = (topicId: string, title: string) => ({ kind: 'stall', topicId, title }) as BotInboxEntry;
  assert.deepEqual(
    groupBotNotices([notice('t1', '待回复'), notice('t1', '待回复'), notice('t2', '待回复'), notice('t1', '待回复')]).map(
      (g) => g.count,
    ),
    [2, 1, 1],
  );
});
test('已有消息原位更新答复、版本和状态，保留翻页游标且忽略过期回包', () => {
  const msg = (seq: number, data: Partial<BotMessage> = {}): BotMessage => ({
    seq,
    body: '正文',
    createdAt: seq,
    role: 'bot',
    link: '',
    ...data,
  });
  const card = (revision: number) => msg(42, { card: { revision, state: 'open', spec: { kind: 'collect', title: '排期' } } });
  const history = { messages: [msg(6), card(1), msg(45, { context: { wants: '确认？' } })], more: false };
  const latest = { messages: [card(2), msg(45, { context: { wants: '确认？', answered: true } })], more: true };
  const merged = refreshHistory(history, latest);
  assert.equal(merged.more, false);
  assert.deepEqual(merged.messages, [msg(6), ...latest.messages]);
  assert.equal(refreshHistory(merged, history), merged);
  assert.equal(prependHistory(merged, 42, latest), merged);
  const fresh = { messages: [msg(51), msg(60)], more: true };
  assert.equal(refreshHistory(merged, fresh), fresh);
  assert.deepEqual(prependHistory(fresh, 51, merged).messages, [...merged.messages, ...fresh.messages]);
});

test('同名标题在用户明确选择前只作为普通文字，候选最多六条且不跨项目读取', () => {
  const records = Array.from(
    { length: 8 },
    (_, i) =>
      ({
        id: 'pi:' + i,
        agent: 'pi',
        title: '核对依赖',
        projectPath: '/p',
        updatedAt: i,
        messages: [{ role: 'user', text: '摘录 ' + i }],
      }) as SessionRecord,
  );
  const sessions = mentionSessions(records, new Map(), new Set(), [{ path: '/p' }]);
  const draft = { body: '👋 @对话「核对依赖」 请说明进度', mentions: [] };
  const duplicate = ambiguousConversation(draft, sessions)!;
  assert.equal(duplicate.start, 3);
  assert.equal(duplicate.options.length, 6);
  assert.deepEqual(sessionExcerpts(draft.mentions, sessions), []);
  assert.throws(() => bindConversation(draft, sessions, 3, 'pi:missing'));
  const bound = bindConversation(draft, sessions, 3, 'pi:6');
  assert.equal(ambiguousConversation(bound, sessions), undefined);
  assert.equal(bound.body, draft.body);
  assert.equal(sessionExcerpts(bound.mentions, sessions)[0]?.messages[0]?.text, '摘录 6');
  assert.throws(
    () =>
      sessionExcerpts(
        ['pi:7', 'pi:6', 'pi:5', 'pi:4'].map((id) => ({ ...bound.mentions[0]!, id })),
        sessions,
      ),
    /3 个不同/,
  );
});

function inboxEntry(seq: number, kind: string, status: string, patch: Partial<BotInboxEntry> = {}): BotInboxEntry {
  return {
    topicId: 'release',
    profileId: 'work',
    title: '发布检查',
    body: '**测试** 结果',
    createdAt: seq,
    archived: false,
    pending: true,
    seq,
    kind,
    status,
    ...patch,
  };
}
function inboxTopic(id: string, status: string): BotConversation {
  return {
    id,
    kind: 'topic',
    title: '发布检查',
    profileId: 'work',
    preview: '稍后提交',
    status,
    updatedAt: 1,
    unread: 0,
    scope: { workspacePath: '', projectPath: '', branch: '', identity: '' },
  };
}

test('收件箱按提问分别计数，合并同一草稿的引用，延后和归档不影响其他交付', () => {
  const { groups, deadline, total } = groupBotInbox(
    [
      inboxEntry(7, 'proposal', 'draft', { topicId: 'dm_work', link: 'draft', archived: true }),
      inboxEntry(6, 'proposal', 'draft', { topicId: 'draft' }),
      inboxEntry(5, 'report', 'asking', { wants: '是否发布？', snoozedUntil: 50 }),
      inboxEntry(4, 'report', 'asking', { wants: '需要先验收吗？' }),
      inboxEntry(3, 'attention', 'waiting', { topicId: 'approval', snoozedUntil: 30 }),
      inboxEntry(2, 'question', 'open', { deadline: 22 }),
      inboxEntry(1, 'notice', '', { pending: false }),
    ],
    [
      inboxTopic('release', 'asking'),
      inboxTopic('draft', 'draft'),
      inboxTopic('approval', 'waiting'),
      inboxTopic('live', 'running'),
    ],
  );
  assert.deepEqual(
    groups.current.map((row) => row.entry?.seq),
    [6, 5, 4, 3, 2, 1],
  );
  assert.deepEqual(
    groups.archived.map((row) => row.entry?.seq),
    [7],
  );
  assert.deepEqual(
    groups.pending.map((row) => row.entry?.seq),
    [4, 2],
  );
  assert.deepEqual(
    groups.snoozed.map((row) => row.entry?.seq),
    [3, 5],
  );
  assert.deepEqual(
    groups.running.map((row) => row.topicId),
    ['live'],
  );
  assert.equal(total, 5);
  assert.equal(deadline, 22);
  const row = groups.pending[0]!;
  assert.equal(row.title, '需要先验收吗？');
  assert.equal(row.preview, '测试 结果');
  for (const term of ['测试', '发布检查', 'work', '先验收', '等你回复', '交付'])
    assert.equal(inboxMatches(row, term, 'Work Bot'), true, term);
  assert.equal(inboxMatches(row, '找不到', 'Work Bot'), false);
});

test('旧交付处于失败或归档状态不会遮住话题里其他等待中的请求', () => {
  const { groups } = groupBotInbox(
    [
      inboxEntry(9, 'report', 'failed', { archived: true }),
      inboxEntry(8, 'report', 'asking', { topicId: 'another', archived: true }),
    ],
    [inboxTopic('release', 'waiting'), inboxTopic('another', 'asking')],
  );
  assert.deepEqual(
    groups.pending.map((row) => row.topicId),
    ['release'],
  );
});

test('收件箱按本地日历识别跨年昨天，明早延后到次日九点整', () => {
  const current = new Date(2027, 0, 1, 0, 1, 10);
  assert.equal(inboxTime(new Date(2026, 11, 31, 0, 30).getTime(), current), '昨天');
  assert.match(inboxTime(new Date(2026, 11, 30, 23, 59).getTime(), current), /2026/);
  assert.equal(nextInboxMorning(new Date(2026, 11, 31, 23, 59, 59, 999)), new Date(2027, 0, 1, 9).getTime());
});
