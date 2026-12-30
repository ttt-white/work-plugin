import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { WorkerAPI } from '../src/sdk.ts';
import type { Requests, Responses } from '../shared/rpc.ts';
import {
  BuildError,
  ensure,
  pending,
  plan,
  summary,
  type Build,
  type Definition,
  type Draft,
  type Status,
  type Ticket,
} from '../shared/builds.ts';
import { connect, type Connection } from './mcp.ts';
import { acceptReceipt, advance, catalog, definition, log, selector, status, workloads } from './platform.ts';
import { createAutomation, snapshot } from './automation.ts';
import { createLibrary, inputs, unresolved } from './library.ts';
import { createSettings } from './settings.ts';

type Review = { ticket: Ticket; draft: Draft; identity: string; definition: Definition; baseline: number | null };
const uncertain = '提交结果未确认。请先在 Jenkins 核对本次请求，插件不会自动重试。';
function idle(latest: Status) {
  ensure(latest.state !== '未创建', '该 Jenkins 流水线尚未创建。');
  ensure(!pending(latest.state), '此流水线已有构建在排队或执行，请等待结束再提交。');
  ensure(latest.state !== '未知', '流水线当前状态不明，暂时无法提交。');
}
export function createService(work: Pick<WorkerAPI, 'host' | 'storage'>, open = connect) {
  const library = createLibrary(work);
  const settings = createSettings(work);
  const reviews = new Map<string, Review>();
  const starting = new Set<string>();
  const watchers = new Map<string, Promise<Build>>();
  async function review(conn: Connection, draft: Draft, expected?: unknown) {
    const { call, identity, source, allowed } = conn;
    const tool = draft.target.kind === 'product' ? 'trigger_dev_build' : 'trigger_build';
    ensure(allowed(tool), '当前 MCP 配置没有启用 ' + tool + '，仅可查看构建。');
    const spec = await definition(call, draft.target);
    const details = plan(spec, draft.values);
    const latest = await status(call, draft.target);
    idle(latest);
    if (expected !== undefined)
      ensure(
        isDeepStrictEqual(expected, snapshot(conn, 'build', draft, spec, latest)),
        '连接、流水线或授权参数已变化，请在自动化中重新核对并授权。',
      );
    const previous = unresolved((await library.read()).runs, latest.job, latest.number);
    if (previous.length) {
      ensure(expected === undefined, '同一流水线还有未确认的提交，请先在 Jenkins 核对，未自动重试。');
      ensure(
        previous.every((r) => Date.now() - r.started >= 80_000),
        '上一笔提交可能仍在进行，请稍后核对 Jenkins 并重新预览。',
      );
    }
    const ticket: Ticket = {
      ...(previous.length && { previous: previous.map((r) => r.id) }),
      ...details,
      target: draft.target,
      id: randomUUID(),
      expires: Date.now() + 300000,
      job: latest.job,
      source,
    };
    for (const [id, item] of reviews) if (item.ticket.expires < Date.now()) reviews.delete(id);
    if (reviews.size >= 20) reviews.delete(reviews.keys().next().value!);
    reviews.set(ticket.id, { ticket, draft, identity, definition: spec, baseline: latest.number });
    return ticket;
  }
  async function start(
    { call, identity, allowed }: Connection,
    id: string,
    signal: AbortSignal,
    automationRun?: string,
    previousChecked?: boolean,
  ): Promise<Build> {
    const item = reviews.get(id);
    reviews.delete(id);
    ensure(item && item.ticket.expires > Date.now(), '本次确认已失效或已提交，请查看记录后重新预览。');
    const { ticket, draft, baseline } = item;
    ensure(!ticket.previous || (!automationRun && previousChecked), '请先核对上次提交的结果。');
    ensure(item.identity === identity, 'MCP 连接已改变，请重新核对。');
    const tool = draft.target.kind === 'product' ? 'trigger_dev_build' : 'trigger_build';
    ensure(allowed(tool), '当前 MCP 配置未启用 ' + tool + '，未提交。');
    ensure(!starting.has(ticket.job), '正在提交同一流水线，请勿重复操作。');
    starting.add(ticket.job);
    try {
      const spec = await definition(call, draft.target);
      ensure(isDeepStrictEqual(spec, item.definition), '流水线配置已变化，请刷新并重新确认。');
      const latest = await status(call, draft.target);
      idle(latest);
      ensure(latest.number === baseline && latest.job === ticket.job, '最新构建已变化，请刷新并重新确认。');
      const run: Build = {
        ...draft,
        ...summary(spec, draft.values),
        id,
        baseline,
        job: ticket.job,
        started: Date.now(),
        ...(automationRun && { automationRun }),
        number: null,
        state: '待核对',
        duration: null,
        remaining: null,
        note: uncertain,
        k8s: spec.k8s === true,
      };
      signal.throwIfAborted();
      ensure(ticket.expires > Date.now(), '确认已过期，请重新预览。');
      // Record the intent first. A disconnected frame or an ambiguous receipt must never replay a write.
      await library.put(run, { previous: ticket.previous });
      // A second preview from another surface is stale even before Jenkins exposes its queue.
      for (const [otherId, entry] of reviews) if (entry.ticket.job === ticket.job) reviews.delete(otherId);
      let next: Build;
      try {
        signal.throwIfAborted();
        const response = await call(tool, {
          ...selector(spec),
          params: ticket.params,
        });
        next = { ...run, ...acceptReceipt(ticket, response), state: '排队中' };
      } catch (e) {
        if (!(e instanceof BuildError)) return run;
        next = { ...run, note: e.message + ' ' + uncertain };
      }
      try {
        return await library.put(next);
      } catch {
        throw new BuildError('已提交，但未能更新本地记录。请先核对 Jenkins，切勿重复提交。');
      }
    } finally {
      starting.delete(ticket.job);
    }
  }
  async function follow({ call }: Connection, id: string) {
    const run = await library.find(id);
    if (!pending(run.state)) return run;
    const latest = await status(call, run.target, true);
    const next = advance(run, latest);
    if (isDeepStrictEqual(next, run)) return run;
    return library.put(next);
  }
  async function remote<T>(signal: AbortSignal, task: (connection: Connection) => Promise<T>) {
    const saved = await settings.read();
    const conn = await open(signal, saved.mode === 'plugin' ? saved : undefined);
    try {
      return await task(conn);
    } finally {
      await conn.close();
    }
  }
  type Handlers = { [K in keyof Requests]: (args: Requests[K], signal: AbortSignal) => Promise<Responses[K]> };
  const handlers: Handlers = {
    connection: () => settings.info(),
    configure: async (args) => {
      const value = await settings.save(args);
      reviews.clear();
      return value;
    },
    library: () => library.read(),
    remove: ({ id }) => library.remove(id),
    save: (args, signal) =>
      remote(signal, async ({ call }) => {
        const spec = await definition(call, args.target);
        plan(spec, args.values);
        return library.save(args);
      }),
    catalog: ({ kind, keyword, offset }, signal) =>
      remote(signal, (c) => catalog(c.call, c.source, kind, keyword, offset)),
    describe: (target, signal) =>
      remote(signal, async (c) => {
        const { revision: _revision, ...publicFields } = await definition(c.call, target);
        return publicFields;
      }),
    latest: (target, signal) => remote(signal, (c) => status(c.call, target)),
    log: (args, signal) => remote(signal, (c) => log(c.call, args)),
    workloads: async ({ id }, signal) => {
      const run = await library.find(id);
      ensure(
        run.target.kind === 'project' && run.k8s && run.deploy && run.state === '成功',
        '仅支持已成功部署的 Kubernetes 项目。',
      );
      return remote(signal, (c) => workloads(c.call, run.target.key));
    },
    review: (args, signal) => remote(signal, (c) => review(c, args)),
    start: ({ id, previousChecked }, signal) => remote(signal, (c) => start(c, id, signal, undefined, previousChecked)),
    follow: ({ id }, signal) => {
      const active = watchers.get(id);
      if (active) return active;
      const request = remote(signal, (c) => follow(c, id)).finally(() => watchers.delete(id));
      watchers.set(id, request);
      return request;
    },
  };
  const automation = createAutomation({
    library,
    remote,
    follow,
    async submit(draft, expected, runId, signal) {
      ensure(expected && work.storage.compareAndSet, '请更新 Work 后重新授权流水线。');
      const ticket = await remote(signal, (conn) => review(conn, draft, expected));
      return remote(signal, async (conn) => ({
        run: await start(conn, ticket.id, signal, runId),
        identity: conn.identity,
      }));
    },
  });
  async function handle<K extends keyof Requests>(name: K, raw: unknown, signal: AbortSignal) {
    try {
      ensure(Object.hasOwn(inputs, name), '不支持的请求。');
      const input = inputs[name].safeParse(raw);
      ensure(input.success, '构建请求参数无效，请核对输入。');
      const timer = AbortSignal.any([signal, AbortSignal.timeout(name === 'follow' ? 95000 : 80000)]);
      const value = await handlers[name](input.data as Requests[K], timer);
      return { value };
    } catch (e) {
      return {
        error:
          e instanceof BuildError
            ? e.message
            : name === 'start'
              ? uncertain
              : '操作中断，请检查 Worker、网络和 MCP 权限后重试。',
      };
    }
  }
  return Object.assign(handle, { automation });
}
export function activate(work: WorkerAPI) {
  const handle = createService(work);
  if (work.builds) {
    work.builds.handle('pipeline', handle.automation);
    return;
  }
  for (const name of Object.keys(inputs) as (keyof Requests)[]) {
    work.panels.handle('build.' + name, (input, ctx) => {
      if (ctx.panel.id !== 'builds') return { error: '不支持的面板。' };
      return handle(name, input, ctx.signal);
    });
  }
}
