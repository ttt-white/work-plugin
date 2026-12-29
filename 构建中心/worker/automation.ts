import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  BuildError,
  ensure,
  pending,
  plan,
  type Build,
  type Definition,
  type Draft,
  type Status,
} from '../shared/builds.ts';
import { inputs, type createLibrary } from './library.ts';
import { definition, log, status } from './platform.ts';
import type { Connection } from './mcp.ts';

const mode = z.enum(['build', 'inspect']);
const preview = z.union([z.strictObject({ mode, draft: inputs.review }), z.strictObject({ mode, presetId: z.uuid() })]);
const request = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('presets') }),
  z.strictObject({ kind: z.literal('preview'), input: preview }),
  z.strictObject({ kind: z.literal('run'), plan: z.unknown(), runId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/) }),
]);
const changed = '连接、流水线或授权参数已变化，请在自动化中重新核对并授权。';

// Use the same planner as the confirmation dialog. No connection secrets, raw repository
// addresses, mutable preset IDs, prompts, build numbers or single-use tickets in the plan.
export function snapshot(conn: Connection, mode: 'build' | 'inspect', draft: Draft, spec: Definition, latest: Status) {
  ensure(latest.state !== '未创建', '该 Jenkins 流水线尚未创建。');
  const { target, values } = draft;
  const build = mode === 'build';
  if (build)
    ensure(
      conn.allowed(target.kind === 'product' ? 'trigger_dev_build' : 'trigger_build'),
      '当前连接没有该流水线的构建权限。',
    );
  // Project descriptions include the live deployment state, which can change on each run.
  const stable = { ...spec, description: target.kind === 'project' ? '' : spec.description };
  const inputs = build
    ? Object.keys(values)
        .sort()
        .map((k) => [k, values[k]])
    : [];
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([conn.identity, latest.job, mode, build ? stable : target, inputs]))
    .digest('hex');
  return {
    mode,
    draft: { target, values: build ? values : {} },
    job: latest.job,
    source: conn.source,
    fingerprint,
    ...(build
      ? plan(spec, values)
      : {
          title: spec.title,
          branch: '',
          tag: '',
          components: [],
          images: [],
          params: {},
          impact: '只读查询最新构建，失败时检查匹配编号的日志',
          deploy: false,
        }),
  };
}

type Dependencies = {
  library: ReturnType<typeof createLibrary>;
  remote: <T>(signal: AbortSignal, fn: (conn: Connection) => Promise<T>) => Promise<T>;
  submit: (
    draft: Draft,
    expected: unknown,
    runId: string,
    signal: AbortSignal,
  ) => Promise<{ run: Build; identity: string }>;
  follow: (conn: Connection, id: string) => Promise<Build>;
};

async function inspect(conn: Connection, draft: Draft, latest: Status) {
  const head = latest.job + (latest.number ? ' #' + latest.number : '') + ' · ' + latest.state;
  if (['成功', '暂无构建', '排队中', '构建中'].includes(latest.state)) return { ok: true, message: head };
  let reason = '请到构建中心查看对应编号的日志。';
  if (latest.number && conn.allowed('get_build_log')) {
    try {
      const text = await log(conn.call, { target: draft.target, job: latest.job, number: latest.number });
      // Keep raw logs out of automation history, even after redaction.
      const kind = [
        [/error TS\d+|compilation failed|compile error|syntax error/i, '编译错误'],
        [/tests? failed|failures?: [1-9]|assertionerror/i, '测试失败'],
        [/timed? ?out|ETIMEDOUT/i, '执行超时'],
        [/no space left/i, '磁盘空间不足'],
        [/could not resolve|module not found|cannot find module/i, '依赖解析失败'],
      ] as const;
      const match = kind.find(([pattern]) => pattern.test(text));
      if (match) reason = '日志提示' + match[1] + '。' + reason;
    } catch {
      reason = '日志不可用或编号已变化，请在 Jenkins 核对。';
    }
  }
  return { ok: false, message: head + '。' + reason };
}

export function createAutomation({ library, remote, submit, follow }: Dependencies) {
  return async (raw: unknown, { signal }: { signal: AbortSignal }) => {
    let started: Build | undefined;
    try {
      const parsed = request.safeParse(raw);
      ensure(parsed.success, '自动化请求无效。');
      const input = parsed.data;
      signal.throwIfAborted();
      if (input.kind === 'presets') {
        const { presets } = await library.read();
        return { presets: presets.map(({ id, name }) => ({ id, name })) };
      }
      if (input.kind === 'preview') {
        const p = input.input;
        const source = 'draft' in p ? p.draft : (await library.read()).presets.find((item) => item.id === p.presetId);
        ensure(source, '常用配置已删除，请重新选择。');
        const draft = { target: source.target, values: source.values };
        return await remote(signal, async (conn) => ({
          plan: snapshot(
            conn,
            p.mode,
            draft,
            await definition(conn.call, draft.target),
            await status(conn.call, draft.target),
          ),
        }));
      }
      const saved = z.object({ mode, draft: inputs.review }).safeParse(input.plan);
      ensure(saved.success, '请重新核对自动化的流水线配置。');
      const { mode: task, draft } = saved.data;
      if (task === 'inspect') {
        return await remote(signal, async (conn) => {
          const spec = await definition(conn.call, draft.target);
          const latest = await status(conn.call, draft.target);
          ensure(isDeepStrictEqual(input.plan, snapshot(conn, task, draft, spec, latest)), changed);
          return inspect(conn, draft, latest);
        });
      }
      const limit = AbortSignal.any([signal, AbortSignal.timeout(45 * 60_000)]);
      const submission = await submit(draft, input.plan, input.runId, limit);
      started = submission.run;
      while (pending(started.state)) {
        const begin = Date.now();
        const id: string = started.id;
        started = await remote(limit, (conn) => {
          ensure(conn.identity === submission.identity, changed);
          return follow(conn, id);
        });
        if (pending(started.state)) await delay(Math.max(0, 3000 - (Date.now() - begin)), undefined, { signal: limit });
      }
      const number = started.number ? ' #' + started.number : '';
      const queue = started.queueId ? ' · 队列 ' + started.queueId : '';
      const note = started.note ? '。' + started.note : '';
      return { ok: started.state === '成功', message: started.job + number + queue + ' · ' + started.state + note };
    } catch (e) {
      const message = started
        ? started.job + ' 已提交，跟踪中断或超时。请到构建中心继续跟踪，勿重复提交。'
        : e instanceof BuildError
          ? e.message
          : '自动化操作中断，请先核对 Jenkins 和构建中心记录。';
      return { error: message };
    }
  };
}
