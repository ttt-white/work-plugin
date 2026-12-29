import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { parse } from 'smol-toml';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { BuildError, ensure } from '../shared/builds.ts';
import pkg from '../package.json' with { type: 'json' };

export type Tool =
  | 'list_dev_jobs'
  | 'list_projects'
  | 'get_project'
  | 'get_build_status'
  | 'get_build_log'
  | 'list_workloads'
  | 'trigger_dev_build'
  | 'trigger_build';
export type Data = Record<string, unknown>;
export type Call = (tool: Tool, args: Data) => Promise<Data>;
export type Connection = {
  source: string;
  identity: string;
  allowed: (name: Tool) => boolean;
  call: Call;
  close: () => Promise<void>;
};
export function object(value: unknown): Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Data) : {};
}
async function read(path: string, source: string) {
  const file = await open(path, 'r').catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw new BuildError('无法读取 ' + source + ' 的 MCP 配置，请检查文件权限。');
  });
  if (!file) return;
  try {
    const info = await file.stat();
    ensure(info.isFile() && info.size <= 4 * 1024 * 1024, 'MCP 配置需为 4 MiB 以内的普通文件。');
    const raw = (await file.readFile('utf8')).replace(/^\uFEFF/, '');
    const data = source === 'Codex' ? parse(raw).mcp_servers : object(JSON.parse(raw)).mcpServers;
    return object(data)['masterlink-ops'];
  } catch (e) {
    if (e instanceof BuildError) throw e;
    throw new BuildError(source + ' 的 MCP 配置格式有误，请检查后重试。');
  } finally {
    await file.close();
  }
}
// Only user-level HTTP connections. The panel cannot provide a URL, config path or credentials.
export async function config(home = homedir(), env = process.env) {
  const dir = (override: string | undefined, ...parts: string[]) =>
    override && isAbsolute(override) ? override : join(home, ...parts);
  const files = [
    ['Codex', join(dir(env.CODEX_HOME, '.codex'), 'config.toml')],
    ['Pi', join(dir(env.PI_CODING_AGENT_DIR, '.pi', 'agent'), 'mcp.json')],
  ] as const;
  for (const [source, path] of files) {
    const row = object(await read(path, source));
    if (!Object.keys(row).length || row.enabled === false || row.disabled === true) continue;
    const url = URL.parse(typeof row.url === 'string' ? row.url : '');
    ensure(
      url &&
        !url.username &&
        !url.password &&
        !url.hash &&
        !url.search &&
        !row.command &&
        (url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))),
      '请为 masterlink-ops 配置不含凭据和查询参数的 HTTPS 地址。',
    );
    const headers = object(row.http_headers ?? row.headers);
    const token = row.bearer_token_env_var;
    const auth =
      typeof token === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(token) && env[token]
        ? 'Bearer ' + env[token]
        : (headers.Authorization ?? headers.authorization);
    ensure(
      typeof auth === 'string' && auth.trim() && !/[\r\n]/.test(auth) && !auth.startsWith('!'),
      '请检查 ' + source + ' 中 masterlink-ops 的授权配置，插件不接收令牌。',
    );
    const allowed = (name: Tool) =>
      (!Array.isArray(row.enabled_tools) || row.enabled_tools.includes(name)) &&
      !(Array.isArray(row.disabled_tools) && row.disabled_tools.includes(name));
    return { source, url, auth, allowed };
  }
  throw new BuildError('请在 Codex 或 Pi 的用户配置中启用 masterlink-ops，再重新连接。');
}

export function decode(result: Data): Data {
  const block = Array.isArray(result.content) ? result.content.find((v) => v?.type === 'text')?.text : undefined;
  let data: unknown = result.structuredContent ?? block;
  if (Object.keys(object(data)).length === 1 && Object.hasOwn(object(data), 'result')) data = object(data).result;
  for (let i = 0; i < 2 && typeof data === 'string'; i++) {
    try {
      data = JSON.parse(data);
    } catch {
      break;
    }
  }
  const value = object(data);
  if (result.isError || value.error || !Object.keys(value).length) {
    // MCP errors may echo headers, Jenkins output or internal paths. Never pass them through.
    const message = [block, value.error, value.message].join(' ');
    if (/401|403|unauthorized|forbidden|无权限|令牌/i.test(message))
      throw new BuildError('授权失败，请检查 masterlink-ops 的访问令牌和权限。');
    if (/项目不存在|not found|流水线不存在/i.test(message)) throw new BuildError('项目或流水线不存在，请重新搜索。');
    if (/参数|parameter/i.test(message)) throw new BuildError('流水线拒绝了参数，请刷新并核对组件、分支与标签。');
    throw new BuildError('masterlink-ops 未返回有效数据，请核对权限和流水线。');
  }
  return value;
}

export async function connect(signal: AbortSignal): Promise<Connection> {
  const { source, url, auth, allowed } = await config();
  signal.throwIfAborted();
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: auth } },
    fetch: (input, init) => {
      const limit = init?.method === 'DELETE' ? AbortSignal.timeout(2000) : signal;
      return fetch(input, {
        ...init,
        redirect: 'error',
        signal: init?.signal ? AbortSignal.any([limit, init.signal]) : limit,
      });
    },
    reconnectionOptions: {
      maxRetries: 0,
      initialReconnectionDelay: 1000,
      maxReconnectionDelay: 1000,
      reconnectionDelayGrowFactor: 1,
    },
  });
  const client = new Client({ name: pkg.name, version: pkg.version });
  const close = async () => {
    if (transport.sessionId) await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  };
  try {
    await client.connect(transport, { signal, timeout: 15_000 });
    const call: Call = async (name, args) => {
      ensure(allowed(name), '当前 MCP 配置未启用 ' + name + '，请检查工具权限。');
      signal.throwIfAborted();
      const reply = await client.callTool({ name, arguments: args }, undefined, {
        signal,
        timeout: args.wait_seconds ? 70_000 : 25_000,
      });
      const data = decode(reply);
      const payload = JSON.stringify(data);
      const token = auth.replace(/^Bearer\s+/i, '');
      ensure(!payload.includes(auth) && (!token || !payload.includes(token)), '返回内容含连接凭据，已拦截。');
      return data;
    };
    // The connection identity stays in the Worker. Schedules see only a digest bound to the reviewed job.
    const identity = createHash('sha256')
      .update(JSON.stringify([source, url.href, auth]))
      .digest('hex');
    return { source, identity, allowed, call, close };
  } catch {
    await close();
    throw new BuildError('无法连接 masterlink-ops，请检查网络和 MCP 授权后重试。');
  }
}
