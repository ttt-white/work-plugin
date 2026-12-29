import { execFile } from 'node:child_process';
import {
  constants,
  openSync,
  closeSync,
  fstatSync,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { isAbsolute, join, posix, sep } from 'node:path';
import { setImmediate as yieldTick } from 'node:timers/promises';
import { promisify } from 'node:util';
import { hash } from './paths.mjs';
import { canon } from './markdown.mjs';
import { analyze } from './search.mjs';
import { assertWorkPath } from './work-scope.mjs';

const git = promisify(execFile);
const maxBytes = 1024 * 1024;
const extension =
  /\.(?:[cm]?[jt]sx?|vue|svelte|astro|java|kt[s]?|scala|groovy|cs|fs|vb|go|rs|swift|m[m]?|[hc](?:pp|xx|c)?|py[i]?|rb|php|dart|lua|exs?|erl|r|pl|sh|bash|zsh|ps1|sql|graphql|gql|proto|html?|css|scss|less|sass|razor|cshtml|jsp|xml)$/i;
const ignored =
  /^(?:node_modules|bower_components|vendor|third_party|target|build|out|dist|coverage|generated|obj|bin|__pycache__|venv|Pods|DerivedData|packages-cache|cache|temp|secrets?|credentials?|keys?|certs?)$/i;
const privateFile =
  /(?:^|[._-])(?:secrets?|credentials?|passwords?|private[-_]?key|keystore|dotenv|appsettings|local.settings|web.config|nuget.config|auth.config|environment|env|min|bundle|generated|designer|g|pb)(?:[._-]|$)/i;
const privateLine =
  /-----BEGIN .*PRIVATE KEY|\b(?:api[_-]?key|access[_-]?(?:key|token)|auth[_-]?token|token|private[_-]?key|password|passwd|secret|client[_-]?secret|connectionstring)\b["']?\s*[:=]\s*["']?[^\s]{4,}|\b(?:sk-[\w-]{15,}|gh[pousr]_[\w-]{20,}|AKIA[A-Z0-9]{16})|:\/\/[^\s/]+:[^\s/]+@/i;
function eligible(relative) {
  if (!relative || relative.length > 768 || /[\\:\p{Cc}\p{Cf}]/u.test(relative)) return false;
  const parts = relative.split('/');
  const file = parts.pop();
  return (
    file &&
    !file.startsWith('.') &&
    extension.test(file) &&
    !privateFile.test(file) &&
    parts.every((p) => p && !p.startsWith('.') && !ignored.test(p))
  );
}

// Git supplies its own ignore rules, including for untracked source files. A
// failed enumeration must not turn into a less restrictive walk of a checkout.
async function* files(root, signal) {
  assertWorkPath(root);
  if (existsSync(join(root, '.git'))) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
    const { stdout } = await git(
      'git',
      [
        '--no-optional-locks',
        '-c',
        'core.fsmonitor=false',
        'ls-files',
        '--cached',
        '--others',
        '--exclude-standard',
        '-z',
        '--',
      ],
      {
        cwd: root,
        signal,
        env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' },
        windowsHide: true,
        maxBuffer: 32 << 20,
        timeout: 15000,
      },
    );
    for (const relative of new Set(stdout.split('\0'))) if (eligible(relative)) yield relative;
    return;
  }
  const stack = [''];
  while (stack.length) {
    signal.throwIfAborted();
    const dir = stack.pop(),
      current = join(root, dir);
    if (realpathSync.native(current) !== current || (dir && existsSync(join(current, '.git')))) continue;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const relative = dir ? dir + '/' + entry.name : entry.name;
      if (entry.isDirectory() && !ignored.test(entry.name) && relative.length < 768) stack.push(relative);
      else if (entry.isFile() && eligible(relative)) yield relative;
    }
    await yieldTick();
  }
}

function readSource(root, relative) {
  assertWorkPath(root);
  if (!eligible(relative)) return;
  const file = join(root, relative);
  if (!file.startsWith(root + sep) || realpathSync.native(file) !== file) return;
  const meta = lstatSync(file);
  if (!meta.isFile() || meta.nlink !== 1 || !meta.size || meta.size > maxBytes) return;
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const current = fstatSync(fd);
    if (
      !current.isFile() ||
      current.size > maxBytes ||
      meta.dev !== current.dev ||
      meta.ino !== current.ino ||
      current.nlink !== 1
    )
      return;
    const raw = readFileSync(fd, 'utf8');
    // Never expose a private key's continuation lines through adjacent hits.
    if (/-----BEGIN [^\r\n]*PRIVATE KEY-----/i.test(raw)) return;
    if (raw.includes('\0') || raw.includes('\ufffd') || raw.split('\n').some((line) => line.length > 4096)) return;
    return raw;
  } finally {
    closeSync(fd);
  }
}
function cleanLines(raw) {
  return raw.split(/\r?\n/).map((line) => (privateLine.test(line) ? '… 已隐藏敏感行 …' : line));
}
function ranking(query, keyword) {
  const { ids, base, extra, q, literal, technical } = analyze({ query });
  const terms = [...new Set([...ids, ...base, ...(keyword ? [] : extra)])].filter(
    (t) => t.length >= 2 && t.length <= 220,
  );
  const pattern = terms.length
    ? new RegExp(terms.map((t) => t.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g, '\\$&')).join('|'), 'iu')
    : null;
  const weigh = (value) => {
    const t = canon(value);
    if (literal) return t.includes(literal) ? 20 : 0;
    const matching = terms.filter((s) => t.includes(s));
    if (!matching.length) return 0;
    const points = matching.reduce((n, k) => n + (ids.includes(k) ? 8 : base.includes(k) ? 2 : 1), 0);
    return points + (t.includes(q) ? 12 : 0);
  };
  return { technical, literal, pattern, weigh, minimum: base.length >= 4 ? 4 : 1 };
}

function match(project, relative, raw, rank) {
  const name = posix.basename(relative);
  const filename = rank.weigh(name);
  if (!filename && !rank.pattern?.test(raw)) return;
  const lines = cleanLines(raw);
  let best = filename ? 1 : 0,
    score = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!rank.pattern?.test(line)) continue;
    const points = rank.weigh(line);
    if (!points) continue;
    const definition = /\b(?:class|interface|enum|func|function|def|struct|fn|public|export)\b/i.test(line);
    const weighted = points + (definition ? 3 : 0) - (/^\s*(?:import|using)\b/.test(line) ? 1 : 0);
    if (weighted > score) {
      score = weighted;
      best = i + 1;
    }
  }
  if (!best || (!rank.technical && rank.minimum > Math.max(filename, score))) return;
  const start = Math.max(1, best - 3),
    end = Math.min(lines.length, best + 5);
  const digest = hash(raw),
    path = '项目源码/' + project.label + '/' + relative;
  const id = -(parseInt(hash(JSON.stringify([project.id, relative, best, digest])).slice(0, 13), 16) || 1);
  return {
    id,
    digest,
    path,
    start,
    end,
    focus: best,
    system: project.system || '项目源码',
    title: name,
    module: project.label,
    layer: 'code',
    kind: 'code',
    tag: 'tech',
    heading: name,
    revision: '',
    sources: [],
    reason: '项目源码',
    lines: lines.length,
    excerpt: lines[best - 1].trim().slice(0, 240),
    score: score + filename * 0.6,
  };
}

const order = (a, b) => b.score - a.score || a.path.localeCompare(b.path, 'en');
const changed = () => Error('项目关联或源码已变化，请重新检索。');
const systemOf = (name) => /(?:^|[^a-z])(CPS|DMP|FMS)(?![a-z])/i.exec(name)?.[1]?.toUpperCase() || '';

// Keep only issued evidence references in memory. Neither a user query nor an
// iframe path can nominate a directory or an arbitrary file for reading.
export class ProjectSources {
  #roots = [];
  #hits = new Map();
  #queries = new Map();
  #scope = new AbortController();
  revision = '';
  configure(entries) {
    const roots = [];
    for (const item of Array.isArray(entries) ? entries : []) {
      const { id, name, path } = item || {};
      if (
        typeof id !== 'string' ||
        !id ||
        typeof path !== 'string' ||
        !isAbsolute(path) ||
        path === sep ||
        typeof name !== 'string' ||
        !name ||
        /[\\/:\p{Cc}\p{Cf}]/u.test(name) ||
        roots.some((r) => r.id === id || r.root === path)
      )
        continue;
      try {
        const meta = lstatSync(path);
        if (!meta.isDirectory() || realpathSync.native(path) !== path) continue;
        roots.push({ id, name, root: path, system: systemOf(name), dev: meta.dev, ino: meta.ino });
      } catch {
        /* Unavailable local project. */
      }
    }
    roots.sort((a, b) => a.id.localeCompare(b.id, 'en'));
    const revision = roots.length ? hash(JSON.stringify(roots)) : '';
    if (this.revision === revision) return false;
    this.#scope.abort(changed());
    this.#scope = new AbortController();
    this.revision = revision;
    this.#queries.clear();
    this.#hits.clear();
    this.#roots = roots.map((r) => ({
      ...r,
      label: roots.some((o) => o !== r && o.name === r.name) ? r.name + ' · ' + hash(r.id).slice(0, 6) : r.name,
    }));
    return true;
  }
  get projects() {
    return this.#roots.map(({ label, system }) => ({ name: label, system }));
  }
  available({ system, layer }) {
    return ['current', 'code'].includes(layer) && this.#roots.some((r) => !system || r.system === system);
  }
  #read(project, relative) {
    const meta = lstatSync(project.root);
    if (meta.dev !== project.dev || meta.ino !== project.ino) throw changed();
    return readSource(project.root, relative);
  }
  #lines(record, digest) {
    if (!record || !digest || record.hit.digest !== digest) throw changed();
    let raw;
    try {
      raw = this.#read(record.project, record.relative);
    } catch {
      throw changed();
    }
    if (!raw || hash(raw) !== digest) throw changed();
    return cleanLines(raw);
  }
  evidence(id, digest) {
    const record = this.#hits.get(id);
    const lines = this.#lines(record, digest);
    const hit = record.hit,
      raw = lines.slice(hit.start - 1, hit.end).join('\n');
    return { ...hit, body: raw, raw };
  }
  document({ path, line, until, digest }) {
    const record = [...this.#hits.values()].find((x) => x.hit.path === path && x.hit.digest === digest);
    const lines = this.#lines(record, digest);
    const focus = Math.min(lines.length, line),
      first = Math.max(1, focus - 12),
      last = Math.min(lines.length, Math.max(focus + 55, Math.min(until, focus + 100)));
    return {
      ...record.hit,
      first,
      last,
      focus,
      content: lines.slice(first - 1, last).map((x) => x.slice(0, 2000)),
      links: [],
    };
  }
  async search(request, { signal, keyword = false, replay = false }) {
    if (!this.available(request)) return { hits: [], warnings: [] };
    const key = JSON.stringify([request.query, request.system, request.layer, request.limit, keyword]);
    if (replay) {
      const saved = this.#queries.get(key);
      if (!saved) throw changed();
      // The caller reads and rechecks each selected file before using it.
      return saved;
    }
    const cancel = AbortSignal.any([this.#scope.signal, signal]);
    const rank = ranking(request.query, keyword);
    const groups = [],
      warnings = [];
    for (const project of this.#roots) {
      if (request.system && project.system !== request.system) continue;
      let n = 0;
      const hits = [];
      try {
        for await (const relative of files(project.root, cancel)) {
          if (++n % 48 === 0) await yieldTick();
          cancel.throwIfAborted();
          let raw;
          try {
            raw = this.#read(project, relative);
          } catch {
            continue;
          }
          if (!raw) continue;
          const hit = match(project, relative, raw, rank);
          if (!hit) continue;
          hits.push({ hit, project, relative });
          if (hits.length > 2 * request.limit) {
            hits.sort((a, b) => order(a.hit, b.hit));
            hits.length = request.limit;
          }
        }
      } catch {
        cancel.throwIfAborted();
        warnings.push('未能完整读取「' + project.label + '」的源码，请检查项目和 Git 环境。');
      }
      hits.sort((a, b) => order(a.hit, b.hit));
      if (hits.length) groups.push(hits);
    }
    cancel.throwIfAborted();
    // Give each matching checkout its strongest result before filling by rank.
    const ranked = groups.map((g) => g.shift()).sort((a, b) => order(a.hit, b.hit));
    ranked.push(...groups.flat().sort((a, b) => order(a.hit, b.hit)));
    const hits = ranked.slice(0, request.limit).map((record) => {
      this.#hits.delete(record.hit.id);
      this.#hits.set(record.hit.id, record);
      return record.hit;
    });
    while (this.#hits.size > 1024) this.#hits.delete(this.#hits.keys().next().value);
    const result = { hits, warnings, technical: rank.technical, groups: groups.length };
    this.#queries.delete(key);
    this.#queries.set(key, result);
    while (this.#queries.size > 32) this.#queries.delete(this.#queries.keys().next().value);
    return result;
  }
}

export async function retrieve(retriever, projects, request, options) {
  const { signal, mode, replay, documents = true } = options;
  if (request.layer !== 'code' && documents && !projects?.available(request)) return retriever.run(request, options);
  const start = performance.now();
  const pure = request.layer === 'code' || !documents;
  const [docs, source] = await Promise.all([
    pure
      ? {
          hits: [],
          terms: analyze(request).base,
          warnings: [],
          generation: retriever.generation,
          engine: 'source',
          exact: !!analyze(request).literal,
        }
      : retriever.run(request, options),
    projects.search(request, { signal, keyword: mode === 'lexical', replay }),
  ]);
  signal.throwIfAborted();
  const ms = performance.now() - start;
  const { limit } = request;
  let hits = source.hits;
  if (docs.hits.length) {
    const capacity = Math.max(0, limit - 1);
    const count = Math.min(
      hits.length,
      capacity,
      Math.max(limit - docs.hits.length, source.groups || 0, Math.ceil(limit * (source.technical ? 0.55 : 0.25))),
    );
    const keep = docs.hits.slice(0, Math.max(1, limit - count));
    hits =
      source.technical && limit > 1
        ? [...hits.slice(0, count), ...keep]
        : [...keep.slice(0, 2), ...hits.slice(0, count), ...keep.slice(2)];
  } else if (hits.length) options.first?.(hits, ms);
  return {
    ...docs,
    hits: hits.slice(0, limit),
    supported: !!docs.supported || !!source.hits.length,
    warnings: [...docs.warnings, ...source.warnings],
    timing: { first: docs.timing?.first ?? ms, recall: ms, total: ms },
  };
}
