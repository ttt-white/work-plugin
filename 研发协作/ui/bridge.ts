import { getPanelAPI } from '../src/sdk.ts';
import {
  itemKey,
  project as cps,
  sources,
  pageSize,
  type Batch,
  type Connection,
  type Item,
  type Requests,
  type Saved,
  type Source,
} from '../shared/protocol.ts';

export async function request<K extends keyof Requests>(name: K, input: Requests[K][0], signal?: AbortSignal) {
  const work = getPanelAPI();
  signal?.throwIfAborted();
  // An in-flight read may need another page while the menu is cached. Resume
  // only cancellable reads. Never queue a write for a future user session.
  const canWait = name !== 'tapd.save' && name !== 'tapd.addComment' && name !== 'tapd.saveTimesheet' && name !== 'tapd.open';
  if (work.visible === false && signal && canWait) {
    await new Promise<void>((resolve, reject) => {
      const listener = work.on('visibility.changed', ({ visible }) => {
        if (!visible) return;
        listener.dispose();
        signal.removeEventListener('abort', abort);
        resolve();
      });
      const abort = () => {
        listener.dispose();
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
    });
    signal.throwIfAborted();
  }
  if (work.visible === false) throw new Error('请回到 TAPD 面板后重试。');
  if (!work.host.has('plugin.request')) throw new Error('请在 Work 中确认 TAPD Worker 正在运行，再重试。');
  return work.plugin.request(name, input, signal ? { signal } : undefined) as Promise<Requests[K][1]>;
}
export function message(error: unknown) {
  return error instanceof Error && error.message ? error.message : '请求没有完成，请重试。';
}
export type Preferences = { source: Source; workspace: string };
export const favoritesKey = 'favorites.v1.';
// The detail view may be newer than its list row. Keep just the fields that
// appear in a saved row, never the full description or its link.
export function snapshot(item: Item, project: string): Saved {
  const { workspace, kind, id, title, status, priority, owner, modified } = item;
  return {
    workspace,
    kind,
    id,
    title,
    status,
    priority,
    owner,
    modified,
    project,
    ...(item.iterationId && { iterationId: item.iterationId }),
    ...(item.iterationName && { iterationName: item.iterationName }),
  };
}
// Spread snapshots across 16 small values under the host's 256 KiB per-key
// and 5 MiB total limits, with one atomic host write per star or unstar.
function bucket(item: Saved) {
  return Number(item.id.slice(-5)) % 16;
}
export async function loadLibrary() {
  const store = getPanelAPI().storage;
  const [keys, preferences] = await Promise.all([store.keys(), store.get('preferences')]);
  const raw = preferences as Partial<Preferences> | null;
  const prefs: Preferences = {
    source: raw?.source && Object.hasOwn(sources, raw.source) ? raw.source : 'auto',
    workspace: cps.id,
  };
  const saved = new Map<string, Saved>();
  // Bound simultaneous storage reads, including on a cold native bridge.
  const used = keys.filter((key) => key.startsWith(favoritesKey));
  for (let i = 0; i < used.length; i += 4) {
    const groups = await Promise.all(used.slice(i, i + 4).map((key) => store.get(key)));
    for (const group of groups) {
      if (group === null || group === undefined) continue;
      if (!Array.isArray(group)) throw new Error('无法读取本地收藏。');
      for (const item of group as Saved[]) {
        if (
          typeof item?.id !== 'string' ||
          !/^\d+$/.test(item.id) ||
          typeof item.workspace !== 'string' ||
          !['story', 'bug'].includes(item.kind) ||
          !['title', 'project', 'status', 'modified', 'owner', 'priority'].every(
            (k) => typeof item[k as keyof Saved] === 'string',
          )
        ) {
          throw new Error('本地收藏数据不完整。');
        }
        saved.set(itemKey(item), snapshot(item, item.project));
      }
    }
  }
  return { prefs, saved };
}
export async function toggleSaved(saved: Map<string, Saved>, item: Saved) {
  const key = itemKey(item);
  const next = new Map(saved);
  if (saved.has(key)) next.delete(key);
  else next.set(key, item);
  await writeGroup(next, bucket(item));
  return next;
}
async function writeGroup(next: Map<string, Saved>, group: number) {
  const values = [...next.values()].filter((entry) => bucket(entry) === group);
  if (new TextEncoder().encode(JSON.stringify(values)).length > 250 * 1024) {
    throw new Error('本地收藏空间已满，请先取消部分收藏。');
  }
  await getPanelAPI().storage.set(favoritesKey + group, values);
}

// Only request IDs explicitly starred. Skip inaccessible projects, keep
// missing rows as snapshots, and update each affected storage value once.
export async function refreshSaved(
  saved: Map<string, Saved>,
  connection: Connection,
  signal: AbortSignal,
  only?: string,
) {
  const projects = new Map(connection.projects.map((project) => [project.id, project.name]));
  const batches = new Map<string, Batch>();
  const queue: Batch[] = [];
  for (const [item, { workspace, kind, id }] of saved) {
    if (only && item !== only) continue;
    if (workspace !== cps.id || !projects.has(workspace)) continue;
    const key = workspace + '/' + kind;
    let batch = batches.get(key);
    if (!batch || batch.ids.length >= pageSize) {
      batch = { session: connection.session, workspace, kind, ids: [] };
      batches.set(key, batch);
      queue.push(batch);
    }
    batch.ids.push(id);
  }
  const next = new Map(saved);
  const changed = new Set<number>();
  const received = new Set<string>();
  for (const batch of queue) {
    signal.throwIfAborted();
    const rows = await request('tapd.batch', batch, signal).catch(() => []);
    for (const row of rows) {
      const key = itemKey(row);
      if (
        !saved.has(key) ||
        !batch.ids.includes(row.id) ||
        row.kind !== batch.kind ||
        row.workspace !== batch.workspace
      )
        continue;
      received.add(key);
      const latest = snapshot(row, projects.get(row.workspace)!);
      if (JSON.stringify(saved.get(key)) === JSON.stringify(latest)) continue;
      next.set(key, latest);
      changed.add(bucket(latest));
    }
  }
  signal.throwIfAborted();
  const persisted = new Map(saved);
  let failed = false;
  for (const group of changed) {
    try {
      await writeGroup(next, group);
      for (const [key, item] of next) if (bucket(item) === group) persisted.set(key, item);
    } catch {
      failed = true;
    }
  }
  return {
    saved: persisted,
    missing: [...saved].filter(([key, x]) => x.workspace === cps.id && (!only || key === only)).length - received.size,
    failed,
  };
}
