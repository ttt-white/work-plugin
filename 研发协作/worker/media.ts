import { randomUUID } from 'node:crypto';
import { itemKey, project, type Identity, type ImagePart, type Block } from '../shared/protocol.ts';
import { record, rows, trimCache, value, workspace_id } from './data.ts';
import type { ReadTool } from './mcp.ts';
import { TapdError } from './errors.ts';
const maxBytes = 12 * 1024 * 1024,
  chunkBytes = 384 * 1024;
export function mimeType(b: Uint8Array) {
  const s = Buffer.from(b.subarray(0, 12));
  if (s.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (s.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (/^GIF8[79]a/.test(s.toString('ascii'))) return 'image/gif';
  if (s.toString('ascii', 0, 4) === 'RIFF' && s.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  throw new TapdError('图片格式不受支持或文件已损坏。');
}
export function imagePath(src: string, web: string) {
  const url = URL.parse(src, web);
  const own = URL.parse(web);
  if (
    !url ||
    url.username ||
    url.password ||
    ![own?.origin, 'https://www.tapd.cn', 'https://file.tapd.cn'].includes(url.origin) ||
    !/^\/tfl\/(pictures|captures)\//.test(url.pathname) ||
    /%(?:2f|5c|00)|[\\\0]/i.test(url.pathname)
  )
    return '';
  const code = url.pathname.match(/tapd_(\d{8})_/i)?.[1];
  if (code && code !== project.id) return '';
  return url.pathname;
}
export function downloadUrl(raw: unknown) {
  const url = URL.parse(value(raw, 8192));
  if (
    !url ||
    url.origin !== 'https://file.tapd.cn' ||
    url.username ||
    url.password ||
    !url.pathname.startsWith('/attachments/tmp_download/')
  )
    throw new TapdError('图片下载来源不受信任。');
  return url;
}
async function download(url: URL, signal: AbortSignal) {
  const res = await fetch(url, { signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok || !res.body || res.headers.get('content-type')?.toLowerCase().startsWith('text/html')) {
    await res.body?.cancel();
    throw new TapdError('图片链接已过期或无权读取。');
  }
  if (Number(res.headers.get('content-length')) > maxBytes) {
    await res.body.cancel();
    throw new TapdError('图片超过 12 MiB，请在 TAPD 中查看。');
  }
  let size = 0;
  const buffers: Uint8Array[] = [];
  for await (const b of res.body) {
    size += b.length;
    if (size > maxBytes) throw new TapdError('图片超过 12 MiB，请在 TAPD 中查看。');
    buffers.push(b);
  }
  const bytes = Buffer.concat(buffers);
  if (/^\s*(?:<!doctype html|<html)/i.test(bytes.toString('utf8', 0, 100)))
    throw new TapdError('图片链接已过期或无权读取。');
  return { mime: mimeType(bytes), bytes };
}
type Source = { owner: string; path?: string; attachment?: string };
export class Media {
  private readonly sources = new Map<string, Source>();
  private readonly cache = new Map<string, { mime: string; bytes: Buffer; expires: number }>();
  private readonly call: ReadTool;
  private readonly web: string;
  constructor(call: ReadTool, web: string) {
    this.call = call;
    this.web = web;
  }
  private add(source: Source, alt: string): Block {
    const key = randomUUID();
    this.sources.set(key, source);
    trimCache(this.sources, 1000);
    return { type: 'image', key, alt };
  }
  inline(item: Identity, src: string, alt: string): Block {
    const path = imagePath(src, this.web);
    return path ? this.add({ owner: itemKey(item), path }, alt) : { type: 'image', key: '', alt };
  }
  private async files(item: Identity, signal: AbortSignal) {
    const result = await this.call(
      'get_entity_attachments',
      { workspace_id, options: { entry_id: item.id, type: item.kind } },
      signal,
    );
    return rows(result, 'Attachment').filter((raw) => {
      if (!value(raw.id) || value(raw.entry_id) !== item.id || value(raw.workspace_id) !== project.id) return false;
      return /^image(?:\/|$)/i.test(value(raw.content_type)) || /\.(png|jpe?g|gif|webp)$/i.test(value(raw.filename));
    });
  }
  async attachments(item: Identity, signal: AbortSignal): Promise<{ attachments: Block[]; attachmentError?: string }> {
    try {
      const data = await this.files(item, signal);
      return {
        attachments: data
          .slice(0, 100)
          .map((raw) =>
            this.add({ owner: itemKey(item), attachment: value(raw.id) }, value(raw.filename) || '图片附件'),
          ),
      };
    } catch {
      signal.throwIfAborted();
      return { attachments: [], attachmentError: '图片附件暂时无法读取。' };
    }
  }
  private async resolve(item: Identity, source: Source, signal: AbortSignal) {
    if (source.path) {
      const res = await this.call('get_image', { workspace_id, options: { image_path: source.path } }, signal);
      const att = record(record(record(res).data).Attachment);
      if (
        value(att.workspace_id) !== project.id ||
        (att.value && imagePath(value(att.value, 8192), this.web) !== source.path)
      )
        throw new TapdError('图片与当前项目或工单不匹配。');
      return downloadUrl(att.download_url);
    }
    const row = (await this.files(item, signal)).find((f) => source.attachment && value(f.id) === source.attachment);
    return downloadUrl(row?.download_url);
  }
  async part(input: Identity & { key: string; offset: number }, signal: AbortSignal): Promise<ImagePart> {
    const { key, offset } = input,
      source = this.sources.get(key);
    if (!source || source.owner !== itemKey(input) || offset % chunkBytes !== 0)
      throw new TapdError('图片引用已失效，请重新打开详情。');
    const now = Date.now();
    for (const [id, f] of this.cache) if (f.expires < now) this.cache.delete(id);
    let image = this.cache.get(key);
    if (!image && offset) throw new TapdError('图片读取超时，请重新加载。');
    if (!image) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const url = await this.resolve(input, source, signal);
        try {
          image = {
            ...(await download(url, AbortSignal.any([signal, AbortSignal.timeout(20000)]))),
            expires: now + 60000,
          };
          break;
        } catch (e) {
          signal.throwIfAborted();
          if (attempt || (e instanceof TapdError && !e.message.includes('过期'))) throw e;
        }
      }
    }
    if (!image || offset >= image.bytes.length) throw new TapdError('图片数据不完整。');
    const end = offset + chunkBytes;
    const next = end < image.bytes.length ? end : null;
    if (next) {
      this.cache.set(key, image);
      trimCache(this.cache, 6);
    } else this.cache.delete(key);
    return { data: image.bytes.subarray(offset, end).toString('base64'), next, mime: image.mime };
  }
}
