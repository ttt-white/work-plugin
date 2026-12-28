import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { hash, home, makeDir, modelPresent, settings, safeFile } from '../src/core/paths.mjs';
import { counts, openDB, document } from '../src/core/corpus.mjs';
import { identifiers } from '../src/core/markdown.mjs';
import { LocalSearch, openStore, vectorReady } from '../src/core/qmd.mjs';
import { Retriever } from '../src/core/search.mjs';
const { values: opts } = parseArgs({
  options: {
    suite: { type: 'string', default: join(home, 'dev/suite.json') },
    split: { type: 'string', default: 'tune' },
    model: { type: 'string' },
    modes: { type: 'string', default: 'bm25,vector,hybrid,rerank,relations' },
    depth: { type: 'string' },
    name: { type: 'string', default: 'comparison' },
  },
});
const config = settings();
if (opts.model) config.embed = opts.model;
if (opts.depth) config.depth = Number(opts.depth);
if (![4, 6, 8, 10, 12, 16].includes(config.depth)) throw Error('无效精排候选数');
if (
  !['embed-0.6b', 'embed-4b', 'embed-8b'].includes(config.embed) ||
  !/^[-a-z0-9]+$/i.test(opts.name) ||
  !['tune', 'test'].includes(opts.split)
)
  throw Error('无效评测参数');
const cases = JSON.parse(readFileSync(opts.suite, 'utf8')).filter((q) => q.subset === opts.split);
if (cases.length !== (opts.split === 'tune' ? 30 : 120) || new Set(cases.map((q) => q.query)).size !== cases.length)
  throw Error('题集大小或去重检查失败');
const pick = opts.modes.split(',');
if (!pick.every((x) => ['bm25', 'vector', 'hybrid', 'rerank', 'relations', 'lexical'].includes(x)))
  throw Error('无效检索方式');
const outdir = makeDir(join(home, 'reports', opts.name));
const start = performance.now(),
  db = openDB(config.dir),
  corpus = counts(db);
for (const item of cases)
  for (const ref of item.groups.flat()) {
    const file = db.prepare('SELECT digest,lines FROM docs WHERE path=?').get(ref.path);
    if (
      file?.digest !== ref.digest ||
      !ref.lines.length ||
      !ref.lines.every(([a, b]) => Number.isInteger(a) && Number.isInteger(b) && a >= 1 && b >= a && b <= file.lines)
    )
      throw Error('评测依据已变更 ' + item.id);
  }
const code = hash(
  ['search', 'qmd', 'markdown', 'corpus']
    .map((m) => readFileSync(new URL('../src/core/' + m + '.mjs', import.meta.url), 'utf8'))
    .join('\n'),
);
const data = {
  visible: 5,
  model: config.embed,
  depth: config.depth,
  corpus,
  code,
  split: opts.split,
  suite: hash(JSON.stringify(cases)),
  runs: [],
  started: new Date().toISOString(),
  node: process.version,
};
const needSemantic = pick.some((m) => !['lexical', 'bm25'].includes(m));
if (needSemantic && (!vectorReady(db, config) || !modelPresent('rerank')))
  throw Error('请先完成本地向量索引和模型安装');
const model = needSemantic ? new LocalSearch(db, config, await openStore(db, config)) : null;
const retriever = new Retriever(db, config, model);
const round = (n) => Math.round(n * 100) / 100;
const rate = (arr) => (arr.length ? round((100 * arr.filter(Boolean).length) / arr.length) : null);
const p95 = (arr) => (arr.length ? round(arr.toSorted((a, b) => a - b)[Math.ceil(arr.length * 0.95) - 1]) : null);
const groupHit = (hits, group, exact) =>
  group.some((ref) =>
    hits.some((h) => ref.path === h.path && (!exact || ref.lines.some(([a, b]) => h.start <= b && h.end >= a))),
  );
function check(item, hits) {
  const docs = item.groups.map((g) => groupHit(hits, g, false)),
    evidence = item.groups.map((g) => groupHit(hits, g, true));
  return {
    top1: item.groups.some((g) => groupHit(hits.slice(0, 1), g, true)),
    doc: docs.some(Boolean),
    hit: evidence.some(Boolean),
    coverage: evidence,
    all: evidence.every(Boolean),
  };
}
function summary(rows) {
  const cross = rows.filter((q) => q.type === 'cross'),
    normal = rows.filter((q) => q.type === 'rule'),
    tech = rows.filter((q) => q.type === 'tech');
  const firstAll = rows.map((r) => r.firstValid ?? Infinity).sort((a, b) => a - b)[Math.ceil(rows.length * 0.95) - 1];
  return {
    n: rows.length,
    allFirst95: Number.isFinite(firstAll) ? round(firstAll) : null,
    citationCount: rows.flatMap((row) => row.citations).length,
    top1: rate(rows.map((x) => x.top1)),
    doc5: rate(rows.map((x) => x.doc)),
    hit5: rate(rows.map((x) => x.hit)),
    business5: rate(normal.map((x) => x.hit)),
    businessAndCross5: rate([...normal, ...cross].map((x) => x.hit)),
    crossCoverage: rate(cross.flatMap((x) => x.coverage)),
    crossComplete: rate(cross.map((x) => x.all)),
    tech5: rate(tech.map((x) => x.hit)),
    identifiers: tech.filter((x) => x.literal).length,
    unique: rate(tech.filter((x) => x.literal).map((x) => x.contains)),
    cite: rate(rows.flatMap((x) => x.citations)),
    batch95: p95(rows.map((x) => x.timing.first)),
    first95: p95(rows.map((x) => x.firstValid).filter((t) => t != null)),
    firstHits: rate(rows.map((x) => x.preview)),
    valid300: rate(rows.map((x) => x.firstValid != null && x.firstValid <= 300)),
    regular95: p95(normal.map((x) => x.timing.total)),
    cross95: p95(cross.map((x) => x.timing.total)),
    exact95: p95(tech.filter((x) => x.literal).map((x) => x.timing.total)),
    maxRSSMiB: round(Math.max(...rows.map((x) => x.rss)) / 1048576),
  };
}
const save = () =>
  writeFileSync(join(outdir, config.embed + '-' + opts.split + '.json'), JSON.stringify(data, null, 2), {
    mode: 0o600,
  });
try {
  if (model) data.device = await model.warm();
  await retriever.run(
    { query: '系统配置与数据记录' },
    { mode: needSemantic ? 'relations' : 'bm25', cache: false, strict: true },
  );
  data.startup = round(performance.now() - start);
  console.log('warm', data.device, data.startup);
  for (const mode of pick) {
    const rows = [];
    let i = 0;
    for (const item of cases) {
      model?.clear();
      let preview = false;
      const result = await retriever.run(
        { query: item.query, limit: 8 },
        {
          mode,
          strict: true,
          cache: false,
          first: (h) => {
            preview = check(item, h.slice(0, 5)).hit;
          },
        },
      );
      if (corpus.generation !== result.generation || result.warnings.length) throw Error('评测时索引改变或模型降级');
      const hits = result.hits.slice(0, 5),
        timing = result.timing;
      const citations = hits.map((h) => {
        const txt = readFileSync(safeFile(config.root, h.path), 'utf8');
        const lines = txt.split(/\r?\n/);
        const shown = document(db, config.root, { path: h.path, line: h.start, until: h.end, digest: h.digest });
        return (
          h.digest === hash(txt) &&
          h.start > 0 &&
          h.end <= lines.length &&
          !!lines
            .slice(h.start - 1, h.end)
            .join('')
            .trim() &&
          shown.focus === h.start &&
          shown.content[h.start - shown.first] === lines[h.start - 1].slice(0, 3000)
        );
      });
      const contains = hits.some((h) =>
        identifiers(
          readFileSync(safeFile(config.root, h.path), 'utf8')
            .split(/\r?\n/)
            .slice(h.start - 1, h.end)
            .join(' '),
        ).includes(item.query.toLowerCase()),
      );
      const metrics = check(item, hits);
      const firstValid = preview ? timing.first : metrics.hit ? timing.total : null;
      const row = {
        id: item.id,
        type: item.type,
        ...metrics,
        citations,
        timing,
        rss: process.memoryUsage().rss,
        preview,
        firstValid,
        contains,
        literal: result.exact,
        hits: hits.map((h) => ({ path: h.path, start: h.start, end: h.end, score: h.score })),
      };
      rows.push(row);
      if (opts.split === 'tune' && !row.all)
        console.log(
          mode,
          item.id,
          metrics.coverage.map(Number).join(''),
          hits.map((x) => x.title + ':' + x.start).join(' '),
        );
      if (++i % 30 === 0) console.log(mode, i, '/', cases.length, Math.round(timing.total) + 'ms');
    }
    const stats = summary(rows);
    stats.peakProcessMiB = round(process.resourceUsage().maxRSS / 1024);
    data.runs.push({ mode, stats, rows });
    save();
    console.log(mode, JSON.stringify(stats));
  }
} finally {
  await model?.close();
  db.close();
}
