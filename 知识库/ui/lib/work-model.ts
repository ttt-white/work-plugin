import type { KnowledgeCandidate, KnowledgeModel } from '../../src/sdk.ts';
import { api, call, type Preference, type Result, type Scope } from './kb';

export const unavailable = '当前 Work 未开放知识库模型接口。请使用支持该接口的 Work，或切回本地模型。';
export function supportsWorkModel() {
  const { host } = api();
  return !!host?.has?.('knowledge.models') && host.has('knowledge.retrieve');
}

export async function workModels(refresh = false): Promise<KnowledgeModel[]> {
  if (!supportsWorkModel()) throw Error(unavailable);
  const models = await api().host.call('knowledge.models', {refresh});
  if (!Array.isArray(models)) throw Error('Work 模型列表格式无效。');
  const seen = new Set<string>();
  return models.filter(m => {
    if (!m || typeof m.agent !== 'string' || !m.agent.trim() || typeof m.model !== 'string' || !m.model.trim() ||
        (m.label != null && typeof m.label !== 'string')) return false;
    const key = JSON.stringify([m.agent, m.model]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type Prepared = { result: Result; question: string; candidates: KnowledgeCandidate[]; snapshot: string };
type Query = Scope & { query: string; history: string[]; requestId: string; searchOnly: boolean };
export async function retrieveWithWork(
  input: Query, selected: Extract<Preference, {source:'work'}>, signal: AbortSignal, ready: (result: Result) => void,
): Promise<Result> {
  const { agent, model } = selected;
  const request = { ...input, agent, model };
  const { result, question, snapshot, candidates } = await call<Prepared>('prepare', request, signal);
  signal.throwIfAborted();
  const original = (message: string) => ({ ...result, warnings: [...result.warnings, message + ' 仅显示本机检索结果。'] });
  if (!supportsWorkModel()) return original(unavailable);
  ready(result);
  let response;
  try {
    // Only these fields cross into Work's review. The model never sees the
    // local result objects, file metadata, request token or complete history.
    response = await api().host.call('knowledge.retrieve', { agent, model, question, candidates }, { signal });
  } catch {
    signal.throwIfAborted();
    return original('Work 模型调用失败，请检查模型、登录状态和权限后重试。');
  }
  signal.throwIfAborted();
  if (response && typeof response === 'object' && 'cancelled' in response && response.cancelled) return original('已取消 Work 模型调用。');
  if (!response || typeof response !== 'object' || !('text' in response) || typeof response.text !== 'string' || response.text.length > 8192) {
    return original('Work 模型未返回有效的检索结果。');
  }
  return call<Result>('resolve', { ...request, reply: { snapshot, text: response.text } }, signal);
}
