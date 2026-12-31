import type { Frame, IndexedFrame, RecordedStep, Replay, ReplayClient, RowRef } from '../contracts/replay.ts';

const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const plain = (value: unknown) => (typeof value === 'string' ? value : '');
export const duration = (ms?: number) => (!positive(ms) ? '—' : ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s');
export const labels: Record<string, string> = {
  midscene: 'Midscene',
  playwright: 'Playwright',
  ego: 'ego lite',
  http: 'HTTP 执行',
  capture: '网页采集',
  desktop: '本机操作',
};
export function sourceLabel(key: string) {
  return Object.hasOwn(labels, key) ? labels[key] : key || '执行步骤';
}
export const active = (status: string) =>
  ['queued', 'running', 'waiting', 'pending', 'stopping', 'starting'].includes(status);
export const failed = (status: string) => ['error', 'failed', 'timeout', 'timedOut', 'timed_out'].includes(status);
const states: Record<string, string> = {
  unknown: '未确认',
  passed: '通过',
  finished: '完成',
  failed: '失败',
  error: '异常',
  skipped: '跳过',
  canceled: '已取消',
  cancelled: '已取消',
  stopped: '已停止',
  stopping: '停止中',
  interrupted: '已中断',
  queued: '排队中',
  pending: '等待中',
  waiting: '等待中',
  running: '运行中',
  starting: '启动中',
  timeout: '超时',
  timedOut: '超时',
  timed_out: '超时',
};
export const statusText = (status: string) => (Object.hasOwn(states, status) ? states[status] : '未知');
export function cleanFrames(items: Frame[], ref?: RowRef): Frame[] {
  const bySeq = new Map<number, Frame>();
  for (const raw of items) {
    if (!raw || !positive(raw.seq) || !plain(raw.title)) continue;
    if (ref && (('runId' in raw && raw.runId !== ref.runId) || ('rowId' in raw && raw.rowId !== ref.rowId))) continue;
    const imageRef = /^[\w-]{1,96}$/.test(plain(raw.imageRef)) ? raw.imageRef : undefined;
    bySeq.set(raw.seq, {
      seq: raw.seq,
      title: raw.title,
      source: plain(raw.source),
      detail: plain(raw.detail),
      status: plain(raw.status),
      at: positive(raw.at) ? raw.at : undefined,
      duration: positive(raw.duration) ? raw.duration : undefined,
      // Legacy Test writes zero for a missing usage object. Never infer free calls from that sentinel.
      tokens: positive(raw.tokens) ? raw.tokens : undefined,
      category: plain(raw.category),
      group: plain(raw.group),
      image: raw.image === true || !!imageRef,
      imageRef,
      ...([raw.x, raw.y].every((n) => typeof n === 'number' && n >= 0 && n <= 100) ? { x: raw.x, y: raw.y } : {}),
    });
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

// Map original case indices before filtering a mixed batch. Never mix SDK detail and fallback steps.
export function fromIndex(
  ref: RowRef,
  index: number,
  frames: unknown[],
  steps: RecordedStep[],
  source = 'playwright',
  screenshot = false,
): Replay {
  const revisions = new Map<string, IndexedFrame>();
  for (const value of frames) {
    const f = value as IndexedFrame;
    if (!f || f.index !== index || !plain(f.title) || (f.seq != null && !positive(f.seq))) continue;
    const key = plain(f.taskId)
      ? JSON.stringify([f.executionId, f.taskId])
      : f.seq
        ? 'seq:' + f.seq
        : JSON.stringify([f.at, f.title, f.instruction, f.detail, f.image, f.duration, f.status, f.x, f.y]);
    revisions.set(key, f);
  }
  const items: Frame[] = revisions.size
    ? [...revisions.values()].map((f, i) => ({
        seq: f.seq ?? i + 1,
        source: 'midscene',
        title: f.title!,
        status: f.status ?? '',
        at: f.at,
        duration: f.duration,
        imageRef: plain(f.image),
        x: f.x,
        y: f.y,
        detail: f.detail,
        group: f.instruction,
        tokens: f.tokens,
      }))
    : steps.map((s, i) => ({
        seq: i + 1,
        source,
        title: s.text,
        status: s.status,
        detail: s.error,
        duration: s.duration,
        at: s.at,
      }));
  return { ...ref, items: cleanFrames(items), screenshot, warning: !items.length ? '没有可读取的步骤。' : undefined };
}
export function replayClock(ms: number) {
  const seconds = Math.floor(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000);
  const two = (value: number) => String(value).padStart(2, '0');
  return (seconds >= 3600 ? Math.floor(seconds / 3600) + ':' : '') + two(Math.floor(seconds / 60) % 60) + ':' + two(seconds % 60);
}
export function frameOffset(data: Replay, index: number): number | undefined {
  const at = data.items[index]?.at;
  const origin = data.videoStarted || data.items.find((item) => positive(item.at))?.at;
  return positive(at) && positive(origin) ? Math.max(0, at - origin) : undefined;
}
export function frameAtOffset(data: Replay, offset: number): number {
  let selected = 0;
  let latest = -1;
  data.items.forEach((_, index) => {
    const at = frameOffset(data, index);
    if (at !== undefined && at <= offset && at >= latest) { selected = index; latest = at; }
  });
  return selected;
}
// Bound decoded thumbnails for large recordings while retaining the active step.
export function filmstripIndices(items: Frame[], selected: number, limit = 80): number[] {
  if (!items.length) return [];
  const count = Math.max(3, Math.floor(limit));
  if (items.length <= count) return items.map((_, i) => i);
  const indices = new Set([0, items.length - 1, Math.min(items.length - 1, Math.max(0, selected))]);
  for (let i = 1; i < count - 2; i++) indices.add(Math.round(i * (items.length - 1) / (count - 2)));
  return [...indices].sort((a, b) => a - b);
}
export function timing(items: Frame[]) {
  return items.length > 1 && items.every((step, i) => positive(step.at) && (!i || step.at! > items[i - 1]!.at!));
}
export function usage(items: Frame[], total?: number) {
  if (positive(total)) return total.toLocaleString('zh-CN') + ' Token';
  const counted = items.filter((item) => positive(item.tokens));
  if (!counted.length) return '用量未知';
  return (
    (counted.length === items.length ? '' : '已记录 ') +
    counted.reduce((sum, item) => sum + item.tokens!, 0).toLocaleString('zh-CN') +
    ' Token' +
    (counted.length === items.length ? '' : ' · 部分未知')
  );
}
export function failureIndex(data: Replay) {
  const i = data.items.findIndex((item) => failed(item.status));
  if (i >= 0) return i;
  return data.items.findIndex((item) => item.seq === data.failedStep);
}
export function checkedImage(src: unknown) {
  if (
    typeof src !== 'string' ||
    src.length > 16 * 1024 * 1024 ||
    !/^data:image\/(?:png|jpeg|webp);base64,[a-z\d+/]+=*$/i.test(src)
  )
    throw Error('图片不可用');
  return src;
}
export async function readReplay(client: ReplayClient, ref: RowRef, visible: () => boolean = () => true): Promise<Replay> {
  let cursor: number | string = 0;
  const seen = new Set<string>();
  const items: Frame[] = [];
  const result: Replay = { ...ref, items: [] };
  while (visible()) {
    if (seen.has(String(cursor)) || items.length >= 20000) {
      result.warning = '回放分页异常或步骤过多，已显示读取到的步骤。';
      break;
    }
    seen.add(String(cursor));
    try {
      const page = await client.list({ ...ref, cursor, size: 160 });
      if (!page || !Array.isArray(page.items)) throw Error('无法识别回放数据，请重新读取。');
      if (('runId' in page && page.runId !== ref.runId) || ('rowId' in page && page.rowId !== ref.rowId))
        throw Error('回放与当前执行行不符。');
      items.push(...page.items);
      result.screenshot ||= page.screenshot === true;
      result.failedStep ||= page.failedStep;
      result.videoStarted ||= page.videoStarted;
      result.error ||= plain(page.error);
      if (!page.items.length || page.nextCursor === null || page.nextCursor === '') break;
      if (page.nextCursor !== undefined) cursor = page.nextCursor;
      else if (positive(page.total) && items.length < page.total) cursor = items.length;
      else break;
    } catch (error) {
      if (!items.length) throw error;
      result.warning = '部分步骤读取失败，已保留可查看的内容。';
      break;
    }
  }
  result.items = cleanFrames(items, ref);
  return result;
}
