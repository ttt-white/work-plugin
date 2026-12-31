import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { json } from 'node:stream/consumers';

const maxBytes = 12 * 1024 * 1024;
function extension(bytes) {
  const hex = bytes.toString('hex', 0, 12);
  if (hex.startsWith('89504e470d0a1a0a')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (/^47494638(37|39)61/.test(hex)) return 'gif';
  if (/^52494646.{8}57454250/.test(hex)) return 'webp';
}

function trustedUrl(requested, attachment, workspace) {
  if (String(attachment?.workspace_id) !== workspace || typeof requested !== 'string') return;
  const path = URL.parse(attachment.value ?? requested, 'https://www.tapd.cn');
  const url = URL.parse(attachment.download_url);
  if (!path || !['https://www.tapd.cn', 'https://file.tapd.cn'].includes(path.origin) ||
      path.username || path.password || path.pathname !== requested || !/^\/tfl\/(captures|pictures)\/.+/.test(requested) ||
      /%(?:2f|5c|00)/i.test(path.pathname) || !url || url.origin !== 'https://file.tapd.cn' ||
      url.username || url.password || !/^\/attachments\/tmp_download\/.+/.test(url.pathname)) return;
  const owner = path.pathname.match(/tapd_(\d{8})_/i)?.[1];
  if (!owner || owner === workspace) return url;
}

async function fetchImage(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
      if (!r.ok || !r.body || Number(r.headers.get('content-length')) > maxBytes) {
        await r.body?.cancel();
        if (r.status >= 500 && !attempt) continue;
        return { error: [401, 403, 410].includes(r.status) ? 'refresh' : r.ok ? 'too-large' : 'http-' + r.status };
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of r.body) {
        size += chunk.length;
        if (size > maxBytes) return { error: 'too-large' };
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      const ext = extension(bytes);
      return ext ? { bytes, ext } : { error: 'invalid-image' };
    } catch {
      if (attempt) return { error: 'network' };
    }
  }
}

async function save(dir, n, { bytes, ext }) {
  let name = 'img' + n + '.' + ext;
  for (let attempt = 0; attempt < 2; attempt++) {
    const dest = join(dir, name);
    try {
      const file = await open(dest, 'wx', 0o600);
      try {
        try { await file.writeFile(bytes); } finally { await file.close(); }
      } catch (error) {
        await unlink(dest);
        throw error;
      }
      return 'images/' + name;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const info = await lstat(dest);
      if (!info.isFile()) throw e;
      if (info.size === bytes.length && bytes.equals(await readFile(dest))) return 'images/' + name;
      name = 'img' + n + '-' + createHash('sha256').update(bytes).digest('hex').slice(0, 12) + '.' + ext;
    }
  }
  throw Error('conflict');
}

export async function downloadImages({ id, images }, root = '.') {
  if (typeof id !== 'string' || !/^11\d{17}$/.test(id) || !Array.isArray(images) ||
      images.some(i => !Number.isSafeInteger(i?.n) || i.n <= 0) ||
      new Set(images.map(i => i.n)).size !== images.length) throw Error('input');
  let dir = root;
  for (const part of ['.docs', id.slice(-7), 'images']) {
    dir = join(dir, part);
    try { await mkdir(dir); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (!(await lstat(dir)).isDirectory()) throw Error('directory');
  }
  const results = [];
  const queue = images.entries();
  async function run() {
    for (const [index, { n, path, attachment }] of queue) {
      const url = trustedUrl(path, attachment, id.slice(2, 10));
      const data = url ? await fetchImage(url) : { error: 'untrusted' };
      try {
        results[index] = data.error ? { n, error: data.error } : { n, file: await save(dir, n, data) };
      } catch { results[index] = { n, error: 'write' }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(images.length, 8) }, run));
  return results;
}

if (import.meta.main) {
  try {
    const results = await downloadImages(await json(process.stdin));
    console.log(JSON.stringify(results));
    if (results.some(r => r.error)) process.exitCode = 1;
  } catch {
    console.error('请检查工单号、图片序号和目标目录。');
    process.exitCode = 2;
  }
}
