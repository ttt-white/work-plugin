import { getPanelAPI, type JSONValue } from '../src/sdk.ts';
import type { Request, Requests, Responses } from '../shared/rpc.ts';

export const api = getPanelAPI();
export const workerHint = '请在 Work 的插件详情中信任并启动构建中心 Worker，然后重新连接。';
export function message(e: unknown) {
  return e instanceof Error ? e.message : '请求失败，请重试。';
}
export const request: Request = async <K extends keyof Requests>(name: K, input: Requests[K], signal?: AbortSignal) => {
  if (!api.host.has('plugin.request')) throw Error(workerHint);
  let result: { value?: Responses[K]; error?: string };
  try {
    result = (await api.plugin.request('build.' + name, input as JSONValue, { signal })) as typeof result;
  } catch {
    throw Error(name === 'start' ? '未收到提交结果，请先查看执行记录和 Jenkins，切勿重复提交。' : workerHint);
  }
  if (result?.error || result?.value === undefined) throw Error(result?.error || 'Worker 返回内容不完整，请重新连接。');
  return result.value;
};
