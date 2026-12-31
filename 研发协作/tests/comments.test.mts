import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TapdReader } from '../worker/tapd.ts';
import { project, type Kind } from '../shared/protocol.ts';
import { taskText } from '../ui/task.ts';
import { row } from './fixture.mts';
const item = row('story', 0),
  signal = new AbortController().signal;
const web = 'https://www.tapd.cn';
const comment = {
  id: '1168905005000000101',
  workspace_id: project.id,
  entry_id: item.id,
  entry_type: 'stories',
  author: '模拟用户',
  created: '2026-12-27 10:10:11',
  description:
    '<p>第一段</p><img src="/tfl/captures/2026-12/tapd_68905005_x.png?signature=private" alt="评论截图"><p>第二段</p><script>hidden</script>',
};
test('comments request exactly the current issue, distinguish workflow remarks, hide media URLs and preserve text order', async () => {
  for (const kind of ['story', 'bug'] as const) {
    const reader = new TapdReader(async (name, args) => {
      assert.equal(name, 'get_comments');
      assert.deepEqual(args, {
        workspace_id: 68905005,
        options: {
          entry_id: item.id,
          entry_type: kind === 'story' ? 'stories' : 'bug|bug_remark',
          fields: 'id,workspace_id,entry_id,entry_type,author,created,description',
          order: 'created desc',
          page: 2,
          limit: 30,
        },
      });
      return {
        data: Array.from({ length: 30 }, (_, i) => ({
          Comment: {
            ...comment,
            entry_type: kind === 'story' ? 'stories' : i ? 'bug' : 'bug_remark',
            id: String(BigInt(comment.id) + BigInt(i)),
          },
        })),
      };
    }, web);
    const page = await reader.comments({ ...item, kind, page: 4 }, signal);
    assert.equal(page.comments.length, 10);
    assert.ok(page.hasMore);
    const [first, second] = page.comments;
    assert.equal(first?.remark, kind === 'bug');
    assert.equal(second?.remark, false);
    assert.equal(first?.created, comment.created);
    assert.equal(first?.author, comment.author);
    assert.deepEqual(
      first?.blocks.map((b) => (b.type === 'text' ? b.value : b.alt)),
      ['第一段', '评论截图', '第二段'],
    );
    const b = first?.blocks[1];
    assert.ok(b?.type === 'image' && b.key);
    await assert.rejects(reader.media.part({ ...row(kind, 1), key: b.key, offset: 0 }, signal), /图片引用已失效/);
    assert.doesNotMatch(JSON.stringify(page), /signature|private|tfl|hidden/);
  }
});
test('empty, inaccessible and invalid comments are distinct and foreign data never enters the thread', async () => {
  const request = (data: unknown, kind: Kind = 'story') =>
    new TapdReader(async () => ({ data }), web).comments({ ...item, kind, page: 1 }, signal);
  const empty = await request([]);
  assert.ok(empty.updatedAt);
  assert.deepEqual(empty.comments, []);
  assert.equal(empty.hasMore, false);
  await assert.rejects(request(null), /权限/);
  for (const invalid of [
    { workspace_id: '12345678' },
    { workspace_id: undefined },
    { entry_id: row('story', 1).id },
    { entry_type: 'tasks' },
    { entry_type: 'bug' },
    { id: '1' },
  ]) {
    await assert.rejects(request([{ Comment: { ...comment, ...invalid } }]), /项目|工单/);
  }
  await assert.rejects(request([comment], 'bug'), /工单/);
  const page = await request([{ ...comment, description: '长'.repeat(47000) }]);
  assert.equal(page.comments[0]?.truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) < 80000);
});

test('一键修复不传已读评论、草稿、流转备注或工单描述', () => {
  const link = web + '/' + project.id + '/prong/stories/view/' + item.id;
  const detail = { ...item, link, description: '私有描述', comments: [comment], draft: '未发送文字' };
  const expected = '/tapd-story-doc\n【' + item.title + '】\n' + web + '/tapd_fe/68905005/story/detail/' + item.id;
  assert.equal(taskText(detail), expected);
  detail.comments[0] = { ...comment, entry_type: 'bug_remark', description: '新流转备注' };
  detail.description = '🙂'.repeat(48000);
  assert.equal(taskText(detail), expected);
});

import { CommentWriter, commentBody } from '../worker/comments.ts';
import type { Tool } from '../worker/mcp.ts';
import type { CommentSubmission } from '../shared/protocol.ts';
const text = '第一行\r\n<标签>& **内容** ![图](https://invalid.test/)';
const submission = (kind: Kind = 'story'): CommentSubmission => ({
  id: item.id,
  workspace: project.id,
  kind,
  text,
  submissionId: 'a'.repeat(32),
  session: 'mock',
  confirm: true,
});
function writerService(response: unknown, author?: string, available = true, exists = true) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const call: Tool = async (name, args) => {
    calls.push({ name, args });
    if (name === 'get_bug' || name === 'get_stories_or_tasks') return { data: exists ? [{ id: item.id }] : [] };
    if (name !== 'create_comments') throw Error('unexpected method');
    if (response instanceof Error) throw response;
    return response;
  };
  const reader = new TapdReader(call, web);
  return { writer: new CommentWriter(reader, call, available, author), calls };
}
test('评论只发送到本工单，安全保留换行和纯文本，个人令牌使用 MCP 的作者', async () => {
  for (const kind of ['story', 'bug'] as const) {
    const entry_type = kind === 'story' ? 'stories' : 'bug';
    const { writer, calls } = writerService({
      status: 1,
      data: { Comment: { ...comment, entry_type, description: commentBody(text) } },
    });
    const result = await writer.submit(submission(kind), signal);
    assert.equal(result.status, 'posted');
    assert.equal(result.comment.id, comment.id);
    assert.equal(result.comment.remark, false);
    assert.deepEqual(result.comment.blocks, [{ type: 'text', value: text.replace('\r\n', '\n') }]);
    assert.equal(calls.length, 2);
    assert.equal(calls[0]?.name, kind === 'story' ? 'get_stories_or_tasks' : 'get_bug');
    assert.deepEqual(calls[1], {
      name: 'create_comments',
      args: {
        workspace_id: 68905005,
        options: {
          entry_type,
          entry_id: item.id,
          description: '<p>第一行<br />&lt;标签&gt;&amp; **内容** ![图](https://invalid.test/)</p>',
        },
      },
    });
    await assert.rejects(writer.submit(submission(kind), signal), /已处理/);
    assert.equal(calls.length, 2);
  }
});
test('公司账号只使用 MCP 配置的昵称，未配置昵称、工具缺失或未找到工单时不发送', async () => {
  const { writer, calls } = writerService({ data: { Comment: { id: comment.id } } }, '配置成员');
  const result = await writer.submit(submission(), signal);
  assert.equal(result.status, 'posted');
  assert.equal((calls.at(-1)!.args.options as { author: string }).author, '配置成员');
  for (const svc of [writerService({}, ''), writerService({}, undefined, false)]) {
    await assert.rejects(svc.writer.submit(submission(), signal), /CURRENT_USER_NICK|未提供/);
    assert.equal(svc.calls.length, 0);
  }
  const missing = writerService({}, undefined, true, false);
  assert.equal((await missing.writer.submit(submission(), signal)).status, 'failed');
  assert.equal(missing.calls.length, 1);
});
test('重复点击、网络中断、权限不足和回执错配均不自动重发，不泄露错误原文', async () => {
  for (const [response, status] of [
    [new Error('timeout secret-data'), 'unknown'],
    [new Error('403 secret-data'), 'failed'],
    [new Error('429 secret-data'), 'failed'],
    [{ status: 1, data: {} }, 'unknown'],
    ...[{ entry_id: row('story', 1).id }, { workspace_id: '88888888' }, { entry_type: 'bug' }, { id: 1 }].map(
      (edit) => [{ data: { Comment: { ...comment, ...edit } } }, 'unknown'],
    ),
  ]) {
    const { writer, calls } = writerService(response);
    const wait = writer.submit(submission(), signal);
    await assert.rejects(writer.submit({ ...submission(), submissionId: 'b'.repeat(32) }, signal), /正在提交/);
    const result = await wait;
    assert.equal(result.status, status);
    assert.doesNotMatch(JSON.stringify(result), /secret-data/);
    assert.equal(calls.filter((c) => c.name === 'create_comments').length, 1);
  }
});

test('每次 MCP 读取 30 条，按 10 条分包，同工单 53 条评论只需 2 次调用，刷新清理旧分页', async () => {
  const pages: number[] = [];
  let count = 53;
  const reader = new TapdReader(async (method, args) => {
    assert.equal(method, 'get_comments');
    const { page, limit } = args.options as { page: number; limit: number };
    assert.equal(limit, 30);
    pages.push(page);
    const base = (page - 1) * limit;
    return {
      data: Array.from({ length: Math.min(count - base, limit) }, (_, i) => ({
        ...comment,
        id: String(BigInt(comment.id) + BigInt(base + i)),
      })),
    };
  }, web);
  for (let attempt = 0; attempt < 2; attempt++) {
    const ids = new Set<string>();
    for (let page = 1; page <= 6; page++) {
      const batch = await reader.comments({ ...item, page }, signal);
      assert.equal(batch.hasMore, page < 6);
      assert.equal(batch.comments.length, page === 6 ? 3 : 10);
      for (const c of batch.comments) ids.add(c.id);
    }
    assert.equal(ids.size, 53);
    assert.deepEqual(pages, [1, 2]);
  }
  count = 32;
  await reader.comments({ ...item, page: 1, refresh: true }, signal);
  const final = await reader.comments({ ...item, page: 4 }, signal);
  assert.equal(final.comments.length, 2);
  assert.equal(final.hasMore, false);
  assert.deepEqual(pages, [1, 2, 1, 2]);
});
