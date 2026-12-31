import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

// Playwright's own binary can read VP9 WebM and encode PNG. The iframe only
// allows image data URLs under Work's CSP. No local web server or file URL.
export async function duration(decoder, file) {
  const log = await new Promise((resolve) => {
    execFile(decoder, ['-hide_banner', '-i', file], { windowsHide: true, timeout: 10000 }, (_error, _out, err) => resolve(err));
  });
  const match = log.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
  if (!match) throw Error('录屏未能完成，请重新准备 Chromium 后重试。');
  return Math.round(3600000 * Number(match[1]) + 60000 * Number(match[2]) + 1000 * Number(match[3]));
}

export async function finishVideo({ video, dir, keep, decoder }) {
  const target = join(dir, 'recording.webm');
  try {
    if (!video || !keep) return 0;
    const file = await video.path();
    if (!(await stat(file)).size) throw Error('录屏文件为空。');
    const ms = await duration(decoder, file);
    if (ms < 1) throw Error('未能读取录屏时长。');
    await rename(file, target);
    return ms;
  } finally {
    // This includes any additional tabs, partial files and successful runs
    // when the project is configured to retain failures only.
    await rm(join(dir, 'capture'), { force: true, recursive: true });
  }
}

const header = Buffer.from('89504e470d0a1a0a', 'hex');
async function* images(stream) {
  let buffer = Buffer.alloc(0);
  let pos = 8;
  for await (const chunk of stream) {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    while (pos + 12 <= buffer.length) {
      if (!buffer.subarray(0, 8).equals(header)) throw Error('无法解析录屏。');
      const end = pos + buffer.readUInt32BE(pos) + 12;
      if (end > 8 * 1024 * 1024) throw Error('录屏帧过大。');
      if (end > buffer.length) break;
      if (buffer.toString('ascii', pos + 4, pos + 8) === 'IEND') {
        yield buffer.subarray(0, end);
        buffer = buffer.subarray(end);
        pos = 8;
      } else pos = end;
    }
  }
  if (buffer.length) throw Error('录屏内容不完整。');
}

const frameMs = 80;
const maxChunk = 192 * 1024;
// One backpressured decoder per viewer. A seek creates a new reader, and a
// lost panel or a cancelled request cannot leave an unbounded encoder running.
export class Playback {
  #readers = new Map();
  constructor(decoder) { this.decoder = decoder; }
  close(owner, token) {
    const reader = this.#readers.get(token);
    if (reader && reader.owner === owner) {
      this.#readers.delete(token);
      clearTimeout(reader.timer);
      reader.child.kill();
      reader.child.stdout.destroy();
    }
  }
  dispose() {
    for (const [key, { owner }] of this.#readers) this.close(owner, key);
  }
  async read(owner, file, total, query, signal) {
    signal?.throwIfAborted();
    if (!total) throw Error('本次未保留录屏。');
    let token = query.token;
    if (!token) {
      if (!Number.isSafeInteger(query.offsetMs) || query.offsetMs < 0) throw Error('播放位置无效。');
      if (this.#readers.size >= 8) throw Error('请先关闭其他视频。');
      const start = Math.min(query.offsetMs, Math.max(0, total - frameMs));
      token = randomUUID();
      const child = spawn(this.decoder, [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-ss', String(start / 1000), '-i', file,
        '-r', '12.5', '-vf', 'scale=1024:-2', '-threads', '2', '-c:v', 'png', '-compression_level', '2',
        '-f', 'image2', '-update', '1', 'pipe:1',
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      const finished = new Promise((resolve) => child.once('error', () => resolve(-1)).once('close', resolve));
      this.#readers.set(token, { owner, file, child, finished, frames: images(child.stdout), nextMs: start, pending: null });
    }
    const reader = this.#readers.get(token);
    if (!reader || reader.owner !== owner || reader.file !== file || reader.busy) throw Error('回放已中断，请重新播放。');
    reader.busy = true;
    const close = () => this.close(owner, token);
    clearTimeout(reader.timer);
    reader.timer = setTimeout(close, 20000).unref();
    signal?.addEventListener('abort', close, { once: true });
    try {
      const parts = [];
      let done = false, space = maxChunk;
      while (space > 0 && parts.length < 5) {
        if (!reader.pending) {
          const frame = await reader.frames.next();
          if (frame.done) {
            if (await reader.finished !== 0) throw Error('无法读取视频，请在运行环境中重新准备 Chromium。');
            close();
            done = true;
            break;
          }
          reader.pending = frame.value;
        }
        // A non-final piece must not include base64 padding. The iframe
        // concatenates consecutive pieces before decoding an image.
        const take = reader.pending.length <= space ? reader.pending.length : space - space % 3;
        if (!take) break;
        const complete = take === reader.pending.length;
        parts.push({ time: reader.nextMs, data: reader.pending.subarray(0, take).toString('base64'), complete });
        space -= take;
        reader.pending = complete ? null : reader.pending.subarray(take);
        if (complete) reader.nextMs += frameMs;
      }
      return { token, total, parts, done };
    } catch (error) {
      close();
      throw error;
    } finally {
      reader.busy = false;
      signal?.removeEventListener('abort', close);
    }
  }
}
