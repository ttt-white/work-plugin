import { citedConclusion, narrativeLines, outlineConclusion, excerptConclusion } from './conclusions.mjs';
import { answerProof, evidence, insufficient, staticNote } from './answers.mjs';
import { hash } from './paths.mjs';
import { Retriever } from './search.mjs';
import { procedureHits, procedurePassages, structuredAnswer } from './procedure.mjs';
import { retrieve } from './project-source.mjs';

// Keep file names, digests, line positions, source links and previous results
// out of the host request. Only send bounded passages in the selected scope.
function passages(rows, question) {
  return rows.map((row, index) => {
    const [proof] = answerProof([row], question);
    return {
      id: index + 1,
      title: proof.出处,
      lines: (row.layer==='code'?proof.片段.split('\n'):narrativeLines(proof.片段)).map(line => row.layer==='code'?line.replace(/\[(\d+)\]/g, '［$1］'):line.trim().replace(/^\|\s*|\s*\|$/g, '').replace(/\s+\|\s+/g, ' · ')
        .replace(/\[(\d+)\]/g, '［$1］').trim()).filter(Boolean),
    };
  });
}

function selection(text, candidates) {
  if (typeof text !== 'string' || text.length > 8192) return null;
  let value;
  try {
    value = JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1'));
  } catch { return null; }
  const { matches, terms = [] } = value ?? {};
  if (!Array.isArray(matches) || matches.length > candidates.length || !Array.isArray(terms) || terms.length > 5) return null;
  const used = new Set();
  for (const match of matches) {
    const { id, line = 0 } = match ?? {};
    if (!Number.isSafeInteger(id) || !candidates[id - 1] || used.has(id) ||
        !Number.isSafeInteger(line) || line < 0 || line > candidates[id - 1].lines.length) return null;
    used.add(id);
  }
  // Expansion terms are data for the existing tokenizer, never SQL or new scopes.
  if (!terms.every(t => typeof t === 'string' && /^[\p{L}\p{N}._/-]{2,32}$/u.test(t))) return null;
  return { matches, terms: [...new Set(terms)] };
}

// Work confirmation may outlive a sync, a file change, or even the Worker.
// Rebuild and verify the same evidence after the round trip, without keeping
// a transaction, native model lock or any review state open during approval.
export async function hostSearch(db, config, request, { reply, signal, first, projects, documents, prepared }) {
  const retriever = new Retriever(db, config);
  const limit = request.limit;
  const key = JSON.stringify([request, projects?.revision, retriever.generation, config.depth, documents]);
  // Reuse the bounded set of hit IDs for deltas, never a cached excerpt as
  // proof. Resolve the IDs and verify current bytes again on every update.
  const cached = reply && prepared?.get(reply.snapshot);
  if (cached && cached.key !== key) throw Error('检索范围或原文已变化，请重新检索。');
  let initial = cached?.initial;
  if (!initial) {
    initial = await retrieve(retriever,projects,{ ...request, limit: Math.max(limit, config.depth) }, {
      signal, documents, replay:!!reply, first: (hits, ms) => first?.(hits.slice(0, limit), ms),
    });
    if(request.procedure && documents)initial=procedureHits(retriever,request,initial);
  }
  await Promise.resolve();
  signal.throwIfAborted();
  const rows = evidence(db, config.root, initial.hits, projects).map((r,i)=>({...r,reason:initial.hits[i].reason}));
  const candidates = request.procedure ? procedurePassages(rows) : passages(rows.slice(0, config.depth), request.query);
  const snapshot = hash(JSON.stringify([key, initial.hits.map(h => [h.id, h.digest]), candidates]));
  const result = { ...initial, hits: request.procedure?initial.hits:initial.hits.slice(0,limit),warnings:[...initial.warnings] };
  if (!reply) {
    if(prepared){
      prepared.set(snapshot,{initial,key});
      while(prepared.size>16)prepared.delete(prepared.keys().next().value);
    }
    const guide=request.procedure&&initial.supported?structuredAnswer(rows,candidates):undefined;
    const fallback=request.synthesis?{answer:outlineConclusion(guide)||excerptConclusion(candidates),supported:!!candidates.length}:guide;
    return { result, snapshot, question: request.query, candidates, procedure:request.procedure, fallback };
  }
  if (reply.snapshot !== snapshot) throw Error('检索范围或原文已变化，请重新检索。');
  if(request.synthesis&&!request.searchOnly){
    const selected=selection(reply.text,candidates);
    const legacy=selected?.matches.flatMap(({id,line})=>candidates[id-1]?.lines[line-1]?[candidates[id-1].lines[line-1]+' ['+id+']']:[]).join('\n');
    const answer=citedConclusion(legacy||reply.text,candidates,{partial:reply.partial===true});
    if(answer)return {...result,hits:initial.hits.slice(0,candidates.length),answer,engine:'work',supported:true};
    if(reply.partial)return {...result,hits:initial.hits.slice(0,candidates.length)};
    const guide=request.procedure?structuredAnswer(rows,candidates):undefined;
    return {...result,hits:initial.hits.slice(0,candidates.length),answer:outlineConclusion(guide)||excerptConclusion(candidates),supported:!!candidates.length};
  }
  if(request.procedure && initial.supported){
    const guide=structuredAnswer(rows,candidates,{text:reply.text,partial:reply.partial===true});
    if(guide)return {...result,...guide,engine:guide.fromModel?'work':result.engine,
      note:guide.fromModel?'根据所引资料整理，核对进度仅保留在本次对话中。':'已按本机原文章节整理，可点击引用核对。'};
  }
  const selected = selection(reply.text, candidates);
  if (!selected) return { ...result, warnings: [...result.warnings, 'Work 模型未返回有效的检索结果，仅显示本机检索结果。'] };
  const { matches, terms } = selected;
  const ranked = matches.slice(0, limit).map(({ id }) => ({ ...initial.hits[id - 1], reason: 'Work 模型精排' }));
  const lines = [];
  for (const [index, { id, line }] of matches.slice(0, request.searchOnly ? 0 : limit).entries()) {
    if (!line || lines.length >= 3) continue;
    // The model can select an existing line but cannot supply a statement or
    // citation. Renumber references after sorting, even for sparse selections.
    const text = candidates[id - 1].lines[line - 1];
    if (text) lines.push(text + ' [' + (index + 1) + ']');
  }
  const seen = new Set(ranked.map(h => h.id));
  if (!matches.length && terms.length && !initial.exact) {
    const expanded = await retrieve(retriever,projects,{ ...request, query: terms.join(' ') }, { signal,documents });
    if (expanded.generation !== initial.generation) throw Error('索引已更新，请重新检索');
    for (const hit of expanded.hits) {
      ranked.push({ ...hit, reason: 'Work 扩展检索' });
      seen.add(hit.id);
    }
    result.terms = [...new Set([...initial.terms, ...expanded.terms])];
    result.timing.total += expanded.timing.total;
    if (ranked.length) {
      evidence(db, config.root, ranked,projects);
      result.warnings.push('已用 Work 建议的关键词补充检索，请核对新增原文。');
    }
  }
  result.hits = [...ranked, ...initial.hits.filter(h => !seen.has(h.id))].slice(0, limit);
  if (request.searchOnly) return { ...result, engine: 'work', supported: !!ranked.length };
  return {
    ...result, engine: 'work', supported: !!lines.length,
    answer: lines.join('\n') || (ranked.length ? '找到了相关资料，暂时没有可直接引用的答案。请查看下方原文。' : insufficient),
    note: lines.length ? staticNote : undefined,
  };
}
