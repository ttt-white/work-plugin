import type { KnowledgeCandidate, KnowledgeModel, KnowledgeResponse } from '../../src/sdk.ts';
import { api, call, type Preference, type Result, type Scope } from './kb';
import { readPreview, visibleAnswer, workPrompt, type Preview } from './work-output';

export const unavailable = '当前 Work 未开放模型接口。请更新 Work 并信任知识库 Worker，或切回本地模型。';
export function supportsModelStream() {
  const { host } = api();
  return !!host?.has?.('model.list') && host.has('model.generate');
}
export function supportsWorkModel() {
  const { host } = api();
  return supportsModelStream() || (!!host?.has?.('knowledge.models') && host.has('knowledge.retrieve'));
}

export async function workModels(refresh = false): Promise<KnowledgeModel[]> {
  if (!supportsWorkModel()) throw Error(unavailable);
  const { host } = api();
  const models = supportsModelStream()
    ? await host.call('model.list', { refresh })
    : await host.call('knowledge.models', { refresh });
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
  update: (result: Result) => void,
): Promise<Result> {
  const { agent, model } = selected;
  const request = { ...input, agent, model };
  const { result, question, snapshot, candidates } = await call<Prepared>('prepare', request, signal);
  signal.throwIfAborted();
  const original = (message: string) => ({ ...result, warnings: [...result.warnings, message + ' 仅显示本机检索结果。'] });
  if (!supportsWorkModel()) return original(unavailable);
  ready(result);
  const resolve = (text: string, check: AbortSignal) =>
    call<Result>('resolve', { ...request, reply: { snapshot, text } }, check);
  const preview = new AbortController();
  const checking = AbortSignal.any([signal, preview.signal]);
  // Verify once per new selection, not once per token. Keep the newest prefix
  // while the Worker rechecks the original files, scope and index generation.
  let latest: Preview | undefined, verified: Result | undefined, shown = '';
  function publish() {
    if (checking.aborted || !verified?.answer || !latest) return;
    const answer = visibleAnswer(verified.answer, latest.fragment);
    if (!answer || answer === shown || !answer.startsWith(shown)) return;
    shown = answer;
    update({...verified, answer});
  }
  function progress(next?: Preview) {
    if (checking.aborted || !next || !Array.isArray(next.matches)) return;
    const { matches } = next;
    const previous = latest?.matches ?? [];
    if (!matches.length || matches.length < previous.length || matches.length > candidates.length) return;
    const used = new Set<number>();
    for (const [i, m] of matches.entries()) {
      const prior = previous[i];
      if (!m || !Number.isInteger(m.id) || !Number.isInteger(m.line) || used.has(m.id) || m.line < 0 ||
          !candidates[m.id - 1] || m.line > candidates[m.id - 1]!.lines.length ||
          (prior && (m.id !== prior.id || m.line !== prior.line))) return;
      used.add(m.id);
    }
    latest = next;
    if (matches.length === previous.length) return publish();
    verified = undefined;
    void resolve(JSON.stringify({ matches }), checking).then(partial => {
      if (checking.aborted || matches.length !== latest?.matches.length || partial.engine !== 'work' || !partial.supported) return;
      verified = partial;
      publish();
    }).catch(() => { /* Final resolution reports a changed snapshot or missing file. */ });
  }
  let raw = '', response: KnowledgeResponse;
  const onDelta = (delta: string) => {
    if (checking.aborted || typeof delta !== 'string' || !delta || raw.length > 8192) return;
    raw += delta;
    if (raw.length <= 8192) progress(readPreview(raw));
  };
  try {
    const { host } = api();
    response = supportsModelStream()
      ? await host.call('model.generate', {agent, model, prompt:workPrompt(question, candidates, input.searchOnly)}, {
          signal, onDelta: input.searchOnly ? undefined : onDelta,
        })
      : await host.call('knowledge.retrieve', {agent, model, question, candidates}, {
          signal, onProgress: input.searchOnly ? undefined : matches => progress({ matches }),
        });
  } catch {
    signal.throwIfAborted();
    return original('Work 模型调用失败，请检查模型、登录状态和权限后重试。');
  } finally {
    preview.abort();
  }
  signal.throwIfAborted();
  if (response && typeof response === 'object' && 'cancelled' in response && response.cancelled) return original('已取消 Work 模型调用。');
  if (!response || typeof response !== 'object' || !('text' in response) || typeof response.text !== 'string' || response.text.length > 8192) {
    return original('Work 模型未返回有效的检索结果。');
  }
  return resolve(response.text, signal);
}
