import { useEffect, useMemo, useRef, useState } from 'react';
import { project, type Counts } from '../shared/protocol.ts';
import { message, request } from './bridge.ts';
import { usePanelVisible } from './use-data.ts';

// One batch at a time. Scrolling past a card before the debounce expires
// should not start an expensive scan for it. The Worker owns the daily totals.
export function useProgress(session: string, revision: string) {
  const active = usePanelVisible();
  const seen = useMemo(() => new Set<string>(), [session, revision]);
  const list = useRef<HTMLDivElement>(null);
  const [counts, setCounts] = useState<Counts>({});
  const [loading, setLoading] = useState<string[]>([]);
  const [error, fail] = useState('');
  const reload = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    const root = list.current;
    if (!root || !session || !active) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined,
      running = false,
      stopped = false;
    const visible = new Set<string>(),
      manual = new Set<string>();
    function schedule() {
      clearTimeout(timer);
      timer = window.setTimeout(() => void scan(), 350);
    }
    async function scan() {
      if (signal.aborted || running || stopped) return;
      const refresh = manual.size > 0;
      const ids = (refresh ? [...manual] : [...visible].filter((id) => !seen.has(id))).slice(0, 6);
      if (!ids.length) return;
      running = true;
      setLoading(ids);
      ids.forEach((id) => manual.delete(id));
      try {
        const batch = await request('tapd.progress', { session, workspace: project.id, ids, refresh }, signal);
        if (signal.aborted) return;
        ids.forEach((id) => seen.add(id));
        setCounts((prev) => ({ ...prev, ...batch }));
        fail('');
      } catch (e) {
        if (signal.aborted) return;
        manual.clear();
        stopped = true;
        fail(message(e));
      } finally {
        running = false;
        if (!signal.aborted) {
          setLoading([]);
          if (!stopped) schedule();
        }
      }
    }
    setLoading([]);
    fail('');
    reload.current = (id) => {
      manual.add(id);
      stopped = false;
      void scan();
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.progress!;
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        schedule();
      },
      { root },
    );
    for (const card of root.querySelectorAll('[data-progress]')) observer.observe(card);
    return () => {
      clearTimeout(timer);
      controller.abort();
      observer.disconnect();
    };
  }, [session, seen, active]);
  return { list, counts, loading, error, refresh: (id: string) => reload.current(id) };
}
