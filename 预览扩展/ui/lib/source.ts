import type { PreviewProviderAPI } from '../../src/sdk.ts';

export const MiB = 1 << 20;
export class PreviewError extends Error {}

/** Requests in one iframe share Work's four in-flight slots, including media seeks. */
export class FileSource {
  readonly size: number;
  readonly ext: string;
  readonly chunk: number;
  private readonly api: PreviewProviderAPI;
  private available = 4;
  private waiters: Array<() => void> = [];
  private controller = new AbortController();
  readonly signal = this.controller.signal;
  constructor(api: PreviewProviderAPI) {
    this.api = api;
    this.size = api.size;
    this.chunk = Math.min(api.maxChunkSize, MiB);
    this.ext = api.name.split('.').at(-1)!.toLowerCase();
  }
  ready() { if (!this.signal.aborted) this.api.ready(); }
  close() { this.controller.abort(); }
  fail(cause: unknown, hint = '预览失败，请检查文件是否完整或换用其他预览器') {
    if (this.signal.aborted) return;
    this.close();
    this.api.fail(cause instanceof PreviewError ? cause.message : hint);
  }
  check(limit: number) {
    if (!this.size) throw new PreviewError('文件为空，请换一个文件预览');
    if (this.size > limit * MiB) throw new PreviewError('文件超过 ' + limit + ' MiB，请使用本机应用打开');
  }
  private async part(offset: number, length: number) {
    if (this.available) this.available--;
    else await new Promise<void>(resolve => this.waiters.push(resolve));
    try {
      this.signal.throwIfAborted();
      const bytes = await this.api.read(offset, length);
      this.signal.throwIfAborted();
      if (bytes.byteLength !== length) throw new PreviewError('文件读取不完整，请重新打开');
      return bytes;
    } finally {
      const wake = this.waiters.shift();
      if (wake) wake(); else this.available++;
    }
  }
  async read(offset: number, length: number) {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length <= 0 || offset + length > this.size)
      throw new PreviewError('文件内容不完整，无法读取指定位置');
    if (length <= this.chunk) return this.part(offset, length);
    const target = new Uint8Array(length);
    let next = 0;
    const copy = async () => {
      while (next < length) {
        const start = next;
        next += this.chunk;
        const part = await this.part(offset + start, Math.min(this.chunk, length - start));
        target.set(new Uint8Array(part), start);
      }
    };
    await Promise.all(Array.from({length: Math.min(4, Math.ceil(length / this.chunk))}, copy));
    return target.buffer;
  }
  all(limit: number) {
    this.check(limit);
    return this.read(0, this.size);
  }
}

export function checkPixels(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
    throw new PreviewError('无法识别图片尺寸，请检查文件');
  if (width > 16384 || height > 16384 || width * height > 40_000_000)
    throw new PreviewError('图片尺寸过大，请缩小至 4000 万像素以内且单边不超过 16384 像素');
}
