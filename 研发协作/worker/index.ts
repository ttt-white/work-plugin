import type { WorkerAPI } from '../src/sdk.ts';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import {
  project,
  pageSize,
  sources,
  commentLimit,
  type Connection,
  type Requests,
  type Source,
} from '../shared/protocol.ts';
import { requestError, TapdError } from './errors.ts';
import { connect } from './mcp.ts';
import { SnapshotStore } from './cache.ts';
import { CommentWriter } from './comments.ts';
import { Editor } from './editor.ts';
import { Timesheets } from './timesheets.ts';
import { timesheetMemoLimit, validSpentDate, validTimeSpent } from '../shared/timesheets.ts';
import { validId, workspace_id, record, value, codePattern } from './data.ts';
import { TapdReader } from './tapd.ts';

const session = z.strictObject({ session: z.string().uuid(), workspace: z.literal(project.id) });
const scope = session.extend({ kind: z.enum(['story', 'bug']) });
const id = z.string().refine(validId);
const identity = scope.extend({ id });
const refresh = z.boolean().optional();
const list = scope.extend({
  refresh,
  page: z.number().int().min(1).max(100000),
  query: z.string().max(300),
  related: z.boolean(),
  iteration: z.union([z.literal('all'), z.literal('0'), id]),
  statuses: z.array(z.string().max(80).regex(codePattern)).max(100),
});
const connection = z.strictObject({
  source: z.enum(Object.keys(sources) as (keyof typeof sources)[]),
  reuse: z.boolean().optional(),
});

async function openLink(link: string) {
  const run = promisify(execFile);
  const options = { timeout: 10_000, windowsHide: true };
  try {
    if (process.platform === 'darwin') await run('/usr/bin/open', [link], options);
    else if (process.platform === 'win32') await run('rundll32.exe', ['url.dll,FileProtocolHandler', link], options);
    else await run('xdg-open', [link], options);
    return true;
  } catch {
    throw new TapdError('无法启动浏览器，请复制链接后手动打开。');
  }
}

export function activate(work: WorkerAPI) {
  if (work.api?.protocol !== 0 || work.api.major !== 0) throw Error('TAPD 需要 Work 插件协议 0');
  type Active = {
    source: Source;
    connection: Connection;
    reader: TapdReader;
    editor: Editor;
    comments: CommentWriter;
    timesheets: Timesheets;
    connected: () => boolean;
    close: () => Promise<void>;
  };
  let current: Active | undefined;
  let lifecycle = new AbortController();

  function handle<K extends keyof Requests>(
    name: K,
    schema: z.ZodType<Requests[K][0]>,
    fn: (input: Requests[K][0], signal: AbortSignal) => Promise<Requests[K][1]>,
  ) {
    work.panels.handle(name, async (input, context) => {
      const parsed = schema.safeParse(input);
      if (!parsed.success) throw new TapdError('TAPD 请求参数有误，请检查筛选条件。');
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(105_000)]);
      try {
        signal.throwIfAborted();
        return await fn(parsed.data, name === 'tapd.connect' ? signal : AbortSignal.any([signal, lifecycle.signal]));
      } catch (error) {
        throw requestError(error, signal);
      }
    });
  }
  function reader(input: { session: string; workspace: string }) {
    if (current?.connection.session !== input.session || input.workspace !== project.id) {
      throw new TapdError('当前连接无法访问这个项目，请重新连接 TAPD。');
    }
    return current;
  }
  async function openConnection(source: Source, activeSignal: AbortSignal) {
    const previous = current;
    current = undefined;
    await previous?.close();
    const server = await connect(source, activeSignal);
    try {
      const data = await server.call('get_workspace_info', { workspace_id }, activeSignal);
      const raw = record(record(record(data).data).Workspace);
      if (value(raw.id) !== project.id) throw new TapdError('当前 MCP 无法访问 CPS项目汇总（68905005）。');
      activeSignal.throwIfAborted();
      const writes = { story: server.has('update_story_or_task'), bug: server.has('update_bug') };
      const cache = work.storage && server.cacheScope ? new SnapshotStore(work.storage, server.cacheScope) : undefined;
      const reader = new TapdReader(server.call, server.web, cache, server.currentUser);
      await reader.restore();
      activeSignal.throwIfAborted();
      const comments = new CommentWriter(reader, server.call, server.has('create_comments'), server.commentAuthor);
      const connection = {
        relatedDisabledReason: server.currentUser
          ? ''
          : '未能识别当前用户，暂时显示全部人员。' + (server.transport === 'Streamable HTTP'
            ? '当前 HTTP MCP 未提供用户身份，可使用个人 token 的本地 MCP 启用「与我相关」。'
            : '请检查个人 token 或公司账号的 CURRENT_USER_NICK 配置并重新连接。'),
        commentDisabledReason: comments.disabledReason,
        timesheets: server.has('get_timesheets'),
        projects: [project],
        writes,
        session: randomUUID(),
        source: server.source,
        transport: server.transport,
      };
      current = {
        comments,
        source,
        connection,
        reader,
        editor: new Editor(reader, server.call, writes),
        timesheets: new Timesheets(reader, server.call, server.has),
        connected: server.connected,
        close: server.close,
      };
      return connection;
    } catch (error) {
      await server.close();
      throw error;
    }
  }

  // A page and its panel can mount in the same navigation. Share one MCP
  // handshake, but release a cancelled frame without cancelling its sibling.
  let opening: { source: Source; promise: Promise<Connection>; clients: number } | undefined;
  handle('tapd.connect', connection, async ({ source, reuse }, signal) => {
    if (reuse && current?.source === source && current.connected()) return current.connection;
    if (!reuse || opening?.source !== source || lifecycle.signal.aborted) {
      lifecycle.abort();
      lifecycle = new AbortController();
      const promise = openConnection(source, AbortSignal.any([lifecycle.signal, AbortSignal.timeout(105_000)]));
      opening = { source, promise, clients: 0 };
      const clear = () => {
        if (opening?.promise === promise) opening = undefined;
      };
      void promise.then(clear, clear);
    }
    const attempt = opening;
    attempt.clients++;
    const cancelled = Promise.withResolvers<never>();
    const cancel = () => cancelled.reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      return await Promise.race([attempt.promise, cancelled.promise]);
    } finally {
      signal.removeEventListener('abort', cancel);
      if (--attempt.clients === 0 && opening === attempt) lifecycle.abort();
    }
  });
  handle('tapd.iterations', session.extend({ refresh: z.boolean().optional() }), (p, s) =>
    reader(p).reader.iterations(s, p.refresh),
  );
  handle('tapd.progress', session.extend({ refresh, ids: z.array(id).min(1).max(20) }), (p, s) =>
    reader(p).reader.progress(p.ids, s, p.refresh),
  );
  handle('tapd.list', list, (p, s) => reader(p).reader.list(p, s));
  handle('tapd.batch', scope.extend({ ids: z.array(id).min(1).max(pageSize) }), (p, s) => reader(p).reader.batch(p, s));
  handle('tapd.detail', identity.extend({ refresh }), (p, s) => reader(p).reader.detail(p, s));
  handle('tapd.comments', identity.extend({ refresh, page: z.number().int().min(1).max(100000) }), (p, s) =>
    reader(p).reader.comments(p, s),
  );
  handle(
    'tapd.addComment',
    identity.extend({
      text: z
        .string()
        .max(commentLimit)
        .trim()
        .min(1)
        .refine((s) => !s.includes('\0') && s.isWellFormed()),
      submissionId: z.string().regex(/^[0-9a-f]{32}$/),
      confirm: z.literal(true),
    }),
    (p, s) => reader(p).comments.submit(p, s),
  );
  handle('tapd.open', identity, (p) => openLink(reader(p).reader.link(p)));
  const spentDate = z.string().refine(validSpentDate);
  const timesheetOwner = z.string().trim().min(1).max(256);
  handle('tapd.timesheets', identity.extend({ page: z.number().int().min(1).max(100000), date: spentDate.optional(), owner: timesheetOwner.optional() }), (p, s) =>
    reader(p).timesheets.list(p, s),
  );
  handle('tapd.timesheetForm', identity, (p, s) => reader(p).timesheets.form(p, s));
  handle('tapd.saveTimesheet', identity.extend({
    owner: timesheetOwner, date: spentDate, duration: z.string().trim().refine(validTimeSpent),
    memo: z.string().trim().max(timesheetMemoLimit).refine((v) => !v.includes('\0') && v.isWellFormed()),
    record: z.strictObject({ id, modified: z.string().min(1).max(80) }).optional(),
    submissionId: z.string().regex(/^[0-9a-f]{32}$/), confirm: z.literal(true),
  }), (p, s) => reader(p).timesheets.submit(p, s));
  handle(
    'tapd.image',
    identity.extend({
      key: z.string().uuid(),
      offset: z
        .number()
        .int()
        .min(0)
        .max(12 * 1024 * 1024),
    }),
    (p, s) => reader(p).reader.media.part(p, s),
  );
  handle('tapd.form', identity, (p, s) => reader(p).editor.open(p, s));
  const change = z.strictObject({
    fields: z.record(z.string().max(80), z.string().max(16000)),
    description: z.string().max(80000).optional(),
  });
  handle('tapd.review', identity.extend({ token: z.string().uuid(), changes: change }), async (p) =>
    reader(p).editor.review(p, p.token, p.changes),
  );
  handle('tapd.save', identity.extend({ token: z.string().uuid(), confirm: z.literal(true) }), (p, s) =>
    reader(p).editor.save(p, p.token, s),
  );
  // A host may support deactivation. Work also tears down the Worker's process
  // group when the user stops it, changes workspace or closes the window.
  return async () => {
    lifecycle.abort();
    await current?.close();
    current = undefined;
  };
}
