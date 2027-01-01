import packageInfo from '../package.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { limitCalls } from './limits.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Source } from '../shared/protocol.ts';
import { loadConfig } from './config.ts';
import { currentUser } from './current-user.ts';
import { TapdError, requestError } from './errors.ts';

const required = ['get_workspace_info', 'get_iterations', 'get_stories_or_tasks', 'get_bug'] as const;
type ReadMethod =
  | (typeof required)[number]
  | 'get_workflows_status_map'
  | 'get_workflows_last_steps'
  | 'get_workflows_all_transitions'
  | 'get_stories_fields_info'
  | 'get_entity_custom_fields'
  | 'get_workspace_users'
  | 'get_release_info'
  | 'get_entity_attachments'
  | 'get_comments'
  | 'get_timesheets'
  | 'get_image';
export type Method = ReadMethod | 'update_story_or_task' | 'update_bug' | 'create_comments' | 'add_timesheets' | 'update_timesheets';
export type Tool = (name: Method, args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;
export type ReadTool = (name: ReadMethod, args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>;

// FastMCP wraps string results in structuredContent.result. Older versions only
// send a text block. Preserve bare integer IDs in JSON before rounding can occur.
export function decode(result: Record<string, unknown>) {
  const blocks = Array.isArray(result.content) ? result.content : [];
  const text = blocks.find((block) => block?.type === 'text')?.text;
  const structured = result.structuredContent;
  if (result.isError) throw requestError([text, JSON.stringify(structured)].join(' '));
  let payload: unknown =
    structured && typeof structured === 'object' && 'result' in structured ? structured.result : (structured ?? text);
  for (let i = 0; typeof payload === 'string' && i < 2; i++) {
    try {
      payload = JSON.parse(payload, (_key, value, context?: { source?: string }) =>
        typeof value === 'number' && !Number.isSafeInteger(value) && context?.source && /^\d+$/.test(context.source)
          ? context.source
          : value,
      );
    } catch {
      throw requestError(payload);
    }
  }
  if (!payload || typeof payload !== 'object') throw new TapdError('TAPD MCP 返回的数据格式有误。');
  // The Python MCP can return a second TAPD envelope in count. Detect a
  // failure here, inside the limiter, before the reader sees a partial page.
  for (const part of [payload, (payload as Record<string, unknown>).count]) {
    if (!part || typeof part !== 'object' || Array.isArray(part)) continue;
    const { status, message, info, error, code } = part as Record<string, unknown>;
    if (
      (status !== undefined && ![1, '1', true, 200, '200'].includes(status as number)) ||
      code === 429 ||
      code === '429' ||
      (status === undefined && error)
    )
      throw requestError(JSON.stringify({ status, message, info, error, code }));
  }
  return payload;
}

export async function connect(source: Source, signal: AbortSignal) {
  const config = await loadConfig(source);
  signal.throwIfAborted();
  const transport =
    config.transport === 'stdio'
      ? new StdioClientTransport({ command: config.command, args: config.args, env: config.env, stderr: 'ignore' })
      : new StreamableHTTPClientTransport(config.url, { requestInit: { headers: config.headers, redirect: 'error' } });
  const client = new Client({ name: packageInfo.name, version: packageInfo.version });
  const close = () => client.close().catch(() => {});
  try {
    const options = { timeout: 45_000, signal };
    await client.connect(transport, options);
    const names = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : undefined, options);
      for (const tool of page.tools) names.add(tool.name);
      cursor = page.nextCursor;
    } while (cursor && names.size < 1000);
    if (!required.every((name) => names.has(name)))
      throw new TapdError('MCP 缺少项目、迭代、需求或 Bug 查询工具，请确认连接的是 TAPD MCP。');
    const call: Tool = async (name, args, requestSignal) => {
      if (!names.has(name)) throw new TapdError('当前 TAPD MCP 不支持此查询。');
      requestSignal.throwIfAborted();
      const reply = await client.callTool({ name, arguments: args }, undefined, {
        timeout: 55_000,
        signal: requestSignal,
      });
      return decode(reply);
    };
    const has = (name: Method) => names.has(name);
    const user = await currentUser(config, signal);
    signal.throwIfAborted();
    return {
      currentUser: user,
      call: limitCalls(call),
      // Scope is internal to the Worker. Never persist a token, URL or nickname.
      cacheScope:
        config.transport === 'Streamable HTTP' && !config.headers.Authorization
          ? undefined
          : createHash('sha256')
              .update(JSON.stringify(['tapd-cps-cache-2', config, user]))
              .digest('hex'),
      close,
      connected: () => !!client.transport,
      web: config.web,
      has,
      // Personal tokens and hosted HTTP servers resolve the caller themselves.
      // Only local company API accounts require an explicitly configured nick.
      commentAuthor:
        config.transport === 'stdio' && !config.env.TAPD_ACCESS_TOKEN ? config.env.CURRENT_USER_NICK || '' : undefined,
      source: config.source,
      transport: config.transport,
    };
  } catch (error) {
    await close();
    throw requestError(error, signal);
  }
}
