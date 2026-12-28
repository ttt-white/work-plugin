import { existsSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { hash, makeDir, modelPath, modelPresent, models, runtimeModule } from './paths.mjs';
import { readMeta, setMeta } from './corpus.mjs';

const prefix = 'work-qmd-v1';
export const vectorKey = (embed) => 'vector:' + embed;
export function vectorRevision(db, embed) {
  return hash([prefix, readMeta(db, 'generation'), modelStamp(embed)].join('/'));
}
function modelStamp(id) {
  if (!modelPresent(id)) return 'missing';
  const status = statSync(modelPath(id));
  return [models[id].sha256, status.size, status.mtimeMs].join(':');
}
const vectorFile = ({ dir, embed }) => join(dir, embed + '-' + models[embed].sha256.slice(0, 10) + '.sqlite');
export function vectorReady(db, config) {
  return (
    modelPresent(config.embed) &&
    existsSync(vectorFile(config)) &&
    readMeta(db, vectorKey(config.embed)) === vectorRevision(db, config.embed)
  );
}
function collections(db, dir) {
  return Object.fromEntries(
    db
      .prepare('SELECT DISTINCT collection FROM profiles ORDER BY collection')
      .all()
      .map(({ collection }) => [collection, { path: join(dir, 'profiles', collection), pattern: '**/*.md' }]),
  );
}
export function materialize(db, dir) {
  const base = makeDir(join(dir, 'profiles'));
  const keep = new Set();
  for (const { id, collection, text } of db.prepare('SELECT id,collection,text FROM profiles').iterate()) {
    const path = join(makeDir(join(base, collection)), id + '.md');
    keep.add(path);
    if (existsSync(path) && readFileSync(path, 'utf8') === text) continue;
    const tmp = path + '.' + process.pid + '.tmp';
    writeFileSync(tmp, text, { mode: 0o600 });
    renameSync(tmp, path);
  }
  for (const folder of readdirSync(base, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    for (const f of readdirSync(join(base, folder.name))) {
      const path = join(base, folder.name, f);
      if (/^[0-9a-f]{24}\.md$/.test(f) && !keep.has(path)) rmSync(path);
    }
    const folderPath = join(base, folder.name);
    if (!readdirSync(folderPath).length) rmdirSync(folderPath);
  }
}
export async function openStore(db, config) {
  if (!modelPresent(config.embed)) throw Error('本地向量模型尚未安装');
  process.env.QMD_EMBED_CONTEXT_SIZE = '768';
  process.env.QMD_RERANK_CONTEXT_SIZE = '1024';
  process.env.QMD_EMBED_PARALLELISM = '2';
  process.env.NODE_LLAMA_CPP_SKIP_DOWNLOAD = 'true';
  if (process.platform === 'darwin' && process.arch === 'arm64') process.env.QMD_LLAMA_GPU = 'metal';
  const { createStore } = await import(runtimeModule('@tobilu/qmd'));
  // Only pass absolute local GGUF paths. The SDK never chooses a remote fallback.
  return createStore({
    dbPath: vectorFile(config),
    config: {
      collections: collections(db, config.dir),
      models: {
        embed: modelPath(config.embed),
        rerank: modelPath('rerank'),
        generate: modelPath('chat'),
      },
    },
  });
}
export async function buildVectors(db, config, { progress = () => {}, rebuild = false, signal } = {}) {
  if (!modelPresent(config.embed)) throw Error('本地向量模型尚未安装');
  if (!rebuild && vectorReady(db, config)) return { skipped: true };
  if (!existsSync(vectorFile(config)) && !db.prepare('SELECT 1 FROM profiles LIMIT 1').get()) {
    materialize(db, config.dir);
    return { skipped: true };
  }
  const version = vectorRevision(db, config.embed);
  setMeta(db, vectorKey(config.embed), '');
  materialize(db, config.dir);
  const store = await openStore(db, config);
  try {
    const device = await store.internal.llm.getDeviceInfo({ allowBuild: false });
    progress({ phase: 'prepare', gpu: device.gpu || 'cpu', model: config.embed });
    // Changing the inline config drops QMD's registration only. Remove any
    // remaining documents and vector partitions, including a collection's last file.
    const active = collections(db, config.dir);
    const stale = store.internal.db.prepare('SELECT DISTINCT collection FROM documents').all();
    for (const { collection } of stale)
      if (!Object.hasOwn(active, collection)) await store.removeCollection(collection);
    const update = await store.update({ signal });
    const total = db.prepare('SELECT count(*) n FROM profiles').get().n;
    if ((await store.getStatus()).totalDocuments !== total) throw Error('QMD 文档数与知识库不一致');
    if (!total) return { docs: 0, added: 0, embedded: 0, ms: 0, gpu: device.gpu || 'cpu' };
    const result = await store.embed({
      signal,
      force: rebuild,
      maxDocsPerBatch: 64,
      onProgress: (x) => {
        progress({ phase: 'embedding', done: Math.min(total, x.chunksEmbedded), total, errors: x.errors });
      },
    });
    if (result.errors || (await store.getStatus()).needsEmbedding) throw Error('向量未全部写入，请重新同步');
    if (version !== vectorRevision(db, config.embed)) throw Error('索引期间文件发生变化，请重试');
    setMeta(db, vectorKey(config.embed), version);
    return {
      docs: total,
      added: update.indexed,
      embedded: result.chunksEmbedded,
      ms: result.durationMs,
      gpu: device.gpu || 'cpu',
    };
  } finally {
    await store.close();
  }
}
class Cache extends Map {
  remember(key, value) {
    if (this.size >= 96) this.delete(this.keys().next().value);
    this.set(key, value);
    return value;
  }
}
export class LocalSearch {
  embeddings = new Cache();
  ranked = new Cache();
  constructor(db, config, store) {
    this.db = db;
    this.config = config;
    this.store = store;
    this.profiles = db.prepare('SELECT * FROM profiles WHERE id=?');
    this.version = vectorRevision(db, config.embed) + '/' + modelStamp('rerank');
  }
  clear() {
    this.embeddings.clear();
    this.ranked.clear();
  }
  async close() {
    this.release?.();
    await this.lease;
    this.clear();
    await this.store.close();
  }
  async retain() {
    if (this.lease) return;
    const { withLLMSessionForLlm } = await import(new URL('./llm.js', runtimeModule('@tobilu/qmd')));
    const { promise, resolve } = Promise.withResolvers();
    this.release = resolve;
    this.lease = withLLMSessionForLlm(this.store.internal.llm, () => promise, { name: 'work-active', maxDuration: 0 });
    this.lease.catch(() => {
      this.release = null;
      this.lease = null;
    });
  }
  allowed(scope) {
    return Object.keys(collections(this.db, this.config.dir)).filter((c) => {
      const [sys, layer] = c.split('-');
      if (scope.system && sys !== scope.system.toLowerCase()) return false;
      if (scope.layer === 'scan') return layer === 'scan';
      return layer === 'current' || (scope.layer !== 'primary' && layer === 'scan' && sys !== 'cps');
    });
  }
  async vector(q, scope, signal, cache = true) {
    const query = q.replace(/\s+/g, ' ').trim();
    const allowed = this.allowed(scope);
    if (!allowed.length) return [];
    const engine = this.store.internal,
      llm = engine.llm;
    const key = hash(this.version + query);
    let vector = cache ? this.embeddings.get(key) : null;
    if (!vector) {
      // Same instruction and typed vector path as QMD 2.9 structuredSearch, with explicit embedding reuse.
      const result = await llm.embed('Instruct: Retrieve relevant documents for the given query\nQuery: ' + query, {
        signal,
      });
      if (!result?.embedding) throw Error('无法生成本地查询向量');
      vector = result.embedding;
      if (cache) this.embeddings.remember(key, vector);
    }
    signal?.throwIfAborted();
    const hits = await engine.searchVec(query, llm.embedModelName, 28, allowed, undefined, vector);
    return hits.flatMap((h) => {
      const p = this.profiles.get(basename(h.displayPath, '.md'));
      return p ? [{ ...p, score: h.score }] : [];
    });
  }
  async lexical(terms, scope, signal) {
    const allowed = this.allowed(scope);
    if (!terms.length || !allowed.length) return [];
    const queries = [
      {
        type: 'lex',
        query: terms
          .slice(0, 6)
          .map((t) => t.replace(/[^a-z0-9\p{Script=Han}_]/giu, ''))
          .filter(Boolean)
          .join(' '),
      },
    ];
    if (!queries[0].query) return [];
    const ids = await this.store.search({
      queries,
      limit: 12,
      candidateLimit: 12,
      rerank: false,
      signal,
      collections: allowed,
    });
    return ids.map((h) => this.profiles.get(basename(h.displayPath, '.md'))).filter(Boolean);
  }
  async rank(query, passages, signal, cache = true) {
    if (!modelPresent('rerank') || !passages.length) return [];
    const key = hash(this.version + JSON.stringify([query, passages]));
    if (cache && this.ranked.has(key)) return this.ranked.get(key);
    const { results, model } = await this.store.internal.llm.rerank(query, passages, { signal });
    if (model === 'fallback' || !results.length || results.some((item) => !Number.isFinite(item.score)))
      throw Error('本地精排模型不可用');
    if (cache) this.ranked.remember(key, results);
    return results;
  }
  async warm() {
    const device = await this.store.internal.llm.getDeviceInfo({ allowBuild: false });
    await this.vector('查询业务规则', { layer: 'current' }, undefined, false);
    await this.rank('业务规则', [{ file: 'warm', text: '业务规则与验收条件' }], undefined, false);
    return device.gpu || 'cpu';
  }
}
