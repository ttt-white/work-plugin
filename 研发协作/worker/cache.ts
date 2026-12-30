import { z } from 'zod';
import {
  defaults,
  project,
  type Counts,
  type Item,
  type Kind,
  type ListQuery,
  type WindowInfo,
} from '../shared/protocol.ts';
import { calendar, codePattern, validId } from './data.ts';

export interface Storage {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}
const id = z.string().refine(validId);
const date = z.string().regex(/^\d{4}-\d\d-\d\d$/);
const text = z.string().max(1500);
const statuses = z.record(z.string().regex(codePattern), text);
const stamp = z.number().int().positive();
const schemas = {
  window: z.strictObject({
    today: date,
    start: date,
    end: date,
    updatedAt: stamp,
    iterations: z.array(z.strictObject({ id, name: text, start: date, end: date, current: z.boolean() })),
    statuses: z.strictObject({ story: statuses, bug: statuses }),
  }),
  progress: z.record(
    id,
    z
      .strictObject({ total: z.number().int().nonnegative(), done: z.number().int().nonnegative() })
      .refine((c) => c.total >= c.done),
  ),
  list: z.strictObject({
    updatedAt: stamp,
    rows: z.array(
      z.strictObject({
        workspace: z.literal(project.id),
        kind: z.enum(['story', 'bug']),
        id,
        title: text,
        status: text,
        priority: text,
        owner: text,
        modified: text,
        iterationId: id,
        iterationName: text.optional(),
        related: z.boolean(),
      }),
    ),
  }),
};
export type Summary = { updatedAt: number; rows: (Item & { related: boolean })[] };
export function defaultList(input: ListQuery) {
  return (
    !input.query &&
    input.iteration === 'all' &&
    [...input.statuses].sort().join('|') === [...defaults[input.kind]].sort().join('|')
  );
}
type Slot = 'window' | 'progress' | Kind;
const key = (slot: Slot) => 'cache.cps.v1.' + slot;
// Fixed slots keep the cache bounded independently of account, filter and day.
// A cache miss or full private store must never block a real read or write.
export class SnapshotStore {
  private readonly storage: Storage;
  private readonly scope: string;

  private tail = Promise.resolve();
  constructor(storage: Storage, scope: string) {
    this.storage = storage;
    this.scope = scope;
  }
  private async read(slot: Slot): Promise<unknown> {
    try {
      const raw = (await this.storage.get(key(slot))) as { scope?: string; day?: string; value?: unknown } | null;
      if (raw?.scope === this.scope && raw.day === calendar().today) return raw.value;
    } catch {
      /* Invalid local data simply falls back to MCP. */
    }
    return undefined;
  }
  async load() {
    const { today, start, end } = calendar();
    const win = schemas.window.safeParse(await this.read('window'));
    if (!win.success || win.data.today !== today || win.data.start !== start || win.data.end !== end) return;
    const ids = new Set(win.data.iterations.map((i) => i.id));
    if (
      ids.size !== win.data.iterations.length ||
      win.data.iterations.some(
        (i) => i.start > i.end || i.start > end || i.end < start || i.current !== (i.start <= today && i.end >= today),
      )
    )
      return;
    const [p, story, bug] = await Promise.all([this.read('progress'), this.read('story'), this.read('bug')]);
    const parsed = schemas.progress.safeParse(p);
    const progress: Counts = parsed.success
      ? Object.fromEntries(Object.entries(parsed.data).filter(([id]) => ids.has(id)))
      : {};
    function list(kind: Kind, raw: unknown) {
      const result = schemas.list.safeParse(raw);
      if (!result.success || result.data.rows.some((r) => r.kind !== kind || !ids.has(r.iterationId))) return;
      if (new Set(result.data.rows.map((r) => r.id)).size !== result.data.rows.length) return;
      return result.data;
    }
    return { window: win.data, progress, story: list('story', story), bug: list('bug', bug) };
  }
  save(slot: Slot, value: WindowInfo | Counts | Summary | undefined, day = calendar().today) {
    // A scan started before local midnight must never be stamped as today's.
    if (day !== calendar().today) return this.tail;
    const data = { scope: this.scope, day, value };
    const serialized = JSON.stringify(data);
    const skip =
      !value ||
      Buffer.byteLength(serialized) > 232 * 1024 ||
      /(?:\/attachments\/tmp_download\/|[?&](?:signature|access_token|token|sign|x-amz-signature)=|\bBearer\s+|TAPD_ACCESS_TOKEN)/i.test(
        serialized,
      );
    this.tail = this.tail
      .then(async () => {
        if (skip) await this.storage.delete(key(slot));
        else await this.storage.set(key(slot), data);
      })
      .catch(async () => {
        await this.storage.delete(key(slot)).catch(() => {});
      });
    return this.tail;
  }
}
