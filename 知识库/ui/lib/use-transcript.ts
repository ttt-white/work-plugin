import type { Turn } from './kb';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

// Follow a live reply, but never move someone reading an earlier message.
export function useTranscript(turn: Turn | undefined) {
  const latest = turn?.requestId;
  const phase = turn?.mode === 'ask' ? turn.phase : undefined;
  const cited = !!turn?.answer && /\[\d+\]/.test(turn.answer);
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);
  const bottom = useCallback(() => {
    const el = viewport.current;
    if (!el) return;
    follow.current = true;
    el.scrollTop = el.scrollHeight;
    setAway(false);
  }, []);
  useLayoutEffect(() => {
    if (!latest) return;
    bottom();
    const el = viewport.current!;
    function track() {
      follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
      setAway(!follow.current);
    }
    el.addEventListener('scroll', track, {passive:true});
    return () => el.removeEventListener('scroll', track);
  }, [latest, bottom]);
  useLayoutEffect(() => {
    const el = viewport.current!, body = content.current!;
    if (!latest) return;
    const live = phase && !['done','stopped','error'].includes(phase);
    // Include the final citation toolbar, except when the user scrolled away
    // or a fallback result has just expanded the full document list.
    if (phase && !live && cited && follow.current) bottom();
    const resize = new ResizeObserver(() => {
      if (!el.clientHeight) return;
      if (live && follow.current) bottom();
      else setAway(el.scrollHeight - el.scrollTop - el.clientHeight >= 32);
    });
    resize.observe(el);
    resize.observe(body);
    return () => resize.disconnect();
  }, [latest, phase, cited, bottom]);
  return {viewport, content, away: !!latest && away, bottom};
}
