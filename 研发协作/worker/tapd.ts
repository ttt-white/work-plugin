import {
  defaults,
  itemKey,
  fallbackStatus,
  commentLimit,
  pageSize,
  project,
  type Batch,
  type CommentPage,
  type Counts,
  type Detail,
  type Identity,
  type Item,
  type Kind,
  type ListQuery,
  type Page,
  type Iteration,
  type WindowInfo,
} from '../shared/protocol.ts';
import {
  calendar,
  codePattern,
  entity,
  formatPeople,
  label,
  priorities,
  record,
  related,
  roles,
  rows,
  searchOptions,
  severities,
  totalCount,
  trimCache,
  validId,
  value,
  workspace_id,
  type Raw,
} from './data.ts';
import type { ReadTool } from './mcp.ts';
import { RateLimitError, TapdError } from './errors.ts';
import { defaultList, type SnapshotStore } from './cache.ts';
import { Media } from './media.ts';
import { parseDescription } from './description.ts';

const storyType = '1168905005001000402';
const common = 'id,workspace_id,status,iteration_id,modified,priority_label,';
const fields = {
  story: common + 'name,workitem_type_id,' + roles.story.join(','),
  bug: common + 'title,severity,' + roles.bug.join(','),
};
const detailFields = { story: ',created,due,description', bug: ',created,deadline,due,description' };
const batchSize = 100;
const scanKey = (kind: Kind, iteration: string, query: string, statuses: string[]) =>
  JSON.stringify([kind, iteration, query, [...statuses].sort()]);
type Scan = {
  kind: Kind;
  iteration: string;
  items: Item[];
  mine: Set<string>;
  updatedAt: number;
  seen: Set<string>;
  next: number;
  complete: boolean;
  total: number | null;
  pending?: { work: Promise<void>; signal: AbortSignal };
};
function finishPage(raw: Raw[], page: number, total: number | null) {
  return !raw.length || (total === null ? raw.length < batchSize : page * batchSize >= total);
}
function ensureMoved(before: number, after: number, received: number) {
  if (received && before === after) throw new TapdError('TAPD 返回重复页，请刷新后重试。');
}
export class TapdReader {
  private readonly call: ReadTool;
  private readonly web: string;
  readonly media: Media;
  private mini = false;
  private window?: WindowInfo;
  private loading?: Promise<WindowInfo>;
  private epoch = 0;
  private readonly maps = new Map<string, Record<string, string>>();
  private readonly totals = new Map<string, { total: number; done: number }>();
  private readonly scans = new Map<string, Scan>();
  private readonly cache?: SnapshotStore;
  private readonly details = new Map<string, Detail>();
  private readonly threads = new Map<string, CommentPage>();
  private readonly commentEpochs = new Map<string, number>();
  readonly currentUser: string;
  constructor(call: ReadTool, web: string, cache?: SnapshotStore, currentUser = '') {
    this.currentUser = currentUser;
    this.cache = cache;
    this.call = call;
    this.web = web;
    this.media = new Media(call, web);
  }
  async restore() {
    const saved = await this.cache?.load();
    if (!saved) return;
    this.window = saved.window;
    for (const [id, count] of Object.entries(saved.progress)) this.totals.set(id, count);
    for (const kind of ['story', 'bug'] as const) {
      this.maps.set([kind, kind === 'story' ? storyType : '', false].join('/'), saved.window.statuses[kind]);
      const scan = saved[kind];
      if (!scan) continue;
      const items = scan.rows.map(({ related: _, ...item }) => item);
      this.scans.set(scanKey(kind, 'all', '', defaults[kind]), {
        kind,
        iteration: 'all',
        items,
        mine: new Set(scan.rows.filter((r) => r.related).map((r) => r.id)),
        seen: new Set(items.map((i) => i.id)),
        next: 1,
        complete: true,
        total: items.length,
        updatedAt: scan.updatedAt,
      });
    }
  }
  invalidateComments(input: Identity) {
    const key = itemKey(input);
    this.commentEpochs.set(key, (this.commentEpochs.get(key) ?? 0) + 1);
    for (const page of this.threads.keys()) if (page.startsWith(key + '/')) this.threads.delete(page);
  }
  async afterSave(input: Identity, iterations: string[]) {
    this.epoch++;
    this.details.delete(itemKey(input));
    this.invalidateComments(input);
    for (const [key, scan] of this.scans) if (scan.kind === input.kind) this.scans.delete(key);
    for (const id of iterations) this.totals.delete(id);
    await this.cache?.save(input.kind, undefined);
    await this.cache?.save('progress', Object.fromEntries(this.totals), this.window?.today);
  }
  invalidate() {
    this.epoch++;
    this.window = undefined;
    this.loading = undefined;
    this.scans.clear();
    this.totals.clear();
    this.maps.clear();
    this.details.clear();
    this.threads.clear();
    this.commentEpochs.clear();
  }
  async statuses(kind: Kind, type: string, signal: AbortSignal, end = false) {
    const key = [kind, kind === 'bug' ? '' : type || storyType, end].join('/');
    const memo = this.maps.get(key);
    if (memo) return memo;
    const epoch = this.epoch;
    try {
      const response = await this.call(
        end ? 'get_workflows_last_steps' : 'get_workflows_status_map',
        {
          workspace_id,
          options: { system: kind, ...(kind === 'story' ? { workitem_type_id: type || storyType } : {}) },
        },
        signal,
      );
      const map = Object.fromEntries(
        Object.entries(record(record(response).data))
          .filter(([code, v]) => codePattern.test(code) && value(v))
          .map(([code, v]) => [code, value(v)]),
      );
      if (!Object.keys(map).length) throw new TapdError('缺少工作流状态。');
      if (epoch === this.epoch) this.maps.set(key, map);
      return map;
    } catch (error) {
      signal.throwIfAborted();
      if (end || error instanceof RateLimitError) throw error;
      // One missing workflow endpoint must not turn a page into 100 failed
      // requests. A manual refresh clears this fallback along with other maps.
      if (epoch === this.epoch) this.maps.set(key, fallbackStatus[kind]);
      return fallbackStatus[kind];
    }
  }
  private async loadWindow(signal: AbortSignal): Promise<WindowInfo> {
    const { start, end, today, startdate, enddate } = calendar();
    const all = new Map<string, Iteration>();
    const received = new Set<string>();
    for (let page = 1; ; page++) {
      const result = await this.call(
        'get_iterations',
        {
          workspace_id,
          options: { startdate, enddate, page, limit: batchSize, fields: 'id,name,startdate,enddate,workspace_id' },
        },
        signal,
      );
      const data = rows(result, 'Iteration');
      const before = received.size;
      for (const raw of data) {
        const id = value(raw.id),
          a = value(raw.startdate).slice(0, 10),
          b = value(raw.enddate).slice(0, 10);
        received.add(id);
        if (
          !validId(id) ||
          !/^\d{4}-\d\d-\d\d$/.test(a) ||
          !/^\d{4}-\d\d-\d\d$/.test(b) ||
          a > b ||
          a > end ||
          b < start
        )
          continue;
        all.set(id, { id, name: value(raw.name) || id, start: a, end: b, current: a <= today && today <= b });
      }
      if (data.length < batchSize) break;
      ensureMoved(before, received.size, data.length);
    }
    const iterations = [...all.values()].sort(
      (a, b) =>
        Number(b.current) - Number(a.current) ||
        b.start.localeCompare(a.start) ||
        b.end.localeCompare(a.end) ||
        a.name.localeCompare(b.name),
    );
    const [story, bug] = await Promise.all([
      this.statuses('story', storyType, signal),
      this.statuses('bug', '', signal),
    ]);
    return { start, end, today, iterations, statuses: { story, bug }, updatedAt: Date.now() };
  }
  async iterations(signal: AbortSignal, refresh = false): Promise<WindowInfo> {
    if (this.window && this.window.today !== calendar().today) this.invalidate();
    if (this.window && !refresh) return this.window;
    if (this.loading) {
      try {
        return await this.loading;
      } catch {
        signal.throwIfAborted();
        if (this.loading) return this.loading;
      }
    }
    const previousMaps = refresh ? new Map(this.maps) : undefined;
    if (refresh) this.maps.clear();
    const pending = this.loadWindow(signal);
    this.loading = pending;
    try {
      const info = await pending;
      signal.throwIfAborted();
      if (this.loading === pending) {
        if (
          this.window &&
          JSON.stringify([this.window.iterations, this.window.statuses]) !==
            JSON.stringify([info.iterations, info.statuses])
        ) {
          this.epoch++;
          this.scans.clear();
          await this.cache?.save('story', undefined);
          await this.cache?.save('bug', undefined);
        }
        this.window = info;
        await this.cache?.save('window', info, info.today);
      }
      return info;
    } catch (error) {
      if (previousMaps && this.loading === pending) for (const [key, v] of previousMaps) this.maps.set(key, v);
      throw error;
    } finally {
      if (this.loading === pending) this.loading = undefined;
    }
  }
  private async fetch(kind: Kind, options: Raw, signal: AbortSignal) {
    const result = await this.call(
      kind === 'story' ? 'get_stories_or_tasks' : 'get_bug',
      { workspace_id, options: { ...entity(kind), ...options } },
      signal,
    );
    if (kind === 'story' && value(record(result).url_template, 1024).includes('/tapd_fe/t/index/')) this.mini = true;
    const data = rows(result, kind === 'story' ? 'Story' : 'Bug');
    if (data.some((r) => !validId(value(r.id)))) throw new TapdError('工单编号不属于 CPS项目汇总。');
    return { data, total: totalCount(result) };
  }
  async one(item: Identity, signal: AbortSignal, extra = '') {
    const { data } = await this.fetch(
      item.kind,
      {
        id: item.id,
        limit: 1,
        page: 1,
        fields: [...new Set((fields[item.kind] + detailFields[item.kind] + extra).split(','))].join(','),
      },
      signal,
    );
    const raw = data[0];
    if (!raw || value(raw.id) !== item.id) throw new TapdError('未找到该工单，可能已删除或不再有访问权限。');
    return raw;
  }
  private async item(raw: Raw, kind: Kind, signal: AbortSignal): Promise<Item> {
    const status = value(raw.status),
      iterationId = value(raw.iteration_id);
    const map = await this.statuses(kind, value(raw.workitem_type_id) || (kind === 'story' ? storyType : ''), signal);
    return {
      workspace: project.id,
      kind,
      id: value(raw.id),
      title: value(kind === 'story' ? raw.name : raw.title, 1500) || '未命名工单',
      owner: formatPeople(kind === 'story' ? raw.owner : raw.current_owner).slice(0, 500),
      status: Object.hasOwn(map, status) ? map[status]! : status,
      priority: label(priorities, raw.priority_label),
      modified: value(raw.modified),
      iterationId,
      iterationName:
        iterationId === '0'
          ? '待规划'
          : this.window?.iterations.find((i) => i.id === iterationId)?.name || value(raw.iteration_name) || iterationId,
    };
  }
  private async advance(scan: Scan, input: ListQuery, ids: string[], signal: AbortSignal) {
    const { kind, statuses } = input;
    const search = searchOptions(input.query, kind);
    // Keep each native call short, even when scanning a large unplanned backlog.
    for (let pass = 0; pass < 6 && !scan.complete; pass++) {
      const { data, total } = await this.fetch(
        kind,
        {
          ...search,
          iteration_id: ids.join('|'),
          ...(statuses.length ? { status: statuses.join('|') } : {}),
          fields: fields[kind],
          order: 'modified desc',
          limit: batchSize,
          page: scan.next,
        },
        signal,
      );
      const batch = new Map<string, Item>();
      const seen = new Set<string>();
      for (const raw of data) {
        const id = value(raw.id);
        if (scan.seen.has(id) || seen.has(id)) continue;
        seen.add(id);
        if (
          !ids.includes(value(raw.iteration_id)) ||
          (statuses.length && !statuses.includes(value(raw.status))) ||
          (search.id && id !== search.id)
        )
          continue;
        if (related(raw, kind, this.currentUser)) scan.mine.add(id);
        batch.set(id, await this.item(raw, kind, signal));
      }
      signal.throwIfAborted();
      ensureMoved(0, seen.size, data.length);
      for (const id of seen) scan.seen.add(id);
      scan.items.push(...batch.values());
      scan.complete = finishPage(data, scan.next, total);
      scan.next++;
      scan.total = scan.complete ? scan.items.length : total;
      scan.updatedAt = Date.now();
      if (!input.related && scan.items.length >= input.page * pageSize && total !== null) break;
    }
  }
  async list(input: ListQuery, signal: AbortSignal): Promise<Page> {
    if (input.related && !this.currentUser) throw new TapdError('未能识别当前用户，请查看全部人员或重新连接。');
    const info = await this.iterations(signal);
    const ids =
      input.iteration === '0'
        ? ['0']
        : info.iterations.filter((i) => input.iteration === 'all' || i.id === input.iteration).map((i) => i.id);
    if (!ids.length) return { items: [], hasMore: false, total: 0 };
    const key = scanKey(input.kind, input.iteration, input.query, input.statuses);
    const allKey = scanKey(input.kind, 'all', input.query, input.statuses);
    const overall = this.scans.get(allKey);
    let scan = this.scans.get(key);
    if (!scan && !input.refresh && input.iteration !== '0' && overall?.complete) {
      const items = overall.items.filter((r) => ids.includes(r.iterationId!));
      scan = { ...overall, iteration: input.iteration, items, total: items.length };
    }
    const previous = scan;
    if (!scan || (input.refresh && input.page === 1 && !scan.pending)) {
      scan = {
        kind: input.kind,
        iteration: input.iteration,
        items: [],
        mine: new Set(),
        updatedAt: 0,
        seen: new Set(),
        next: 1,
        complete: false,
        total: null,
      };
      this.scans.set(key, scan);
      trimCache(this.scans, 10);
    }
    while (scan.pending) {
      const pending = scan.pending;
      try {
        await pending.work;
      } catch (error) {
        signal.throwIfAborted();
        if (!pending.signal.aborted) throw error;
        if (this.scans.get(key) !== scan) return this.list(input, signal);
      }
    }
    signal.throwIfAborted();
    if (!scan.complete && (input.related || scan.items.length < input.page * pageSize)) {
      const pending = { work: this.advance(scan, input, ids, signal), signal };
      scan.pending = pending;
      try {
        await pending.work;
        delete scan.pending;
        if (this.scans.get(key) === scan) {
          // A newer list supersedes overlapping views, including searches and
          // status filters. Never discard the last good data on a failed read.
          if (input.refresh) {
            for (const [otherKey, other] of this.scans) {
              if (other === scan || other.kind !== input.kind) continue;
              const overlap =
                input.iteration === other.iteration ||
                (input.iteration !== '0' &&
                  other.iteration !== '0' &&
                  (input.iteration === 'all' || other.iteration === 'all'));
              if (overlap) this.scans.delete(otherKey);
            }
            if (input.iteration !== '0' && !defaultList(input)) await this.cache?.save(input.kind, undefined);
          }
          if (defaultList(input)) {
            if (scan.complete) {
              const { mine } = scan;
              await this.cache?.save(
                input.kind,
                {
                  updatedAt: scan.updatedAt,
                  rows: scan.items.map((i) => ({ ...i, related: mine.has(i.id) })),
                },
                info.today,
              );
            } else if (input.refresh) await this.cache?.save(input.kind, undefined);
          }
        }
      } catch (error) {
        if (this.scans.get(key) === scan && previous && input.refresh) this.scans.set(key, previous);
        throw error;
      } finally {
        if (scan.pending === pending) delete scan.pending;
      }
    }
    const offset = (input.page - 1) * pageSize;
    const visible = input.related ? scan.items.filter((i) => scan.mine.has(i.id)) : scan.items;
    return {
      updatedAt: scan.updatedAt,
      items: visible.slice(offset, offset + pageSize),
      total: input.related ? (scan.complete ? visible.length : null) : scan.total,
      hasMore: visible.length > offset + pageSize || !scan.complete,
      scanning: !scan.complete && (input.related || scan.items.length < input.page * pageSize),
    };
  }
  async progress(requested: string[], signal: AbortSignal, refresh = false): Promise<Counts> {
    const info = await this.iterations(signal);
    const epoch = this.epoch;
    const ids = [...new Set(requested)].filter((id) => info.iterations.some((i) => i.id === id));
    const needed = ids.filter((id) => refresh || !this.totals.has(id));
    const counts: Counts = Object.fromEntries(needed.map((id) => [id, { done: 0, total: 0 }]));
    if (needed.length)
      await Promise.all(
        (['story', 'bug'] as const).map(async (kind) => {
          const seen = new Set<string>();
          for (let page = 1; ; page++) {
            const { data, total } = await this.fetch(
              kind,
              {
                iteration_id: needed.join('|'),
                fields: 'id,workspace_id,iteration_id,status' + (kind === 'story' ? ',workitem_type_id' : ''),
                order: 'id asc',
                limit: batchSize,
                page,
              },
              signal,
            );
            const before = seen.size;
            for (const r of data) {
              const id = value(r.id),
                iter = value(r.iteration_id);
              if (seen.has(id)) continue;
              seen.add(id);
              if (!needed.includes(iter)) continue;
              const stats = counts[iter]!;
              const ends = await this.statuses(kind, value(r.workitem_type_id), signal, true);
              stats.total++;
              if (Object.hasOwn(ends, value(r.status))) stats.done++;
            }
            ensureMoved(before, seen.size, data.length);
            if (finishPage(data, page, total)) break;
          }
        }),
      );
    if (epoch !== this.epoch) throw new TapdError('迭代已刷新。');
    signal.throwIfAborted();
    for (const id of needed) this.totals.set(id, counts[id]!);
    if (needed.length) await this.cache?.save('progress', Object.fromEntries(this.totals), info.today);
    return Object.fromEntries(ids.map((id) => [id, this.totals.get(id)!]));
  }
  async batch({ kind, ids }: Batch, signal: AbortSignal) {
    const { data } = await this.fetch(
      kind,
      { id: ids.join(','), fields: fields[kind], limit: ids.length, page: 1 },
      signal,
    );
    const items: Item[] = [];
    for (const raw of data) if (ids.includes(value(raw.id))) items.push(await this.item(raw, kind, signal));
    return items;
  }
  link({ kind, id }: Identity) {
    if (kind === 'story' && this.mini) return this.web + '/tapd_fe/t/index/' + project.id + '?workitemId=' + id;
    return this.web + '/' + project.id + '/' + (kind === 'story' ? 'prong/stories' : 'bugtrace/bugs') + '/view/' + id;
  }
  async comments(input: Identity & { page: number; refresh?: boolean }, signal: AbortSignal): Promise<CommentPage> {
    // Fetch three short bridge pages at once. This keeps large rich comments
    // below the host message limit without one MCP request per ten comments.
    const pageSize = 10,
      limit = 30;
    const offset = (input.page - 1) * pageSize;
    const page = Math.floor(offset / limit) + 1;
    const start = offset % limit;
    const slice = (batch: CommentPage): CommentPage => ({
      comments: batch.comments.slice(start, start + pageSize),
      hasMore: batch.hasMore || batch.comments.length > start + pageSize,
      updatedAt: batch.updatedAt,
    });
    const owner = itemKey(input),
      key = owner + '/' + page;
    const cached = this.threads.get(key);
    if (cached && !input.refresh && Date.now() - (cached.updatedAt ?? 0) < 30 * 60_000) return slice(cached);
    const version = this.epoch;
    const epoch = this.commentEpochs.get(owner) ?? 0;
    const types = input.kind === 'story' ? ['stories'] : ['bug', 'bug_remark'];
    const response = await this.call(
      'get_comments',
      {
        workspace_id,
        options: {
          entry_id: input.id,
          entry_type: types.join('|'),
          fields: 'id,workspace_id,entry_id,entry_type,author,created,description',
          order: 'created desc',
          page,
          limit,
        },
      },
      signal,
    );
    const data = rows(response, 'Comment');
    const comments = data.map((raw) => this.comment(input, raw));
    signal.throwIfAborted();
    const result = { comments, hasMore: data.length === limit, updatedAt: Date.now() };
    if (version === this.epoch && epoch === (this.commentEpochs.get(owner) ?? 0)) {
      if (input.page === 1) this.invalidateComments(input);
      this.threads.set(key, result);
      trimCache(this.threads, 30);
    }
    return slice(result);
  }
  comment(input: Identity, raw: Raw) {
    const id = value(raw.id),
      type = value(raw.entry_type);
    if (
      !validId(id) ||
      value(raw.entry_id) !== input.id ||
      value(raw.workspace_id) !== project.id ||
      !(input.kind === 'story' ? type === 'stories' : type === 'bug' || type === 'bug_remark')
    )
      throw new TapdError('评论与当前工单不匹配，请重新读取。');
    const { blocks, truncated } = parseDescription(raw.description, (src, alt) => this.media.inline(input, src, alt), {
      chars: commentLimit,
      blocks: 41,
    });
    return {
      id,
      author: value(raw.author, 100),
      created: value(raw.created, 32),
      remark: type === 'bug_remark',
      blocks,
      truncated,
    };
  }
  async detail(input: Identity & { refresh?: boolean }, signal: AbortSignal): Promise<Detail> {
    const key = itemKey(input),
      cached = this.details.get(key);
    if (!input.refresh && cached && Date.now() - (cached.updatedAt ?? 0) < 30 * 60_000) return cached;
    const epoch = this.epoch;
    const raw = await this.one(input, signal, ',iteration_name,has_attachment');
    const item = await this.item(raw, input.kind, signal);
    const { blocks, description, truncated } = parseDescription(raw.description, (src, alt) =>
      this.media.inline(input, src, alt),
    );
    const files = await this.media.attachments(input, signal);
    const detail = {
      ...item,
      updatedAt: Date.now(),
      blocks,
      description,
      truncated,
      ...files,
      link: this.link(input),
      creator: value(input.kind === 'story' ? raw.creator : raw.reporter),
      created: value(raw.created),
      due: value(raw.deadline) || value(raw.due),
      severity: label(severities, raw.severity),
      developer: formatPeople(input.kind === 'story' ? raw.developer : raw.de),
      cc: formatPeople(raw.cc),
      participant: formatPeople(raw.participator),
    };
    signal.throwIfAborted();
    if (epoch === this.epoch) {
      this.details.set(key, detail);
      trimCache(this.details, 40);
    }
    return detail;
  }
}
