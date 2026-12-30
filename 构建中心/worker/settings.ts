import { z } from 'zod';
import type { WorkerAPI } from '../src/sdk.ts';
import { BuildError, ensure } from '../shared/builds.ts';
import { connectionKey, type ConnectionInfo, type ConnectionSettings, type ConnectionUpdate } from '../shared/connection.ts';

const url = z.string().trim().min(1).max(2048);
const authorization = z.string().max(8192).regex(/^[^\p{Cc}\p{Cf}]*$/u).trim();
export const connectionInput = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('local') }),
  z.strictObject({
    mode: z.literal('plugin'), url, authorization: authorization.optional(), clearAuthorization: z.boolean().optional(),
  }),
]);
const stored = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('local') }),
  z.strictObject({ mode: z.literal('plugin'), url, authorization }),
]);
export function connectionURL(address: string) {
  const parsed = URL.parse(address);
  ensure(
    parsed && !/[\p{Cc}\p{Cf}]/u.test(address) && !parsed.username && !parsed.password && !parsed.hash && !parsed.search &&
      (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname))),
    '请为 Jenkins MCP 配置不含凭据和查询参数的 HTTPS 地址；本机回环服务可使用 HTTP。',
  );
  return parsed;
}
export function createSettings(work: Pick<WorkerAPI, 'host' | 'storage'>) {
  async function read(): Promise<ConnectionSettings> {
    ensure(work.host.has('storage.get'), '请允许构建中心使用插件私有存储。');
    const raw = await work.storage.get(connectionKey);
    if (raw == null) return { mode: 'local' };
    const parsed = stored.safeParse(raw);
    ensure(parsed.success, '插件内的 MCP 配置格式有误，请打开 Jenkins 连接设置重新保存。');
    return parsed.data;
  }
  function info(value: ConnectionSettings): ConnectionInfo {
    return {
      mode: value.mode,
      url: value.mode === 'plugin' ? value.url : '',
      hasAuthorization: value.mode === 'plugin' && !!value.authorization,
    };
  }
  return {
    read,
    async info() { return info(await read()); },
    async save(input: ConnectionUpdate) {
      ensure(work.host.has('storage.set'), '请允许构建中心保存插件内的 MCP 配置。');
      let next: ConnectionSettings = { mode: 'local' };
      if (input.mode === 'plugin') {
        const address = connectionURL(input.url).href;
        const previous = await read();
        // Credentials remain bound to the saved endpoint, never carried to a new server implicitly.
        const retained = previous.mode === 'plugin' && previous.url === address ? previous.authorization : '';
        next = {
          mode: 'plugin', url: address,
          authorization: input.clearAuthorization ? '' : (input.authorization || retained),
        };
      }
      try { await work.storage.set(connectionKey, next); }
      catch { throw new BuildError('未能保存 MCP 配置，请检查插件存储权限后重试。'); }
      return info(next);
    },
  };
}
