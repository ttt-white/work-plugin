import { narrativeLines } from './conclusions.mjs';
import { isGuide } from './paths.mjs';
import { canon } from './markdown.mjs';
import { analyze, publicHit } from './search.mjs';

// Classify the new question, not a long question inherited by a short follow-up.
export const procedureIntent = (question) =>
  /操作步骤|步骤和流程|操作指南|整体流程|完整流程|业务流程|流程图|具体步骤|详细步骤|核对清单|操作清单|从(?:零|头|基础数据)开始|如何.{0,12}创建|怎么.{0,12}(?:新建|创建)|(?:给出|说明|梳理|列出|需要哪些|有哪些|怎么走|怎样走).{0,20}(?:流程|步骤)|(?:创建|操作|使用|配置|上线|申请|办理|审批|生产|发布)流程/.test(
    question,
  );
const heading = (row) =>
  row.heading
    .split(' › ')
    .at(-1)
    .replace(/^(?:[一二三四五六七八九十]+、|第.{1,3}步\s*|\d+[.、]\s*)/, '')
    .trim();
const topic = (title) =>
  title
    .replace(/^(?:CPS|DMP|FMS)\s*/i, '')
    .replace(/操作指南$|使用指南$/, '')
    .trim();
const core = (s) =>
  s.replace(/如何|一个|完整|说明|新建|创建|操作|步骤|流程|开始|详细|需要|管理|指南|从零|基础数据/g, ' ');

// A question about the whole process needs prerequisites and verification
// from the same procedure. Ordinary top-k search deliberately caps one file at
// two chunks, which drops these sections even from an exact title match.
export function procedureHits(retriever, request, initial) {
  if (request.layer === 'code' || !initial.hits.some((h) => h.layer !== 'code')) return initial;
  const a = analyze(request);
  const catalog = retriever.db
    .prepare(
      'SELECT d.path,d.title,d.system,d.module,d.alias,d.kind FROM docs d WHERE ' +
        a.scope +
        " AND d.layer='current' AND d.kind NOT IN ('tech','nav')",
    )
    .all();
  const terms = analyze({ query: core(request.query) }).base;
  const overlap = (text) => terms.filter((t) => canon(text).includes(t)).length;
  const score = (doc) =>
    overlap(doc.title) * 2 + overlap(doc.alias + ' ' + doc.module) + Number(a.named.includes(doc.system)) * 2;
  const ranked = catalog
    .filter((d) => topic(d.title).length >= 2 && a.q.includes(canon(topic(d.title))))
    .sort((x, y) => score(y) - score(x));
  const guide = ranked.find((d) => isGuide(d.path));
  const anchor = guide || ranked[0] || catalog.find((d) => d.path === initial.hits[0]?.path && overlap(d.title));
  if (!anchor) return initial;
  const chunks = retriever
    .children({ path: anchor.path }, a, 480)
    .filter((r) => r.tag !== 'tech' && !/参考资料|本地业务参考|相关文档|技术索引|接口清单/.test(r.heading));
  const sections =
    /使用流程|操作流程|操作步骤|操作说明|前置|准备|注意事项|验收|示例|状态流转|创建|新建|业务用途|数据与规则/;
  const relevant = chunks.filter((r) => guide || sections.test(heading(r)));
  if (!relevant.length) return initial;
  const ordered = relevant
    .slice(0, guide ? 16 : 8)
    .sort((x, y) => x.start - y.start)
    .map((r) => publicHit({ ...r, reason: '流程章节' }, a));
  const other = initial.hits.filter((h) => h.path !== anchor.path);
  const code = other.filter((h) => h.layer === 'code');
  // Fetch referenced business pages even when a question never named them.
  // A shared menu title on a different line is not a prerequisite.
  const joined = relevant.map((r) => r.body).join(' ');
  const links = new Set(
    retriever.db
      .prepare('SELECT dst FROM edges WHERE src=?')
      .all(anchor.path)
      .map((e) => e.dst),
  );
  const related = catalog
    .filter(
      (d) =>
        d.system === anchor.system &&
        d.path !== anchor.path &&
        d.title.length >= 2 &&
        d.title !== anchor.title &&
        !isGuide(d.path) &&
        (links.has(d.path) || joined.includes(d.title)),
    )
    .map((d) => ({
      ...d,
      priority:
        Number(links.has(d.path)) * 4 +
        Number(joined.includes(d.title)) * 3 +
        Number(d.module === anchor.module) * 2 +
        Number(d.kind === 'topic'),
    }))
    .filter((d) => d.priority >= 4)
    .sort((a, b) => b.priority - a.priority || b.title.length - a.title.length)
    .filter((d, i, list) => list.findIndex((x) => x.title === d.title) === i)
    .slice(0, 10);
  const supporting = [];
  for (const doc of related) {
    const rows = retriever
      .children({ path: doc.path }, a, 480)
      .filter((r) => r.tag === 'business' && sections.test(heading(r)));
    const piece = rows.find((r) => /使用流程|操作步骤|操作说明/.test(heading(r))) || rows[0];
    if (piece) supporting.push(publicHit({ ...piece, reason: '流程关联' }, a));
  }
  const docs = other.filter(
    (h) =>
      h.layer !== 'code' &&
      h.title !== anchor.title &&
      (h.system === anchor.system || a.named.includes(h.system)) &&
      (h.module === anchor.module || links.has(h.path)) &&
      !supporting.some((x) => x.id === h.id || (x.title === h.title && x.path !== h.path)),
  );
  const hits = [...ordered, ...code.slice(0, 4), ...supporting, ...docs, ...code.slice(4)].slice(0, 22);
  return { ...initial, hits, supported: !!guide || initial.supported };
}

const clean = (line) =>
  line
    .trim()
    .replace(/^[-*]\s+(?:\[[ xX]\]\s*)?|^>\s*/, '')
    .replace(/!?(?:\[([^\]]*)\]\([^)]+\))/g, '$1')
    .replace(/\*\*|\x60/g, '')
    .replace(/^\|\s*|\s*\|$/g, '')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/\[(\d+)\]/g, '［$1］')
    .trim();
export function procedurePassages(rows) {
  const candidates = [];
  let remaining = 51000;
  for (const [index, row] of rows.entries()) {
    const code = row.layer === 'code';
    const raw = code?row.raw.split('\n'):narrativeLines(row.raw);
    const divider = /^\s*\|[-\s|:]+\|\s*$/;
    const lines = raw
      .filter(
        (s, i) => s.trim() && (code || (!divider.test(s) && !divider.test(raw[i + 1] || '') && !/^\s*\x60{3}/.test(s))),
      )
      .map((s) => (code ? s.replace(/\[(\d+)\]/g, '［$1］') : clean(s)))
      .filter(Boolean);
    const title = (
      code ? '项目源码 / ' + row.title : [row.system, row.module, row.heading].filter(Boolean).join(' / ')
    ).slice(0, 190);
    const entry = { id: index + 1, title, lines: [] };
    let size = 0;
    for (const line of lines) {
      const text = line.slice(0, 660);
      if (size + text.length > 1140) break;
      size += text.length;
      entry.lines.push(text);
    }
    const bytes = Buffer.byteLength(JSON.stringify(entry)) + 1;
    if (bytes > remaining) break;
    candidates.push(entry);
    remaining -= bytes;
  }
  return candidates;
}

// Use data records only. The model never supplies executable HTML, file paths,
// links, progress counts, or the target of a citation. Unverifiable quotations
// fall back to their cited line. Display the line's original condition intact.
const kinds = new Set(['intro', 'check', 'step', 'example', 'note', 'state', 'finish']);
const cutLabel = (s) =>
  s
    .trim()
    .replace(/^[\d]+[.、]\s*/, '')
    .replace(/[，。！？、：:]+$/, '')
    .trim();
const fragment = (s, source) =>
  typeof s === 'string' && s.length >= 2 && s.length <= 36 && source.includes(s) && !/[\r\n<>\[\]]/.test(s)
    ? cutLabel(s)
    : '';
const sentences = (line) => line.split(/(?<=[。！？])\s*/).filter(Boolean);
export function readRecords(text, candidates) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 23400) return [];
  const lines = text
    .trim()
    .replace(/^\x60{3}(?:jsonl?|ndjson)?\s*|\s*\x60{3}$/gi, '')
    .split('\n');
  const records = [],
    seen = new Set();
  for (const token of lines.slice(0, 80)) {
    if (!token.trim()) continue;
    let value;
    try {
      value = JSON.parse(token);
    } catch {
      continue;
    }
    const { kind, id, line, title, text: quote, variant, requires } = value ?? {};
    if (!kinds.has(kind) || !Number.isSafeInteger(id) || !Number.isSafeInteger(line) || line < 1) continue;
    const entry = candidates[id - 1],
      source = entry?.lines[line - 1];
    if (!source || !source.trim() || source.includes('已隐藏敏感行')) continue;
    const key = JSON.stringify([kind, id, line, variant, requires]);
    if (seen.has(key)) continue;
    const label = fragment(title, entry.title + ' ' + source);
    const wanted = typeof quote === 'string' ? quote.trim() : '';
    const state = kind === 'state' && /^[^「」\s]{2,12}$/.test(wanted) && source.includes('「' + wanted + '」');
    const text = state || sentences(source).includes(wanted) ? wanted : source;
    const item = { kind, ref: id, title: label, text };
    if (kind === 'check') {
      const option = fragment(variant, text),
        extra = fragment(requires, text);
      if (option) item.variant = option;
      if (extra) item.requires = extra;
    }
    records.push(item);
    seen.add(key);
    if (records.length >= 50) break;
  }
  return records;
}

const requirement = /^(?:启用|开启|使用|已启用|已开启|现场采用)\s*([A-Z][A-Z0-9_-]{1,15})(?:\s|后|时|的|方|排|才)/;
const compact = (line) => line.replace(/^\d+[.、]\s*|^\d+ · /, '').trim();
const parts = (line) => compact(line).split(' · ');
const sectionNumber = (row) => row.heading.split(' › ')[1]?.replace(/^[一二三四五六七八九十]+、/, '') || heading(row);
const firstSentence = (text) => sentences(text)[0] || text;
const labelFor = (row, line) => {
  const [first] = parts(line);
  if (line.includes(' · ') && first.includes(' → ') && first.length <= 48)
    return first.split(' → ').at(-1).slice(0, 16);
  const lead = first.split('。')[0];
  return lead.length <= 14 && (line.includes(' · ') || first.includes('。 ')) ? cutLabel(lead) : heading(row);
};
function checkItems(row, ref, line) {
  const title = sectionNumber(row),
    body = parts(line);
  const text = body.length > 1 ? body[1] : body[0];
  // A table can declare alternative modes as consecutive quoted clauses.
  const choices = sentences(text)
    .map((s) => ({ s, option: /^「([^」]{2,14})」/.exec(s)?.[1] }))
    .filter((o) => o.option);
  if (choices.length >= 2)
    return choices.map(({ s, option }) => ({ kind: 'check', title, ref, text: s, variant: option }));
  const condition = sentences(text).find((s) => requirement.test(s));
  const flag = condition?.match(requirement)?.[1];
  const detail = body.length > 1 && body[0].length <= 28 ? body[0].split(' → ').at(-1) + ' · ' : '';
  const sections = sentences(text);
  const main =
    sections[0]?.length <= 9 && sections.length > 1 && sections[1].length < 85
      ? sections.slice(0, 2).join(' ')
      : firstSentence(text);
  const base = { kind: 'check', title, ref, text: detail + main };
  if (!flag) return [base];
  return [
    ...(condition !== sections[0] && sections[0].length > 10 ? [base] : []),
    { kind: 'check', title, ref, text: detail + condition, requires: flag },
  ];
}

// Offline reading works even without an inference runtime. Follow the source's
// headings and numbered instructions, keeping examples and rule tables distinct.
function outline(rows, candidates) {
  const items = [],
    states = new Map();
  let stepCount = 0;
  for (const [i, c] of candidates.entries()) {
    const row = rows[i];
    if (row.reason !== '流程章节' || row.layer === 'code') continue;
    const group = heading(row),
      ref = i + 1;
    const intro = !row.heading.includes(' › ') || /业务用途/.test(group);
    const troubleshooting = /常见问题|异常|排查|疑问|FAQ/.test(group);
    const examples = /示例|案例/.test(group) || row.kind === 'code';
    for (const line of c.lines) {
      if (intro) {
        if (!items.length) items.push({ kind: 'intro', ref, text: firstSentence(line) });
        else if (/→.+→/.test(line)) items.push({ kind: 'intro', ref, text: line });
        if (/(?:只需|即可|建成|创建成功|完成后)/.test(line))
          items.push({ kind: 'finish', ref, text: firstSentence(line) });
        continue;
      }
      if (examples || /^[A-Za-z]{1,8}\d{1,6} · /.test(line)) {
        items.push({ kind: 'example', ref, text: line });
        continue;
      }
      if (troubleshooting) {
        items.push({ kind: 'note', ref, text: line });
        continue;
      }
      const table = line.includes(' · ');
      const ordered = /^\d+(?:[.、]| · )/.test(line);
      const task =
        row.raw.includes('[ ]') || /^(?:进入|打开|选择|点击|新建|确认|切换|配置|检查|填写|保存|在「)/.test(line);
      const field = table && !ordered && /信息|字段|表单|参数/.test(group);
      const action = ordered || task || (table && !field && /流程|准备|步骤|操作|验收/.test(group));
      if (field && !items.some((r) => r.ref === ref && r.kind === 'step')) {
        const text = c.lines.map((l) => parts(l)[0]).join('、') + '。 ' + parts(c.lines[0])[1];
        items.push({ kind: 'step', title: group, text, ref });
      }
      if (action && !field) {
        const title = labelFor(row, line);
        const detail = compact(line).replace(/^[^。]{1,14}。\s+(?=\S)/, (lead) =>
          cutLabel(lead) === title ? '' : lead,
        );
        const sentencesInStep = sentences(detail);
        const text = sentencesInStep.slice(0, 2).join(' ');
        items.push({
          kind: 'step',
          title,
          text: text.startsWith(title + ' · ') ? text.slice(title.length + 3) : text,
          ref,
        });
        stepCount++;
      }
      if (action || field) items.push(...checkItems(row, ref, line));
      if (/必须|必填|至少|不得|不能|禁止|中途退出|默认为|确定.{0,5}产线|优先级越/.test(line)) {
        const key = sentences(compact(line)).find((s) =>
          /必须|必填|至少|不得|不能|禁止|中途退出|默认为|确定.{0,5}产线|优先级越/.test(s),
        );
        if (key) items.push({ kind: 'note', text: key, ref });
      }
      for (const m of line.matchAll(
        /(?:状态为|状态是|刷新后应为|成功后应为|确认为|确认.{0,6}为|变为)「([^」]{2,8})」|「([^」]{2,8})」状态/g,
      )) {
        const state = m[1] || m[2];
        if (!/[→/]/.test(state) && !states.has(state)) states.set(state, ref);
      }
    }
  }
  if (states.size >= 2) for (const [text, ref] of states) items.push({ kind: 'state', text, ref });
  if (stepCount < 2) return [];
  const steps = items.filter((x) => x.kind === 'step');
  if (steps.length > 15) condenseSteps(items, steps);
  const variantNames = [...new Set(items.map((item) => item.variant).filter(Boolean))];
  const groups = new Map();
  const exceptions = [];
  const reduced = items.filter((item) => {
    if (item.kind !== 'check') return true;
    item.variant ??= variantNames.find(
      (name) => item.text.includes(name + '单') && !variantNames.some((v) => v !== name && item.text.includes(v)),
    );
    // Only split an explicit two-way exception in the cited instruction.
    if (!item.variant && variantNames.length === 2) {
      const line = candidates[item.ref - 1].lines.find((line) => line.includes(firstSentence(item.text)));
      const alternative = variantNames.find((v) => line?.includes('做' + v + '工单时，可直接'));
      if (alternative) {
        item.variant = variantNames.find((v) => v !== alternative);
        exceptions.push({
          kind: 'check',
          title: item.title,
          ref: item.ref,
          variant: alternative,
          text: sentences(line).find((s) => s.includes('做' + alternative + '工单时，可直接')),
        });
      }
    }
    if (item.variant || item.requires) return true;
    if (!groups.has(item.title)) groups.set(item.title, []);
    groups.get(item.title).push(item);
    return false;
  });
  // Balance the stages. A long setup table must not hide the final checks.
  const picks = new Set(reduced);
  for (const group of groups.values()) {
    if (group.length <= 8) group.forEach((x) => picks.add(x));
    else {
      const unique = new Map();
      for (const item of group) {
        if (!unique.has(item.ref)) unique.set(item.ref, []);
        unique.get(item.ref).push(item);
      }
      for (const options of unique.values()) {
        const preferred = options.find((x) => /确认|核对|至少|必须|选择/.test(x.text)) || options[0];
        if (
          [...picks].filter((r) => r.kind === 'check' && r.title === preferred.title && !r.variant && !r.requires)
            .length < 4
        )
          picks.add(preferred);
      }
      picks.add(group.at(-1));
      for (const item of group) {
        if (group.filter((x) => picks.has(x)).length >= 5) break;
        if (/新建|关联|选择|配置|启用|^建/.test(item.text)) picks.add(item);
      }
    }
  }
  return [...items.filter((x) => picks.has(x)), ...exceptions];
}

// Prefer a short ordered overview when one guide has many substeps. The
// complete paragraph and neighboring steps remain available by citation.
function condenseSteps(items, steps) {
  let last;
  for (const item of steps) {
    if (last && item.ref === last.ref && item.title === last.title && last.text.length + item.text.length <= 180) {
      last.text += ' ' + item.text;
      items.splice(items.indexOf(item), 1);
    } else {
      last = item;
      if (item.text.length > 180) last.text = firstSentence(item.text);
    }
  }
}

function normalize(records, rows) {
  const seen = new Set();
  return records.flatMap((record) => {
    const { kind, ref, variant, requires } = record,
      row = rows[ref - 1];
    const line = record.text;
    if (!row || !line) return [];
    const key = JSON.stringify([kind, line, variant, requires]);
    if (seen.has(key)) return [];
    seen.add(key);
    if (kind === 'check' && !variant && !requires) {
      return checkItems(row, ref, line).map((item) => ({ ...item, title: record.title || item.title }));
    }
    if (kind === 'step') {
      const title = record.title || labelFor(row, line);
      const detail = compact(line);
      return [{ ...record, title, text: detail.startsWith(title + ' · ') ? detail.slice(title.length + 3) : detail }];
    }
    if (kind === 'check' && !record.title) return [{ ...record, title: sectionNumber(row) }];
    return [record];
  });
}
export function structuredAnswer(rows, candidates, { text, partial = false } = {}) {
  const provided = text ? normalize(readRecords(text, candidates), rows) : [];
  const fallback = partial ? [] : outline(rows, candidates);
  const hasSteps = provided.filter((r) => r.kind === 'step').length >= 2;
  if (!partial && !hasSteps && !fallback.length) {
    if (!provided.length) return;
    const answer = provided
      .slice(0, 3)
      .map((r) => r.text + ' [' + r.ref + ']')
      .join('\n');
    return { answer, supported: true, fromModel: true };
  }
  const take = (kind, max) => {
    const chosen = provided.filter((r) => r.kind === kind);
    return (
      chosen.length && (kind !== 'step' || hasSteps || partial) ? chosen : fallback.filter((r) => r.kind === kind)
    ).slice(0, max);
  };
  const steps = take('step', 32);
  let checks = take('check', 40);
  // Keep the guide's complete set of choices when a model selects only
  // one branch. Preserve its additional checks outside those sections.
  const sourceChecks = fallback.filter((r) => r.kind === 'check');
  if (sourceChecks.some((r) => r.variant || r.requires)) {
    const branches = sourceChecks.filter((r) => r.variant || r.requires);
    const extra = checks.filter(
      (r) => !r.variant && !r.requires && !branches.some((b) => b.ref === r.ref && r.text.includes(b.text)),
    );
    checks = [...branches, ...extra].slice(0, 40).sort((a, b) => a.ref - b.ref);
  }
  if (!checks.length && !partial && steps.length > 1)
    checks = steps.map((r) => ({
      ...r,
      kind: 'check',
      title: sectionNumber(rows[r.ref - 1]),
      text: firstSentence(r.text),
    }));
  const states = take('state', 10);
  const items = [
    ...take('intro', 2),
    ...checks,
    ...steps,
    ...take('example', 10),
    ...take('note', 8),
    ...states,
    ...take('finish', 1),
  ];
  if (!items.length) return;
  const guide = rows.findIndex((r) => isGuide(r.path) && r.reason === '流程章节');
  const procedure = {
    title: topic(rows[guide >= 0 ? guide : 0].title),
    guide: guide < 0 ? undefined : guide + 1,
    items,
  };
  const answer = items
    .map((r) => (r.kind === 'check' ? '[ ] ' : '') + (r.title ? r.title + ' · ' : '') + r.text + ' [' + r.ref + ']')
    .join('\n');
  return { procedure, answer, supported: true, fromModel: provided.length > 0 };
}
