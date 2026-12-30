import { DatabaseSync } from 'node:sqlite';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, posix } from 'node:path';
import { systems, makeDir, hash, safeFile, isGuide, documentPrefix, rootPath } from './paths.mjs';
import { parseDocument, profilesFor, tokens, canon, plain } from './markdown.mjs';
import { assertDocumentPath } from './work-scope.mjs';

export const FORMAT = 'kb5';
export const dbFile = (dir) => join(dir, 'knowledge.sqlite');
export function openDB(dir) {
  makeDir(dir);
  const db = new DatabaseSync(dbFile(dir));
  db.exec(
    'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY;',
  );
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS docs(path TEXT PRIMARY KEY, system TEXT, module TEXT, layer TEXT, title TEXT, revision TEXT, digest TEXT, lines INTEGER, alias TEXT, kind TEXT);
    CREATE TABLE IF NOT EXISTS chunks(id INTEGER PRIMARY KEY AUTOINCREMENT,path TEXT REFERENCES docs(path) ON DELETE CASCADE,
      start INTEGER,end INTEGER,heading TEXT,kind TEXT,tag TEXT,body TEXT,caption TEXT,sources TEXT,links TEXT);
    CREATE INDEX IF NOT EXISTS chunks_path ON chunks(path,start);
    CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(title,heading,body,tokenize='unicode61');
    CREATE TRIGGER IF NOT EXISTS drop_words AFTER DELETE ON chunks BEGIN DELETE FROM words WHERE rowid=old.id; END;
    CREATE TABLE IF NOT EXISTS identifiers(term TEXT, chunk INTEGER REFERENCES chunks(id) ON DELETE CASCADE, PRIMARY KEY(term,chunk)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS ids_chunk ON identifiers(chunk);
    CREATE TABLE IF NOT EXISTS edges(src TEXT REFERENCES docs(path) ON DELETE CASCADE,dst TEXT,reason TEXT,PRIMARY KEY(src,dst)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS edge_target ON edges(dst);
    CREATE TABLE IF NOT EXISTS shared(src TEXT REFERENCES docs(path) ON DELETE CASCADE,dst TEXT REFERENCES docs(path) ON DELETE CASCADE,
      reason TEXT,weight INTEGER,PRIMARY KEY(src,dst)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS shared_target ON shared(dst);
    CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, collection TEXT, path TEXT REFERENCES docs(path) ON DELETE CASCADE, start INTEGER,end INTEGER,tag TEXT,text TEXT);
    CREATE INDEX IF NOT EXISTS profiles_path ON profiles(path);
  `);
  return db;
}
export const readMeta = (db, key) => db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value;
export const setMeta = (db, key, value) =>
  db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run(key, String(value));
function local(root, rel) {
  const p = join(root, rel);
  if (!existsSync(p) || realpathSync(p) !== p || !lstatSync(p).isFile()) return '';
  return readFileSync(p, 'utf8');
}
function revision(text) {
  return text.match(/\b[a-f0-9]{40}\b/i)?.[0] || '';
}
function singleSources(root) {
  assertDocumentPath(root);
  if (!existsSync(root)) throw Error('没有找到文档目录，请检查本机配置和文件访问权限');
  const old = JSON.parse(local(root, 'CPS/cps/.manifest.json') || '{}');
  const curr = JSON.parse(local(root, 'CPS/.cps-knowledge-sync.json') || '{}');
  const archives = new Set(Object.keys(old.documents || {}).map((x) => 'CPS/cps/' + x));
  const current = new Set(Object.keys(curr.hashes || {}).map((x) => 'CPS/' + x));
  const entries = [];
  // A local operation guide can live alongside the three system folders.
  // Require an explicit system in its title. Do not crawl other desktop notes.
  for (const file of readdirSync(root, {withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))) {
    if(!file.isFile() || !isGuide(file.name))continue;
    const info=lstatSync(join(root,file.name));
    if(info.nlink!==1 || info.size>1024*1024)continue;
    const system=/^\uFEFF?#\s+(CPS|DMP|FMS)(?![a-z])/i.exec(local(root,file.name))?.[1]?.toUpperCase();
    if(system && existsSync(join(root,system)))entries.push({path:file.name,system,module:'操作指南',layer:'current',revision:''});
  }
  for (const system of systems) {
    const parent = join(root, system);
    if (!existsSync(parent) || realpathSync(parent) !== parent || !lstatSync(parent).isDirectory()) continue;
    const main = revision(local(root, system + '/同步核验报告.md')) || (system === 'CPS' ? curr.revision : '') || '';
    const scan =
      revision(local(root, system + '/全量扫描/INDEX.md')) ||
      revision(local(root, system + '/全量扫描/业务动线.md')) ||
      (system === 'CPS' ? '' : main);
    function walk(dir, depth=0) {
      if(depth>64)return;
      for (const file of readdirSync(join(root, dir), { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name, 'en'),
      )) {
        if (file.name.startsWith('.') || file.isSymbolicLink()) continue;
        const path = dir + '/' + file.name;
        if (file.isDirectory()) {
          walk(path,depth+1);
          continue;
        }
        if (!file.isFile() || !/\.md$/i.test(file.name)) continue;
        const info=lstatSync(join(root,path));
        if(info.nlink!==1 || info.size>1024*1024)continue;
        const scanned = path.startsWith(system + '/全量扫描/');
        const legacy =
          archives.has(path) ||
          (!archives.size && /^CPS\/cps\/(?:[^/]+\/|INDEX\.md$|产品菜单导航\.md$)/.test(path) && current.size > 0);
        // The old CPS manifest shares a directory with current files. Current entries win.
        if (legacy && !current.has(path)) continue;
        const layer = scanned ? 'scan' : 'current';
        const module = posix
          .dirname(path)
          .split('/')
          .filter((x) => x !== '全量扫描')
          .at(-1);
        const rev = scanned ? scan : main;
        entries.push({ path, layer, system, module, revision: rev || '' });
      }
    }
    walk(system);
  }
  // All other Markdown files are accepted, including files directly in a selected folder.
  const indexed=new Set(entries.map(row=>row.path));
  function generic(dir='',depth=0){
    if(depth>64)return;
    for(const file of readdirSync(join(root,dir),{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
      if(file.name.startsWith('.') || file.isSymbolicLink() || ['node_modules','vendor','dist','build'].includes(file.name))continue;
      const path=dir?dir+'/'+file.name:file.name;
      if(!dir && ['CPS','DMP','FMS'].includes(file.name) && file.isDirectory())continue;
      if(file.isDirectory()){generic(path,depth+1);continue;}
      if(!file.isFile() || !/\.md$/i.test(path) || indexed.has(path))continue;
      const info=lstatSync(join(root,path));
      if(info.nlink!==1 || info.size>1024*1024)continue;
      const system=/(?:^|[\/ _-])(CPS|DMP|FMS)(?=$|[\/ _-])/i.exec(root+'/'+path)?.[1]?.toUpperCase() || /^\uFEFF?#\s+(CPS|DMP|FMS)(?![a-z])/i.exec(local(root,path))?.[1]?.toUpperCase() || '其他';
      entries.push({path,system,module:posix.dirname(path)==='.'?'文档':posix.dirname(path).split('/').at(-1),layer:path.includes('/全量扫描/')?'scan':'current',revision:''});
    }
  }
  generic();
  return entries;
}
export function sources(root){
  if(!Array.isArray(root))return singleSources(root);
  const rows=[],seen=new Set();
  // Parent roots win deterministically; overlapping selections never duplicate a file.
  for(const entry of [...root].sort((a,b)=>rootPath(a).length-rootPath(b).length || rootPath(a).localeCompare(rootPath(b)))){
    if(entry.available===false)continue;
    const path=rootPath(entry);
    let docs;
    try{docs=singleSources(path);}catch{continue;}
    for(const doc of docs){
      const file=join(path,doc.path);
      if(seen.has(file))continue;
      seen.add(file);rows.push({...doc,path:documentPrefix(entry)+doc.path});
    }
  }
  return rows;
}
function addDoc(db) {
  const doc = db.prepare('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?,?,?)');
  const part = db.prepare(
    'INSERT INTO chunks(path,start,end,heading,kind,tag,body,caption,sources,links) VALUES(?,?,?,?,?,?,?,?,?,?)',
  );
  const fts = db.prepare('INSERT INTO words(rowid,title,heading,body) VALUES(?,?,?,?)');
  const symbol = db.prepare('INSERT OR IGNORE INTO identifiers VALUES(?,?)');
  const edge = db.prepare('INSERT OR IGNORE INTO edges VALUES(?,?,?)');
  const semantic = db.prepare('INSERT INTO profiles VALUES(?,?,?,?,?,?,?)');
  return (info, text) => {
    const { path, system, module, layer, revision, digest } = info;
    const { title, chunks } = parseDocument(path, text);
    const filename = posix.basename(path, '.md');
    const alias = plain(
      text
        .slice(0, 1900)
        .split('\n')
        .filter((x) => /菜单代码|菜单路由|^\*\*菜单|^\*\*.*→/.test(x))
        .join(' '),
    ).slice(0, 155);
    const kind = /^(INDEX|产品菜单导航|生成说明|同步核验报告)$/i.test(filename)
      ? 'nav'
      : /^(modules|database|源码索引)$/i.test(filename)
        ? 'tech'
        : /业务动线|业务验收矩阵/.test(path)
          ? 'flow'
          : 'topic';
    doc.run(path, system, module, layer, title, revision, digest, text.split('\n').length, alias, kind);
    const titleWords = tokens([title, module, filename, alias].join(' ')).join(' ');
    for (const p of chunks) {
      const id = part.run(
        path,
        p.start,
        p.end,
        p.heading,
        p.kind,
        p.tag,
        p.body,
        p.caption,
        JSON.stringify(p.sources),
        JSON.stringify(p.links),
      ).lastInsertRowid;
      fts.run(id, titleWords, tokens(p.heading).join(' '), tokens(p.body).join(' '));
      for (const term of p.ids) symbol.run(term, id);
      for (const dst of p.links) edge.run(path, dst, p.tag === 'flow' ? '业务动线' : '文档引用');
    }
    for (const p of profilesFor({ ...info, title }, chunks))
      semantic.run(p.id, p.collection, p.path, p.start, p.end, p.tag, p.text);
  };
}
export function syncIndex({ dir, root }, { rebuild = false, progress = () => {}, checkpoint = () => {} } = {}) {
  const db = openDB(dir);
  try {
    const entries = sources(root);
    db.exec('BEGIN IMMEDIATE');
    const previous = new Map(
      db
        .prepare('SELECT path,digest,layer,revision FROM docs')
        .all()
        .map((row) => [row.path, row]),
    );
    const insert = addDoc(db),
      remove = db.prepare('DELETE FROM docs WHERE path=?');
    const full = rebuild || readMeta(db, 'format') !== FORMAT;
    let changed = 0,
      done = 0;
    const fingerprint = entries.map((info) => {
      const text = readFileSync(safeFile(root, info.path), 'utf8');
      const digest = hash(text),
        old = previous.get(info.path);
      previous.delete(info.path);
      if (full || old?.digest !== digest || old?.revision !== info.revision || old?.layer !== info.layer) {
        if (old) remove.run(info.path);
        insert({ ...info, digest }, text);
        changed++;
      }
      done++;
      if (done % 8 === 0 || done === entries.length)
        progress({ phase: 'index', done, total: entries.length, path: info.path });
      checkpoint(info.path);
      return [info.path, info.revision, info.layer, digest];
    });
    for (const path of previous.keys()) remove.run(path);
    const generation = hash(FORMAT + JSON.stringify(fingerprint));
    setMeta(db, 'format', FORMAT);
    setMeta(db, 'generation', generation);
    setMeta(db, 'synced', new Date().toISOString());
    if (full || changed || previous.size) {
      // Common SDK names create false joins. Keep only discriminative shared symbols
      // and never link a historical or differently scanned revision to a current rule.
      db.exec(`DELETE FROM shared;
        CREATE TEMP TABLE symbols AS SELECT DISTINCT i.term,c.path FROM identifiers i
          JOIN chunks c ON i.chunk=c.id JOIN docs d ON d.path=c.path
          WHERE d.kind='topic' AND d.layer='current' AND length(i.term)>=8
          AND i.term NOT LIKE '%.vue' AND i.term NOT LIKE '%.tsx' AND i.term NOT LIKE '%.java';
        CREATE INDEX symbols_term ON symbols(term,path);
        INSERT INTO shared SELECT a.path,b.path,MIN(a.term),COUNT(*) FROM symbols a JOIN symbols b USING(term)
          WHERE a.path<>b.path AND a.term IN (SELECT term FROM symbols GROUP BY term HAVING count(*) BETWEEN 2 AND 12)
          GROUP BY a.path,b.path;
        DROP TABLE symbols;`);
    }
    if (full || changed || previous.size) db.exec("DELETE FROM meta WHERE key LIKE 'vector:%'");
    db.exec('COMMIT');
    return { generation, changed, removed: previous.size, total: entries.length };
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  } finally {
    db.close();
  }
}
export function counts(db) {
  const groups = db
    .prepare(
      "SELECT system,layer,COUNT(*) n,MAX(revision) revision FROM docs WHERE layer IN ('current','scan') GROUP BY system,layer ORDER BY system,layer",
    )
    .all();
  const total = groups.reduce((sum, x) => sum + x.n, 0);
  const chunks = db.prepare('SELECT COUNT(*) n FROM chunks').get().n;
  const profiles = db.prepare('SELECT COUNT(*) n FROM profiles').get().n;
  return {
    groups,
    total,
    chunks,
    profiles,
    generation: readMeta(db, 'generation') || '',
    synced: readMeta(db, 'synced') || '',
  };
}
export function layerSQL(layer, alias = 'd') {
  if (layer === 'code') return '0';
  if (layer === 'scan') return alias + ".layer='scan'";
  if (layer && !['primary', 'current'].includes(layer)) throw Error('资料范围无效');
  if (layer === 'primary') return alias + ".layer='current'";
  return '(' + alias + ".layer='current' OR (" + alias + ".layer='scan' AND " + alias + ".system<>'CPS'))";
}
export const sysSQL = (system) => (systems.includes(system) ? " AND d.system='" + system + "'" : '');
export function listDocs(db, { system, layer, filter = '' }) {
  const match = canon(filter);
  return db
    .prepare(
      'SELECT path,title,system,module,layer,revision,lines,kind FROM docs d WHERE ' +
        layerSQL(layer) +
        sysSQL(system) +
        ' ORDER BY path',
    )
    .all()
    .filter((d) => !match || canon(d.title + ' ' + d.path).includes(match));
}
export function document(db, root, { path, line = 1, until = 0, digest }) {
  const doc = db.prepare("SELECT * FROM docs WHERE path=? AND layer IN ('current','scan')").get(path);
  if (!doc) throw Error('原文已移除，请重新搜索');
  let original;
  try {
    original = readFileSync(safeFile(root, path), 'utf8');
  } catch {
    throw Error('原文已移除或无法读取，请同步文档');
  }
  if (hash(original) !== doc.digest || (digest && digest !== doc.digest)) throw Error('原文已变化，请同步后重新搜索');
  const lines = original.split(/\r?\n/);
  const focus = Math.max(1, Math.min(lines.length, Math.trunc(line) || 1));
  const first = Math.max(1, focus - 12),
    last = Math.min(lines.length, Math.max(focus + 55, Math.min(until, focus + 140)));
  const links = relations(db, doc);
  return {
    ...doc,
    first,
    last,
    focus,
    lines: lines.length,
    content: lines.slice(first - 1, last).map((s) => s.slice(0, 3000)),
    links,
  };
}
export function relations(db, doc) {
  if (!['current', 'scan'].includes(doc.layer)) return [];
  const layer = doc.layer;
  const rows = db
    .prepare(
      `SELECT d.path,d.title,d.system,d.layer,e.reason FROM (
      SELECT dst path,reason FROM edges WHERE src=? UNION ALL SELECT src path,'被引用' FROM edges WHERE dst=?
    ) e JOIN docs d ON d.path=e.path WHERE ` +
        layerSQL(layer) +
        ` AND d.kind<>'nav' ORDER BY d.kind='topic' DESC,d.path LIMIT 32`,
    )
    .all(doc.path, doc.path);
  const related = db
    .prepare(
      `SELECT d.path,d.title,d.system,d.layer,s.reason FROM shared s JOIN docs d ON d.path=s.dst
    WHERE s.src=? AND ` +
        layerSQL(layer) +
        ` ORDER BY d.system<>? DESC,s.weight DESC,d.path LIMIT 6`,
    )
    .all(doc.path, doc.system);
  return [...new Map([...related, ...rows].map((d) => [d.path, d])).values()].slice(0, 16);
}
