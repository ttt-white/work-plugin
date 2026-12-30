import { performance } from 'node:perf_hooks';
import { layerSQL, sysSQL, readMeta } from './corpus.mjs';
import { canon, identifiers, tokens } from './markdown.mjs';
import { modelPresent } from './paths.mjs';

const stops = new Set(
  '为什么 为何 怎么 如何 什么时候 哪些 什么 没有 不能 哪里 应该 还是 怎么办 需要 一个 是不 是否 什么情况 一下 怎么样 请问 查询 查看 问题 发生 可以 哪个 做了 已经 请帮 我想 如何 判断 通过 以及 为什 么会 有哪 这个 的是 不会 何时 根据 分别 对应 什么 原因 实现'.split(
    ' ',
  ),
);
const synonyms = [
  ['修正', '纠正', '校正'],
  ['入库', '回库'],
  ['机器人', '机械手'],
  ['下发', '交付'],
  ['机床', '机台'],
  ['工位', '站点'],
  ['次序', '顺序', '排序'],
  ['启动', '开工'],
  ['工艺', '路线'],
  ['异常', '失败', '报错'],
  ['回读', '回执'],
  ['取消', '撤销'],
  ['校验', '检查'],
  ['派工', '调度'],
  ['移动', '搬运'],
  ['旧版', '版本'],
  ['排队', '队列'],
];
const cols =
  'c.id,c.path,c.start,c.end,c.tag,c.heading,c.body,c.kind,c.caption,c.sources,c.links,d.system,d.title,d.layer,d.module,d.digest,d.revision,d.kind docKind';
const joined = ' FROM chunks c JOIN docs d ON d.path=c.path ';
const flags = (q) => ({
  tech: /接口|请求|方法名|源码|字段|表名|路由|实现|API|SQL|存哪张表|数据库|控制器/i.test(q),
  web: /独立\s*web|网页端/i.test(q),
  plugin: /宿主|插件/.test(q),
});
const excerpt = (text, terms, size = 240) => {
  if (text.length <= size) return text;
  const lower = text.toLowerCase();
  let best = 0,
    max = -1;
  for (let p = 0; p < text.length; p += Math.max(25, Math.floor(size / 3))) {
    const s = lower.slice(p, p + size);
    const n = terms.reduce((a, k) => a + Number(s.includes(k)), 0);
    if (n > max) {
      max = n;
      best = p;
    }
  }
  best = Math.min(best, text.length - size);
  return (best ? '…' : '') + text.slice(best, best + size) + (best + size < text.length ? '…' : '');
};
export function analyze(input) {
  const q = canon(input.query).slice(0, 1200);
  const named = ['CPS', 'DMP', 'FMS'].filter((s) => new RegExp('(?:^|[^a-z])' + s + '(?:[^a-z]|$)', 'i').test(q));
  const f = flags(q);
  const ids = identifiers(q)
    .filter(
      (k) =>
        k === q || (k.length >= 5 && !['delete', 'patch', 'search', 'false', 'https', 'order', 'table'].includes(k)),
    )
    .sort((a, b) => b.length - a.length)
    .slice(0, 8);
  const stripped = q.replace(
    /为什么|是怎么|如何|什么时候|怎么|哪里|哪个|哪些|什么|不会|不能|没有|为何|请问|能否|cps|dmp|fms/g,
    ' ',
  );
  const base = [...new Set(tokens(stripped).filter((t) => !stops.has(t) && t.length >= 2))].slice(0, 30);
  if (!base.length) base.push(...new Set(tokens(q).slice(0, 5)));
  const extra = [...new Set(synonyms.filter((g) => g.some((s) => q.includes(s))).flat())]
    .filter((s) => !base.includes(s))
    .slice(0, 9);
  const literal = ids.find((k) => k === q.replace(/^(get|put|post|delete|patch|head)\s+/, '').replace(/\/$/, '')) || '';
  const technical = f.tech || ids.some((s) => s.length >= 7 || s.includes('/') || s.includes('_'));
  const cross =
    named.length > 1 ||
    /回执|跨系统|联动|实物|实际位置|机器人|物理|搬运|现场|下发|机床|追踪号|投影|回流|修正|回读|派工|链路/.test(q);
  const scope = layerSQL(input.layer) + sysSQL(input.system);
  const facets =
    named.length > 1
      ? Object.fromEntries(
          named.map((s) => {
            const segment = q.split(s.toLowerCase())[1]?.split(/cps|dmp|fms/)[0] || '';
            return [s, base.filter((t) => segment.includes(t))];
          }),
        )
      : {};
  return { q, named, ids, base, extra, scope, literal, technical: !!literal || technical, cross, facets, ...f };
}
function factor(row, a) {
  const key = canon(row.title + ' ' + row.heading + ' ' + row.module);
  const content = canon(row.body);
  let hit = 0,
    head = 0;
  for (const term of a.base) {
    if (content.includes(term)) hit++;
    if (key.includes(term)) head++;
  }
  const aliases = a.extra.filter((t) => content.includes(t) || key.includes(t)).length;
  const denom = Math.max(2, Math.min(a.base.length, 9));
  let points = Math.min(1, (hit + 0.5 * head + 0.25 * aliases) / denom) * 0.42 + Math.min(0.22, head * 0.054);
  if (a.q.length >= 2 && (content.includes(a.q) || key.includes(a.q))) points += 0.19;
  if (row.docKind === 'nav') points -= 0.57;
  if (row.docKind === 'tech' && !a.technical) points -= 0.16;
  if (row.tag === 'tech') points += a.technical ? 0.09 : -0.14;
  if (row.tag === 'diagram') points -= 0.12;
  if (row.tag === 'business' && !a.technical) points += 0.12;
  if (/业务正文|业务闭环|验收场景|异常与边界|数据与规则/.test(row.heading) && !a.technical) points += 0.058;
  const ruleTable =
    row.tag === 'business' &&
    row.kind === 'table' &&
    /业务正文|业务闭环|数据与规则|使用流程|回读与|怎么核对/.test(row.heading);
  if (ruleTable && !a.technical) points += 0.19;
  if (!a.technical && /业务用途$/.test(row.heading)) points -= 0.04;
  if (row.title.length >= 3 && a.q.includes(canon(row.title))) points += 0.24;
  if (!a.technical && a.facets[row.system])
    points += Math.min(0.28, a.facets[row.system].filter((t) => content.includes(t) || key.includes(t)).length * 0.064);
  if (a.technical && row.docKind === 'topic' && row.layer === 'current') points += 0.32;
  if (a.technical && /使用的接口|接口与回读|源码与相关文档/.test(row.heading)) points += 0.17;
  if (a.technical && row.layer === 'current' && row.tag === 'business' && row.start <= 40) points += 0.12;
  if (row.layer === 'scan') points -= a.technical ? 0.03 : 0.22;
  if (a.named.length === 1 && a.named.includes(row.system)) points += 0.145;
  if (row.heading === row.title && /模块导航|产品菜单导航|返回总览|按菜单查找|按业务动线查找/.test(row.body))
    points -= 0.53;
  if (/现场问题 阅读入口|返回总览|阅读顺序 入口/.test(row.body)) points -= 0.25;
  if (a.web || a.plugin) {
    const plugin = /(?:^|\/)FMS\/plugin\//.test(row.path);
    if (row.system === 'FMS') points += plugin === a.plugin ? 0.15 : -0.15;
  }
  return { points, hit, head };
}
const order = (a, b) => b.score - a.score || a.start - b.start || a.id - b.id;
function distinct(rows, n, allowMore = true, query) {
  const out = [],
    paths = new Map(),
    keys = new Set();
  const reserve = query?.named.length > 1 && !query.technical ? query.named : [];
  const pick = (row) => {
    if (!row || out.length >= n || (paths.get(row.path) || 0) >= (allowMore ? 2 : 1)) return;
    const key = canon(row.body).slice(0, 200);
    if (keys.has(key)) return;
    keys.add(key);
    paths.set(row.path, (paths.get(row.path) || 0) + 1);
    out.push(row);
  };
  for (const system of reserve) pick(rows.find((r) => r.system === system && (r.hit >= 2 || r.head >= 2)));
  // Take the strongest evidence first. A second section may be more useful than
  // a weak result from another file, but no file can monopolise the first page.
  const later = [];
  for (const r of rows) {
    if (out.length >= n) break;
    if (paths.has(r.path)) later.push({ ...r, score: r.score - 0.12 });
    else {
      while (later.length && later[0].score >= r.score) pick(later.shift());
      pick(r);
    }
  }
  for (const r of later) pick(r);
  return out.sort(order);
}
export function publicHit(r, a) {
  const { id, path, heading, start, end, system, layer, title, revision, digest, module, tag, reason, kind, caption } =
    r;
  return {
    id,
    path,
    heading,
    start,
    end,
    system,
    layer,
    title,
    revision,
    digest,
    module,
    tag,
    kind,
    caption,
    reason: reason || '全文匹配',
    excerpt: excerpt(r.body, a.base),
    sources: JSON.parse(r.sources).slice(0, 4),
    score: +r.score.toFixed(5),
  };
}
export class Retriever {
  constructor(db, config, model = null) {
    this.db = db;
    this.config = config;
    this.model = model;
    this.chunk = db.prepare('SELECT ' + cols + joined + ' WHERE c.id=?');
    this.generation = readMeta(db, 'generation');
  }
  fullText(a, { raw = false } = {}) {
    const query = [...a.base, ...(raw ? [] : a.extra)].map((t) => '"' + t.replaceAll('"', '') + '"').join(' OR ');
    if (!query) return [];
    const weights = new Map();
    if (!raw) {
      for (const k of a.literal ? [a.literal] : a.ids) {
        const matches = this.db
          .prepare(
            'SELECT c.id FROM identifiers i JOIN chunks c ON c.id=i.chunk JOIN docs d ON c.path=d.path WHERE i.term=? AND ' +
              a.scope +
              " ORDER BY d.layer='current' DESC,d.kind='topic' DESC,c.start LIMIT 180",
          )
          .all(k);
        for (const { id } of matches) weights.set(id, Math.max(weights.get(id) || 0, k === a.ids[0] ? 1 : 0.58));
      }
    }
    const rows =
      !raw && a.literal && weights.size
        ? []
        : this.db
            .prepare(
              'SELECT w.rowid id,w.rank rank FROM words w JOIN chunks c ON c.id=w.rowid JOIN docs d ON d.path=c.path WHERE words MATCH ? AND ' +
                a.scope +
                ' ORDER BY w.rank LIMIT 240',
            )
            .all(query);
    const scored = new Map();
    for (const [i, r] of rows.entries()) {
      const b = Math.abs(r.rank) / Math.max(0.000001, Math.abs(rows[0].rank));
      scored.set(r.id, { lex: b, position: i });
    }
    for (const id of weights.keys()) if (!scored.has(id)) scored.set(id, { lex: 0, position: 999 });
    const found = [];
    for (const [id, { lex, position }] of scored) {
      const row = this.chunk.get(id);
      const exact = weights.get(id) || 0;
      const f = factor(row, a);
      const score = raw ? lex : f.points + lex * 0.5 + 0.16 / (1 + position * 0.07) + exact * 1.22;
      found.push({ ...row, ...f, lex, exact, score, reason: exact ? '标识符匹配' : '全文匹配' });
    }
    return found.sort(order);
  }
  // Pick evidence inside a semantic parent, rather than citing its generated summary.
  children(p, a, n = 2) {
    const items = this.db
      .prepare(
        'SELECT ' +
          cols +
          joined +
          ' WHERE c.path=? AND c.start BETWEEN ? AND ? AND ' +
          a.scope +
          ' ORDER BY c.start LIMIT 480',
      )
      .all(p.path, p.start || 1, p.end || 2147483647);
    return items
      .map((r) => {
        const f = factor(r, a);
        return { ...r, ...f, lex: 0, exact: 0, score: f.points };
      })
      .sort(order)
      .slice(0, n);
  }
  merge(found, semantic, a, pure = false) {
    const pool = new Map(found.map((x) => [x.id, { ...x }]));
    const best = new Map();
    for (const [i, p] of semantic.entries()) {
      const weight = 0.17 + 0.33 / (1 + i * 0.18);
      if (!best.has(p.path)) best.set(p.path, weight);
      for (const row of this.children(p, a, 2)) {
        if (pure) {
          if (!pool.has(row.id)) pool.set(row.id, { ...row, score: weight, reason: '语义召回' });
        } else if (!pool.has(row.id)) pool.set(row.id, { ...row, reason: '语义召回' });
      }
    }
    if (!pure)
      for (const row of pool.values()) {
        const bonus = best.get(row.path) || 0;
        if (bonus) {
          row.score += bonus;
          if (!row.exact && row.lex > 0) row.reason = '混合检索';
        }
      }
    return [...pool.values()].sort(order);
  }
  expand(rows, a) {
    const pool = new Map(rows.map((r) => [r.id, r])),
      targets = new Map();
    const mark = (path, weight, reason) => {
      if (!targets.has(path) || targets.get(path).weight < weight) targets.set(path, { weight, reason });
    };
    const seeds = distinct(
      rows.filter((r) => r.docKind !== 'nav'),
      5,
      false,
      a,
    );
    // A navigation hit is a pointer. It cannot stand in for the actual rule.
    const routes = rows
      .filter((r) => r.docKind === 'nav' && r.hit >= 2)
      .sort((x, y) => y.lex - x.lex)
      .slice(0, 3);
    for (const route of routes)
      for (const path of JSON.parse(route.links).slice(0, 8)) mark(path, 0.08 + route.lex * 0.24, '目录关联');
    const bridges = this.db.prepare(
      'SELECT s.dst path,s.weight,d.system FROM shared s JOIN docs d ON d.path=s.dst WHERE src=? AND d.system<>? AND ' +
        a.scope +
        ' ORDER BY s.weight DESC LIMIT 5',
    );
    const neighbors = this.db.prepare(
      'SELECT e.dst path FROM edges e JOIN docs d ON d.path=e.dst WHERE e.src=? AND ' +
        a.scope +
        " AND d.kind='topic' ORDER BY d.path LIMIT 8",
    );
    for (const [index, seed] of seeds.entries()) {
      for (const path of JSON.parse(seed.links).slice(0, 6)) mark(path, 0.16 / (1 + index), '章节引用');
      if (index <= 2) for (const edge of neighbors.all(seed.path)) mark(edge.path, 0.17 / (1 + index), '业务关联');
      if (!a.cross && !a.technical) continue;
      const links = bridges.all(seed.path, seed.system);
      for (const [position, link] of links.entries()) {
        const strength =
          (a.named.length > 1 && a.named.includes(link.system) ? 0.48 : 0.23) + Math.min(0.16, link.weight * 0.02);
        mark(link.path, strength / (1 + index * 0.22 + position * 0.3), '跨系统标识');
        if (index === 0 && position === 0)
          for (const edge of neighbors.all(link.path)) mark(edge.path, 0.13, '两跳关联');
      }
    }
    for (const [path, { weight, reason }] of [...targets].sort((x, y) => y[1].weight - x[1].weight).slice(0, 24)) {
      const match = rows.find((r) => r.path === path) || this.children({ path }, a, 1)[0];
      if (!match || match.docKind === 'nav' || (!match.hit && !match.head && !match.exact)) continue;
      pool.set(match.id, { ...match, score: match.score + weight, reason: match.exact ? match.reason : reason });
    }
    return [...pool.values()].sort(order);
  }
  async run(input, { mode = 'relations', signal, first, cache = true, strict = false } = {}) {
    const t0 = performance.now(),
      a = analyze(input),
      limit = input.limit || 8;
    const pure = mode === 'vector',
      raw = mode === 'bm25';
    const generation = readMeta(this.db, 'generation');
    const warnings = [];
    const withModel = !!this.model && !raw && mode !== 'lexical' && !(a.literal && mode === 'relations');
    const pending = withModel
      ? this.model.vector(a.q, input, signal, cache).catch((e) => {
          if (strict || signal?.aborted) throw e;
          warnings.push('向量查询失败，已保留原文检索结果');
          return [];
        })
      : Promise.resolve([]);
    const typed =
      withModel && !pure
        ? this.model.lexical(a.base, input, signal).catch((e) => {
            if (strict || signal?.aborted) throw e;
            return [];
          })
        : [];
    const lex = pure ? [] : this.fullText(a, { raw });
    const quick = distinct(
      lex.filter((r) => r.docKind !== 'nav' && (raw || r.hit || r.head || r.exact)),
      limit,
      true,
      raw ? null : a,
    ).map((r) => publicHit(r, a));
    const firstMs = performance.now() - t0;
    if (quick.length) first?.(quick, firstMs);
    const [semantic, typedMatches] = await Promise.all([pending, typed]);
    signal?.throwIfAborted();
    if (typedMatches.length) {
      const paths = new Set(typedMatches.map((m) => m.path));
      for (const row of lex) if (paths.has(row.path)) row.score += 0.06;
    }
    let rows = raw ? lex : this.merge(lex, semantic, a, pure);
    if (mode === 'relations' && !a.literal) rows = this.expand(rows, a);
    let results = distinct(
      rows.filter((r) => r.docKind !== 'nav' && (raw || pure || r.hit || r.head || r.exact || r.reason === '语义召回')),
      Math.max(limit, this.config.depth),
      true,
      raw || pure ? null : a,
    );
    const recallMs = performance.now() - t0;
    if (withModel && ['rerank', 'relations'].includes(mode) && results.length && modelPresent('rerank')) {
      const selected = results.slice(0, this.config.depth);
      const passages = selected.map((r) => ({
        file: String(r.id),
        text: [r.system, r.title, r.heading.split(' › ').at(-1), excerpt(r.body, a.base, 138)].join(' '),
      }));
      try {
        const scores = await this.model.rank(input.query, passages, signal, cache);
        const byId = new Map(scores.map((x) => [+x.file, x.score]));
        results = results
          .map((r) => ({ ...r, score: r.score * 0.67 + (byId.get(r.id) || 0) * 0.83, rerank: byId.get(r.id) }))
          .sort(order);
      } catch (e) {
        if (strict || signal?.aborted) throw e;
        warnings.push('重排暂不可用，已保留混合检索结果');
      }
    }
    signal?.throwIfAborted();
    if (generation !== readMeta(this.db, 'generation')) throw Error('索引已更新，请重新检索');
    const top =
      mode === 'relations' && a.named.length > 1 && !a.technical ? distinct(results, Math.min(5, limit), true, a) : [];
    const hits = [...top, ...results.filter((r) => !top.some((t) => t.id === r.id))]
      .slice(0, limit)
      .map((r) => publicHit(r, a));
    const elapsed = performance.now() - t0;
    const supported = results
      .slice(0, 5)
      .some(
        (r) =>
          r.exact ||
          (a.base.length &&
            r.hit + r.head >= Math.min(2, a.base.length) &&
            (!a.literal || canon(r.body).includes(a.literal))) ||
          (!a.literal && r.rerank > 0.55),
      );
    return {
      hits,
      terms: [...a.ids, ...a.base].slice(0, 20),
      supported,
      warnings,
      engine: withModel ? mode : raw ? 'bm25' : 'lexical',
      generation,
      timing: { first: quick.length ? firstMs : elapsed, recall: recallMs, total: elapsed },
      cross: a.cross,
      exact: !!a.literal,
    };
  }
}
