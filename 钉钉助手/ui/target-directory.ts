import { useEffect, useMemo, useState } from 'react';
import { errorText, useDesk } from './desk';
import { Service, type Target } from '@/service';

// Only cache in the current panel, partitioned by profile and target kind.
type Directory = {
  items: Target[];
  more: boolean;
  nextCursor?: string;
  skipped?: boolean;
  expires: number;
  searched: Set<string>;
};
const directories = new Map<string, Directory>();
function readDirectory(key: string) {
  const d = directories.get(key);
  return d && d.expires > Date.now() ? d : undefined;
}
function remember(key: string, next: Directory) {
  directories.delete(key);
  if (directories.size >= 6) directories.delete(directories.keys().next().value!);
  directories.set(key, next);
  return next;
}
const normalize = (value: string) => value.trim().normalize('NFKC').toLocaleLowerCase();
const incomplete = '群列表未加载完整，请重试。';

// Fetch sequentially, even across empty pages. The server cursor is opaque.
// Stop on a broken or cyclic continuation instead of silently reporting success.
async function* pages(signal: AbortSignal, profile: string, kind: string, query: string, resume?: Directory) {
  let cursor = resume?.nextCursor ?? '';
  let skipped = !!resume?.skipped;
  const seen = new Set<string>();
  while (!signal.aborted) {
    seen.add(cursor);
    const result = await Service.findTargets(profile, kind, query, cursor, { signal });
    if (signal.aborted) return;
    const next = result.nextCursor;
    skipped ||= !!result.skipped;
    if (skipped && !result.more) {
      yield { ...result, more: true, warning: '部分群聊缺少有效群 ID 或群类型，请刷新群列表。' };
      return;
    }
    if (kind !== 'sender' && result.more && (!next || seen.has(next))) {
      yield { ...result, nextCursor: undefined, warning: result.warning || incomplete };
      return;
    }
    yield { ...result, skipped };
    if (!result.more || !next || result.warning) return;
    cursor = next;
  }
}

export function useTargetDirectory(kind: string, term: string, composing: boolean) {
  const {
    state: { profile },
    online,
    active,
    demo,
  } = useDesk();
  const group = kind === 'group';
  const canRead = online || demo;
  const key = JSON.stringify([profile, kind]);
  const [directory, setDirectory] = useState(() => readDirectory(key));
  const [listing, setListing] = useState(!directory || (group && directory.more));
  const [listError, setListError] = useState('');
  const [request, setRequest] = useState<{ restart: boolean }>();
  const [searching, setSearching] = useState(false);
  const [lookupError, setLookupError] = useState({ query: '', message: '' });
  const [retryQuery, setRetryQuery] = useState('');

  // The list must keep advancing independently of typing, IME and selection.
  useEffect(() => {
    if (!active || !canRead) return;
    const saved = readDirectory(key);
    if (saved && !request && (!group || !saved.more)) {
      setListing(false);
      return;
    }
    const resume = !request?.restart && saved?.nextCursor ? saved : undefined;
    // A refresh replaces a complete list atomically. Keep all existing
    // choices searchable while the replacement is loading or if it fails.
    const keepPrevious = group && saved && !saved.more && saved.items.length > 0;
    const ctrl = new AbortController();
    setListing(true);
    setListError('');
    // Each index can end independently, and only the primary index uses the
    // resume cursor. Query the typed conversation index to exclude DMs.
    const sources = group && !demo ? [kind, 'group-common', 'group-conversations', 'group-managed'] : [kind];
    const buckets = sources.map((_, i) => new Map<string, Target>(i === 0 ? resume?.items.map((t) => [t.id, t]) : []));
    const errors = new Map<string, string>();
    let nextCursor = resume?.nextCursor;
    let skipped = !!resume?.skipped;
    let more = true;
    function publish(loading: boolean) {
      if (ctrl.signal.aborted || (keepPrevious && (loading || errors.size))) return;
      const items = new Map<string, Target>();
      for (const bucket of buckets) {
        for (const item of bucket.values()) {
          const prev = items.get(item.id);
          if (!prev || (prev.name === prev.id && item.name !== item.id)) items.set(item.id, item);
        }
      }
      setDirectory(
        remember(key, {
          items: [...items.values()],
          more: loading || more || !!errors.size,
          nextCursor,
          skipped,
          expires: Date.now() + 120000,
          searched: new Set(),
        }),
      );
    }
    const load = async () => {
      await Promise.all(
        sources.map(async (source, i) => {
          try {
            for await (const page of pages(ctrl.signal, profile, source, '', i === 0 ? resume : undefined)) {
              if (ctrl.signal.aborted) return;
              for (const item of page.items) buckets[i]!.set(item.id, item);
              if (i === 0) {
                more = page.more;
                nextCursor = page.nextCursor;
                skipped = !!page.skipped;
              }
              if (page.warning) errors.set(source, page.warning);
              if (page.more || group) publish(true);
            }
          } catch (e) {
            if (!ctrl.signal.aborted) errors.set(source, errorText(e));
          }
        }),
      );
      if (ctrl.signal.aborted) return;
      publish(false);
      const problem = errors.get(kind) || [...errors.values()][0];
      if (problem) setListError(errors.has(kind) ? problem : '群聊补充目录未加载完整。' + problem);
      setListing(false);
    };
    const timer = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [active, canRead, demo, group, key, profile, kind, request]);

  const q = normalize(term);
  const index = useMemo(
    () => (directory?.items ?? []).map((item) => ({ item, name: normalize(item.name), id: normalize(item.id) })),
    [directory?.items],
  );
  const filtered = useMemo(
    () =>
      q ? index.filter((t) => t.name.includes(q) || t.id.includes(q)).map((t) => t.item) : (directory?.items ?? []),
    [q, index, directory?.items],
  );
  const lookupFailed = lookupError.query === q && lookupError.message;
  const query =
    !listing &&
    active &&
    canRead &&
    !demo &&
    !composing &&
    q &&
    directory &&
    (retryQuery === q || (!filtered.length && !lookupFailed && !directory.searched.has(q)))
      ? term.trim()
      : '';

  // Don't interrupt automatic pagination or repeat a completed local search.
  // Collect all search pages before updating the local filter, otherwise a hit
  // on the first page would cancel its own continuation.
  useEffect(() => {
    if (!directory || !query) {
      setSearching(false);
      return;
    }
    const ctrl = new AbortController();
    setSearching(true);
    const load = async () => {
      const matches = new Map<string, Target>();
      let error = '';
      try {
        for await (const page of pages(ctrl.signal, profile, kind, query)) {
          for (const t of page.items) matches.set(t.id, t);
          if (page.warning) error = page.warning;
        }
      } catch (e) {
        error = errorText(e);
      }
      if (ctrl.signal.aborted) return;
      setSearching(false);
      setRetryQuery('');
      setLookupError({ query: q, message: error });
      if (!matches.size && error) return;
      for (const item of directory.items) if (!matches.has(item.id)) matches.set(item.id, item);
      setDirectory(
        remember(key, {
          ...directory,
          items: [...matches.values()],
          searched: error ? directory.searched : new Set([...directory.searched, q].slice(-32)),
        }),
      );
    };
    const timer = window.setTimeout(() => void load(), 350);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [directory, key, profile, kind, query, q]);

  function loadDirectory(restart: boolean) {
    setListing(true);
    setListError('');
    setRetryQuery('');
    setLookupError({ query: '', message: '' });
    setRequest({ restart });
  }
  return {
    canRead,
    demo,
    q,
    filtered,
    count: index.length,
    more: directory?.more,
    listing,
    refreshing: listing && !!directory && !directory.more,
    loading: listing || searching,
    error: lookupFailed || listError,
    refresh: () => loadDirectory(true),
    retry: () => {
      if (lookupFailed) {
        setLookupError({ query: '', message: '' });
        setRetryQuery(q);
      } else loadDirectory(false);
    },
  };
}
