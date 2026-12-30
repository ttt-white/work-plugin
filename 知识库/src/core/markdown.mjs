import { posix } from 'node:path';
import { hash } from './paths.mjs';

// Convert display markup to search text. Keep line ranges against the unmodified source.
export function plain(s) {
  return s
    .replace(/<!--.*?-->/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/[`*~#|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export const canon = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
export function tokens(text) {
  const out = [];
  for (const m of canon(text).matchAll(/[a-z0-9_]+|[\p{Script=Han}]+/gu)) {
    const word = m[0];
    if (/^[a-z0-9_]/.test(word)) {
      out.push(word);
      if (word.includes('_')) out.push(...word.split('_').filter((x) => x.length > 1));
    } else if (word.length === 1) out.push(word);
    else for (let i = 0; i < word.length - 1; i++) out.push(word.slice(i, i + 2));
  }
  return out;
}
export function identifiers(text) {
  const result = new Set();
  for (const match of text.matchAll(
    /(?<![a-zA-Z0-9_/])(?:\/[A-Za-z0-9_.{}:-]+){2,}|[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)*/g,
  )) {
    const v = match[0].replace(/[.:]+$/, '');
    if (
      v.length < 3 ||
      v.length > 220 ||
      /^(https?|index|html|class|void|type|string|public|private|true|false|undefined|null|number|return|const|export|from|line|left|right|end)$/i.test(
        v,
      )
    )
      continue;
    const key = canon(v);
    result.add(key);
    if (v.includes('/')) {
      result.add(key.replace(/^\/\{dmpname\}/, ''));
      const id = key.split('/').at(-1);
      if (id.length >= 6 && /^[a-z]/.test(id)) result.add(id);
    } else if (v.includes('.')) {
      for (const part of key.split('.')) if (part.length >= 5) result.add(part);
    }
  }
  return [...result];
}
export function resolveLink(doc, link) {
  try {
    const raw = decodeURIComponent(link.split('#')[0]);
    if (!raw.toLowerCase().endsWith('.md')) return;
    const prefix=doc.startsWith('文档/')?doc.split('/').slice(0,3).join('/')+'/':'';
    const sys = doc.slice(prefix.length).split('/')[0];
    const path = raw.startsWith('knowledge:')
      ? posix.join(prefix, sys, raw.slice(10).replace(/^projects\/[^/]+\/[^/]+\//, ''))
      : posix.join(posix.dirname(doc), raw);
    if (!/^[a-z]+:/i.test(raw) && !raw.startsWith('/') && (!prefix || path.startsWith(prefix)) && !path.split('/').some(x=>x.startsWith('.'))) return path;
    if(raw.startsWith('knowledge:') && path.startsWith(prefix || sys+'/') && !path.split('/').some(x=>x.startsWith('.')))return path;
  } catch {
    /* ignore malformed destinations, never open a link */
  }
}
export function refsIn(raw, path) {
  const links = new Set(),
    source = new Set();
  for (const m of raw.matchAll(/\]\(([^)\n]+)\)/g)) {
    const dest = resolveLink(path, m[1]);
    if (dest && dest !== path) links.add(dest);
    if (/\.(?:cs|java|vue|ts|tsx|js|py|go|kt|sql)(?:#L\d+(?:-L?\d+)?)?$/i.test(m[1])) {
      const ref = m[1].replace(/^(?:\.\.?\/)+/, '').replace(/^\/.*\//, '');
      if (!/^[a-z]+:/i.test(ref)) source.add(ref.slice(-210));
    }
  }
  for (const m of raw.matchAll(/(?:[\w.-]+\/)*[\w.-]+\.(?:java|cs|ts|tsx|vue)(?::\d+|#L\d+)/gi))
    source.add(m[0].slice(-210));
  return { links: [...links], sources: [...source].slice(0, 8) };
}
const isTable = (line) => /^\s*\|.+\|\s*$/.test(line);
const fence = (line) => /^\s*(`{3,}|~{3,})/.exec(line)?.[1][0];
const heading = (line) => /^(#{1,6})\s+(.+)$/.exec(line);
function classify(path, section, kind) {
  if (/\/(?:INDEX|产品菜单导航|同步核验报告|生成说明)\.md$/i.test(path)) return 'nav';
  if (kind === 'diagram') return 'diagram';
  if (
    path.includes('/全量扫描/') ||
    /\/(?:modules|database|源码索引)\.md$/i.test(path) ||
    /使用的接口|接口与回读|源码|ER 与|数据模型|处理函数|组件交互|交互链路|请求对象|调用链|字段映射/.test(section)
  )
    return 'tech';
  if (/验收|业务动线/.test(path + section)) return 'flow';
  return 'business';
}
// Tables repeat their header in the retrievable representation. Fenced diagrams are atomic.
export function parseDocument(path, text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const title = plain(lines.find((l) => /^# /.test(l)) || posix.basename(path, '.md')) || posix.basename(path, '.md');
  const sections = [],
    chunks = [];
  function put(start, end, kind = 'text', header = '') {
    while (start < end && !lines[start].trim()) start++;
    while (end > start && !lines[end - 1].trim()) end--;
    if (end <= start) return;
    const raw = lines.slice(start, end).join('\n');
    let body = plain(raw);
    if (kind === 'diagram')
      body = plain(
        raw
          .split('\n')
          .filter((x) => !fence(x))
          .join(' ')
          .replace(/(?:flowchart|graph)\s+[A-Z]+/gi, '')
          .replace(/(?:\b\w{1,3}\b)?\["?([^\]"]+)"?\]/g, '$1'),
      );
    if (!body || /^[-:\s]+$/.test(body)) return;
    const heading = sections.filter(Boolean).join(' › ') || title;
    const tag = classify(path, heading, kind);
    const refs = refsIn(raw, path);
    const caption = header ? plain(header) : '';
    let clean = caption ? caption + ' · ' + body : body;
    const prior = chunks.at(-1);
    // A short explanation and its steps are one unit. Never merge across headings.
    if (
      kind === 'table' &&
      tag === 'business' &&
      prior?.kind === 'text' &&
      prior.heading === heading &&
      prior.body.length <= 135 &&
      start - prior.end <= 4 &&
      clean.length + prior.body.length <= 650
    ) {
      chunks.pop();
      start = prior.start - 1;
      clean = prior.body + ' ' + clean;
      refs.links = [...new Set([...prior.links, ...refs.links])];
      refs.sources = [...new Set([...prior.sources, ...refs.sources])];
    }
    chunks.push({
      start: start + 1,
      end,
      heading,
      kind,
      tag,
      caption,
      body: clean,
      links: refs.links,
      sources: refs.sources,
      ids: identifiers(clean + ' ' + refs.sources.join(' ')),
    });
  }
  let i = 0;
  while (i < lines.length) {
    const h = heading(lines[i]);
    if (h) {
      sections.length = h[1].length - 1;
      sections.push(plain(h[2]));
      i++;
      continue;
    }
    if (!lines[i].trim()) {
      i++;
      continue;
    }
    const start = i,
      delimiter = fence(lines[i]);
    if (delimiter) {
      while (++i < lines.length && fence(lines[i]) !== delimiter) {
        /* fenced code */
      }
      put(start, Math.min(++i, lines.length), /mermaid/i.test(lines[start]) ? 'diagram' : 'code');
      continue;
    }
    if (isTable(lines[i])) {
      const header = lines[i];
      if (/^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) i += 2;
      let row = i;
      while (i < lines.length && isTable(lines[i])) {
        let length = 0;
        const navigation = classify(path, sections.join(' › '), 'table') === 'nav';
        do {
          length += plain(lines[i++]).length;
        } while (
          !navigation &&
          i < lines.length &&
          isTable(lines[i]) &&
          length + plain(lines[i]).length < 410 &&
          i - row < 6
        );
        put(row, i, 'table', row > start ? header : '');
        row = i;
      }
      continue;
    }
    let length = 0;
    while (i < lines.length && !heading(lines[i]) && !fence(lines[i]) && !isTable(lines[i])) {
      const n = plain(lines[i]).length;
      if (length > 0 && length + n > 480) break;
      length += n;
      i++;
    }
    put(start, i);
  }
  if (!chunks.length && text.trim()) put(0, lines.length);
  return { title, chunks };
}

// Short headings and business rules act as semantic parents. All raw evidence stays in FTS.
export function profilesFor(doc, chunks) {
  const buckets = new Map();
  const family = /\/(?:业务动线|业务验收矩阵|modules|database|源码索引)\.md$/i.test(doc.path);
  for (const part of chunks) {
    if (part.tag === 'diagram' || part.tag === 'nav' || part.body.length < 5) continue;
    if (!family && part.heading === doc.title && /返回总览|模块导航|业务动线|页面|菜单|入口/.test(part.body)) continue;
    const kind = part.tag === 'tech' ? 'tech' : part.tag === 'flow' ? 'flow' : 'business';
    const bucket = buckets.get(kind) || [];
    bucket.push(part);
    buckets.set(kind, bucket);
  }
  if (!buckets.size && chunks.length) buckets.set('nav', chunks);
  const out = [];
  for (const [kind, parts] of buckets) {
    const split = doc.layer === 'current' && kind === 'business' && parts.length >= 9;
    const groups = split ? [parts.slice(0, 4), parts.slice(4)] : [parts];
    for (const group of groups) {
      const names = [...new Set(group.map((p) => p.heading.split(' › ').slice(1).join(' ')).filter(Boolean))];
      const picks = group
        .slice(0, 4)
        .map((p) => p.body.slice(0, 100))
        .join(' ');
      const label = [doc.system, doc.module, doc.title, kind === 'tech' ? '接口与数据' : ''].filter(Boolean).join(' ');
      const summary = (
        names.slice(0, 12).join(' ').slice(0, 95) +
        ' ' +
        picks.slice(0, kind === 'tech' ? 95 : 190)
      ).trim();
      const id = hash(doc.path + '|' + kind + '|' + group[0].start).slice(0, 24);
      const collection = (doc.system + '-' + doc.layer).toLowerCase();
      out.push({
        id,
        collection,
        path: doc.path,
        start: group[0].start,
        end: group.at(-1).end,
        tag: kind,
        text: '# ' + label + '\n\n' + summary + '\n',
      });
    }
  }
  return out;
}
