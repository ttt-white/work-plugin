import type { KnowledgeCandidate, KnowledgeModel, KnowledgeResponse } from '../../src/sdk.ts';
import { api, call, type Preference, type Result, type Scope } from './kb';
import { readPreview, visibleAnswer, workPrompt, type Preview } from './work-output';

export const unavailable = '当前 Work 未开放模型接口。请更新 Work 并信任知识库 Worker，或切回本地模型。';
export function supportsModelStream() {
  const { host } = api();
  return !!host?.has?.('model.list') && host.has('model.generate');
}
export function supportsLinkedModel() {
  return supportsModelStream() && api().host.has('model.begin');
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
  return models.filter((m) => {
    if (
      !m ||
      typeof m.agent !== 'string' ||
      !m.agent.trim() ||
      typeof m.model !== 'string' ||
      !m.model.trim() ||
      (m.label != null && typeof m.label !== 'string')
    )
      return false;
    const key = JSON.stringify([m.agent, m.model]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type Prepared = {
  procedure?: boolean;
  builtin?: boolean;
  fallback?: Pick<Result, 'answer' | 'procedure' | 'supported'>;
  result: Result;
  question: string;
  candidates: KnowledgeCandidate[];
  snapshot: string;
};
type Query = Scope & { query: string; history: string[]; requestId: string; searchOnly: boolean };
export async function retrieveWithWork(
  input: Query,
  selected: Extract<Preference, { source: 'work' }>,
  signal: AbortSignal,
  ready: (result: Result) => void,
  update: (result: Result) => void,
): Promise<Result> {
  const { agent, model, effort } = selected;
  const synthesis=!input.searchOnly;
  const request = { ...input, agent, model, synthesis, structured: supportsModelStream() };
  const { host } = api();
  // Capture the submit gesture before local retrieval can outlast user activation.
  // The selection stays in this call and is never part of the model prompt.
  const linked = supportsLinkedModel();
  const [choice, { result, question, snapshot, candidates, procedure, fallback, builtin }] = await Promise.all([
    linked ? host.call('model.begin', { key: 'kb.model.v1', agent, model, ...(effort && {effort}) }, { signal }).catch(() => null) : null,
    call<Prepared>('prepare', request, signal),
  ]);
  signal.throwIfAborted();
  if(builtin)return result;
  const resolve = (text: string, check: AbortSignal, partial = false) =>
    call<Result>('resolve', { ...request, reply: { snapshot, text, partial } }, check);
  const original = async (message: string) => {
    signal.throwIfAborted();
    const current = fallback||synthesis ? await resolve('{}', signal) : result;
    return {
      ...current,
      warnings: [
        ...current.warnings,
        message,
      ],
    };
  };
  if (!supportsWorkModel()) return original(unavailable);
  if (linked && (!choice || typeof choice.selection !== 'string' || !choice.selection || !supportsLinkedModel())) {
    return original('Work 模型关联不可用，请检查所选模型后重试。');
  }
  ready(result);
  const preview = new AbortController();
  const checking = AbortSignal.any([signal, preview.signal]);
  // Verify once per new selection, not once per token. Keep the newest prefix
  // while the Worker rechecks the original files, scope and index generation.
  let latest: Preview | undefined,
    verified: Result | undefined,
    shown = '';
  function publish() {
    if (checking.aborted || !verified?.answer || !latest) return;
    const answer = visibleAnswer(verified.answer, latest.fragment);
    if (!answer || answer === shown || !answer.startsWith(shown)) return;
    shown = answer;
    update({ ...verified, answer });
  }
  function progress(next?: Preview) {
    if (checking.aborted || !next || !Array.isArray(next.matches)) return;
    const { matches } = next;
    const previous = latest?.matches ?? [];
    if (!matches.length || matches.length < previous.length || matches.length > candidates.length) return;
    const used = new Set<number>();
    for (const [i, m] of matches.entries()) {
      const prior = previous[i];
      if (
        !m ||
        !Number.isInteger(m.id) ||
        !Number.isInteger(m.line) ||
        used.has(m.id) ||
        m.line < 0 ||
        !candidates[m.id - 1] ||
        m.line > candidates[m.id - 1]!.lines.length ||
        (prior && (m.id !== prior.id || m.line !== prior.line))
      )
        return;
      used.add(m.id);
    }
    latest = next;
    if (matches.length === previous.length) return publish();
    verified = undefined;
    void resolve(JSON.stringify({ matches }), checking)
      .then((partial) => {
        if (
          checking.aborted ||
          matches.length !== latest?.matches.length ||
          partial.engine !== 'work' ||
          !partial.supported
        )
          return;
        verified = partial;
        publish();
      })
      .catch(() => {
        /* Final resolution reports a changed snapshot or missing file. */
      });
  }
  let raw = '',
    response: KnowledgeResponse;
  // Resolve completed records as they arrive. Coalesce faster model bursts
  // while a file check is pending, and ignore late previews after stop/final.
  let checked = 0,
    verifying = false;
  async function publishRows() {
    if (verifying || checking.aborted) return;
    verifying = true;
    try {
      while (!checking.aborted) {
        const end = (synthesis?/\[\d+\][。.!！\s]*$/.test(raw):raw.trimEnd().endsWith('}')) ? raw.length : raw.lastIndexOf('\n') + 1;
        if (end <= checked) break;
        checked = end;
        const part = await resolve(raw.slice(0, end), checking, true);
        if (!checking.aborted && part.answer) update(part);
      }
    } catch {
      /* Final verification will surface a missing file or changed scope. */
    } finally {
      verifying = false;
    }
  }
  const onDelta = (delta: string) => {
    if (checking.aborted || typeof delta !== 'string' || !delta || raw.length > 20000) return;
    raw += delta;
    if (raw.length <= 20000) {
      if (procedure||synthesis) void publishRows();
      else progress(readPreview(raw));
    }
  };
  try {
    response = supportsModelStream()
      ? await host.call(
          'model.generate',
          {
            agent,
            model,
            ...(effort && {effort}),
            prompt: workPrompt(question, candidates, input.searchOnly, procedure, synthesis),
            ...(choice && { selection: choice.selection }),
          },
          {
            signal,
            onDelta: input.searchOnly ? undefined : onDelta,
          },
        )
      : await host.call(
          'knowledge.retrieve',
          { agent, model, question, candidates },
          {
            signal,
            onProgress: input.searchOnly ? undefined : (matches) => progress({ matches }),
          },
        );
  } catch {
    signal.throwIfAborted();
    return original('Work 模型调用失败，请检查模型、登录状态和权限后重试。');
  } finally {
    preview.abort();
  }
  signal.throwIfAborted();
  if (response && typeof response === 'object' && 'cancelled' in response && response.cancelled)
    return original('已取消 Work 模型调用。');
  if (
    !response ||
    typeof response !== 'object' ||
    !('text' in response) ||
    typeof response.text !== 'string' ||
    response.text.length > 20000
  ) {
    return original('Work 模型未返回有效的检索结果。');
  }
  return resolve(response.text, signal);
}
