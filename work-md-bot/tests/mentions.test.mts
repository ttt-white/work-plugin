import assert from 'node:assert/strict';
import test from 'node:test';
import {
  conversationLabel,
  editBotDraft,
  insertMention,
  mentionAt,
  mentionChoices,
  mentionSessions,
  sessionExcerpts,
  trimBotDraft,
  withNamedProfiles,
  type BotDraft,
} from '../ui/bot-mentions.ts';
import { archivedIds, resolveArchive } from '../ui/session-archive.ts';
import type { BotProfile, SessionRecord } from '../ui/contracts.ts';

const projects = [{ path: '/alpha' }, { path: '/beta' }];
const profile: BotProfile = {
  id: 'one',
  name: '审查助手',
  avatar: '',
  role: '核对',
  disabled: false,
  agent: 'pi',
  model: 'demo',
  effort: '',
  revision: 1,
};
function row(id: string, projectPath = '/alpha', updatedAt = 1, title = '核对依赖'): SessionRecord {
  return {
    id,
    agent: id.startsWith('live:') ? 'codex' : id.split(':')[0]!,
    model: 'demo',
    title,
    firstPrompt: title,
    preview: '已通过',
    previewRole: 'assistant',
    messages: [
      { role: 'user', text: '日志内容 —— From DM · 测试用户' },
      { role: 'assistant', text: '已通过' },
    ],
    messageCount: 2,
    projectName: projectPath.slice(1),
    projectPath,
    filePath: '/logs/path',
    createdAt: 1,
    updatedAt,
  };
}

test('仅从全部已登记的项目挑选未归档会话，过滤优先于去重、排序和搜索', () => {
  const history = [
    row('codex:same', '/outside', 10, '外部副本'),
    row('codex:same'),
    row('pi:archived'),
    row('claude:b', '/beta', 3),
    row('antigravity:one', '/alpha', 2),
    row('codex:orphan', ''),
    row('codex:other', '/alpha-other'),
    row('codex:sub', '/alpha/sub'),
    row('bot:dm'),
    row('live:closed'),
    { ...row('pi:empty'), messages: [] },
  ];
  const archived = new Set(['pi:archived']);
  const sessions = mentionSessions(history, new Map(), archived, projects);
  assert.deepEqual([...sessions.keys()], ['claude:b', 'antigravity:one', 'codex:same']);
  const choices = mentionChoices([], [], sessions);
  assert.deepEqual(
    choices.map((c) => c.detail),
    ['beta', 'alpha', 'alpha'],
  );
  assert.ok(choices.every((c) => c.name === '核对依赖' && c.searchText === '核对依赖'));
  assert.equal(mentionSessions(history, new Map(), archived, []).size, 0);
  const draft = insertMention({ body: '@', mentions: [] }, { start: 0, end: 1, query: '' }, choices[0]!).draft;
  assert.deepEqual(sessionExcerpts(draft.mentions, sessions), [
    {
      id: 'claude:b',
      agent: 'claude',
      title: '核对依赖',
      projectPath: '/beta',
      messages: [
        { role: 'user', text: '日志内容' },
        { role: 'assistant', text: '已通过' },
      ],
    },
  ]);
  for (const changed of [
    mentionSessions(history, new Map(), archived, projects.slice(0, 1)),
    mentionSessions(history, new Map(), new Set(['claude:b']), projects),
    mentionSessions([row('claude:b', '/beta', 4, '已更新')], new Map(), archived, projects),
  ]) {
    assert.throws(() => sessionExcerpts(draft.mentions, changed), /重新选择/);
  }
});

test('临时会话转为持久 ID 后跟随归档，复用同一窗格的 /new 不会继承选择', () => {
  const record = row('live:tab', '/beta', 2);
  const local = JSON.stringify(['tab', 'first']);
  const initial = new Map([[record.id, { local, source: null }]]);
  const sessions = mentionSessions([record], initial, new Set(), projects);
  const mention = { kind: 'conversation', id: 'live:' + local, label: '对话「核对依赖」', start: 0 };
  assert.equal(sessionExcerpts([mention], sessions)[0]!.id, mention.id);
  const source = 'codex:provider';
  const known = new Map([[record.id, { local, source }]]);
  const records = [record, row(source, '/beta')];
  const ready = mentionSessions(records, known, new Set(), projects);
  assert.deepEqual([...ready.keys()], [source]);
  assert.equal(ready.get(source)?.record, record);
  const hidden = resolveArchive({ [local]: local }, known);
  assert.equal(mentionSessions(records, known, archivedIds(hidden, known), projects).size, 0);
  const fresh = new Map([[record.id, { local: 'second', source: null }]]);
  const next = mentionSessions(records, fresh, archivedIds(hidden, fresh), projects);
  assert.deepEqual([...next.keys()], ['live:second']);
  assert.throws(() => sessionExcerpts([mention], next), /重新选择/);
});

test('正文提及使用 UTF-16 光标，替换相同文字会解除绑定，纯文本不会猜测对话', () => {
  const choice = mentionChoices([], [], mentionSessions([row('pi:x')], new Map(), new Set(), projects))[0]!;
  const draft: BotDraft = { body: '  📎请看＠核', mentions: [] };
  const found = mentionAt(draft, draft.body.length)!;
  assert.equal(found.query, '核');
  const added = insertMention(draft, found, choice).draft;
  const trimmed = trimBotDraft(added);
  const ref = trimmed.mentions[0]!;
  assert.equal(ref.start, '📎请看'.length);
  assert.equal(editBotDraft(trimmed, '👋' + trimmed.body, 2).mentions[0]?.start, ref.start + 2);
  assert.deepEqual(
    editBotDraft(trimmed, trimmed.body, trimmed.body.length, { start: ref.start, end: trimmed.body.length }).mentions,
    [],
  );
  assert.deepEqual(editBotDraft(trimmed, trimmed.body.slice(0, -1)).mentions, []);
  assert.deepEqual(withNamedProfiles({ body: trimmed.body, mentions: [] }, [profile]).mentions, []);
  assert.equal(withNamedProfiles({ body: '你好@审查助手', mentions: [] }, [profile]).mentions[0]?.id, profile.id);
  assert.equal(mentionAt({ body: 'me@example', mentions: [] }, 10), undefined);
  assert.equal(conversationLabel('核对依赖 —— From DM · 签名'), '核对依赖');
  assert.equal(conversationLabel('📎'.repeat(30)), '📎'.repeat(25) + '…');
});
