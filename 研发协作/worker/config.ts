import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { parse } from 'smol-toml';
import { sources, type Source } from '../shared/protocol.ts';
import { TapdError } from './errors.ts';

type FileSource = Exclude<Source, 'auto' | 'environment'>;
export type Config = { source: Exclude<Source, 'auto'>; web: string } & (
  | { transport: 'stdio'; command: string; args: string[]; env: Record<string, string> }
  | { transport: 'Streamable HTTP'; url: URL; headers: Record<string, string> }
);
const allowedKeys = [
  'TAPD_ACCESS_TOKEN',
  'TAPD_API_USER',
  'TAPD_API_PASSWORD',
  'TAPD_API_BASE_URL',
  'TAPD_BASE_URL',
  'CURRENT_USER_NICK',
];
const projectUrl = 'https://www.tapd.cn';
const apiUrl = 'https://api.tapd.cn';
const names = ['mcp-server-tapd', 'tapd', 'mcp_server_tapd', 'tapd_mcp_http'];
const maxBytes = 4 * 1024 * 1024;

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function endpoint(raw: unknown, fallback?: string): URL {
  const url = URL.parse(typeof raw === 'string' && raw ? raw : (fallback ?? ''));
  const loopback = url && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    !url ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
  ) {
    throw new TapdError('请使用不含凭据和查询参数的 HTTPS 地址。本机服务也可以使用 HTTP。');
  }
  return url;
}

function normalize(source: Config['source'], entry: Record<string, unknown>, env: NodeJS.ProcessEnv): Config {
  const configured = object(entry.env);
  const values: Record<string, string> = {};
  for (const key of allowedKeys) {
    const raw = configured[key];
    const value =
      source === 'environment' ||
      raw === '$' + key ||
      raw === '$' + '{' + key + '}' ||
      (Array.isArray(entry.env_vars) && entry.env_vars.includes(key) && !raw)
        ? env[key]
        : raw;
    if (typeof value === 'string' && value.trim()) values[key] = value.trim();
  }
  const web = endpoint(values.TAPD_BASE_URL, projectUrl).href.replace(/\/$/, '');
  if (entry.url || entry.httpUrl) {
    if (entry.type === 'sse' || entry.transport === 'sse')
      throw new TapdError('请将 TAPD MCP 改为 stdio 或 Streamable HTTP。');
    const headers: Record<string, string> = {};
    const defined = object(entry.http_headers ?? entry.headers);
    const auth = defined.Authorization ?? defined.authorization;
    if (typeof auth === 'string') headers.Authorization = auth;
    if (entry.bearer_token_env_var === 'TAPD_ACCESS_TOKEN' && env.TAPD_ACCESS_TOKEN) {
      headers.Authorization = 'Bearer ' + env.TAPD_ACCESS_TOKEN;
    }
    return { source, web, transport: 'Streamable HTTP', url: endpoint(entry.url ?? entry.httpUrl), headers };
  }
  const command = typeof entry.command === 'string' ? entry.command : '';
  const program = basename(command).replace(/\.exe$/i, '');
  const args = entry.args ?? [];
  // Never run an arbitrary command, shell wrapper, or project-local MCP definition.
  const valid =
    (isAbsolute(command) || basename(command) === command) &&
    Array.isArray(args) &&
    ((program === 'uvx' &&
      args.length === 1 &&
      typeof args[0] === 'string' &&
      /^mcp[-_]server[-_]tapd(?:==\d+\.\d+\.\d+)?$/.test(args[0])) ||
      (program === 'mcp-server-tapd' && args.length === 0));
  if (!valid) throw new TapdError('请使用 uvx mcp-server-tapd、mcp-server-tapd 或 Streamable HTTP 配置。');
  if (!values.TAPD_ACCESS_TOKEN && !(values.TAPD_API_USER && values.TAPD_API_PASSWORD)) {
    throw new TapdError('TAPD MCP 缺少凭据，请在所选配置的 env 中设置 TAPD_ACCESS_TOKEN。');
  }
  values.TAPD_BASE_URL = web;
  values.TAPD_API_BASE_URL = endpoint(values.TAPD_API_BASE_URL, apiUrl).href.replace(/\/$/, '');
  values.PYTHONIOENCODING = 'utf-8';
  return { source, web, transport: 'stdio', command, args, env: values };
}

async function fromFile(path: string, source: FileSource, env: NodeJS.ProcessEnv): Promise<Config | null> {
  const handle = await open(path, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw new TapdError(`无法读取${sources[source]}的 MCP 配置，请检查文件权限。`);
  });
  if (!handle) return null;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new TapdError('MCP 配置必须是 4 MiB 以内的普通文件。');
    const raw = (await handle.readFile('utf8')).replace(/^\uFEFF/, '');
    const data = source === 'codex' ? parse(raw).mcp_servers : object(JSON.parse(raw)).mcpServers;
    const servers = object(data);
    for (const name of names) {
      if (!Object.hasOwn(servers, name)) continue;
      const row = object(servers[name]);
      if (row.enabled === false || row.disabled === true) continue;
      return normalize(source, row, env);
    }
    return null;
  } catch (error) {
    if (error instanceof TapdError) throw error;
    throw new TapdError(`${sources[source]}的 MCP 配置格式有误，请检查后重试。`);
  } finally {
    await handle.close();
  }
}

export async function loadConfig(source: Source, home = homedir(), env = process.env): Promise<Config> {
  const files: Record<FileSource, string> = {
    file: join(home, '.config', 'tapd', 'mcp.json'),
    codex: join(env.CODEX_HOME && isAbsolute(env.CODEX_HOME) ? env.CODEX_HOME : join(home, '.codex'), 'config.toml'),
    pi: join(
      env.PI_CODING_AGENT_DIR && isAbsolute(env.PI_CODING_AGENT_DIR)
        ? env.PI_CODING_AGENT_DIR
        : join(home, '.pi', 'agent'),
      'mcp.json',
    ),
  };
  let firstError: unknown;
  for (const id of ['file', 'codex', 'pi'] as const) {
    if (source !== 'auto' && source !== id) continue;
    try {
      const config = await fromFile(files[id], id, env);
      if (config) return config;
    } catch (error) {
      firstError ??= error;
    }
  }
  if (source === 'environment' || (source === 'auto' && (env.TAPD_ACCESS_TOKEN || env.TAPD_API_USER))) {
    return normalize('environment', { command: 'uvx', args: ['mcp-server-tapd'] }, env);
  }
  if (firstError) throw firstError;
  throw new TapdError('没有找到已启用的 TAPD MCP，请检查配置来源或添加 mcp-server-tapd。');
}
