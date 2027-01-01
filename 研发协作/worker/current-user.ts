import type { Config } from './config.ts';
import { record, value } from './data.ts';

// MCP HTTP authorization may belong to the gateway rather than TAPD. Only
// send the explicitly configured TAPD token to its configured API endpoint.
export async function currentUser(config: Config, signal: AbortSignal): Promise<string> {
  if (config.transport !== 'stdio') return '';
  const token = config.env.TAPD_ACCESS_TOKEN;
  if (!token) return value(config.env.CURRENT_USER_NICK);
  try {
    const response = await fetch(config.env.TAPD_API_BASE_URL + '/users/info', {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
    if (!response.ok) return '';
    const body = record(await response.json());
    if (![1, '1', true, 200, '200'].includes(body.status as number)) return '';
    const nick = record(body.data).nick;
    return typeof nick === 'string' && nick.trim().length <= 256 ? nick.trim() : '';
  } catch {
    signal.throwIfAborted();
    return '';
  }
}
