// Local and legacy hosts send complete verified paragraphs. Keep references
// and grapheme clusters intact. Live host deltas go directly to the transcript.
function units(text: string) {
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh') : null;
  return text.split(/(\[\d+\])/g).flatMap((part, i) =>
    i % 2 ? [part] : segmenter ? Array.from(segmenter.segment(part), s => s.segment) : Array.from(part));
}

export function responseStream(signal: AbortSignal, publish: (text: string) => void) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let shown = '', target = '', rest: string[] = [], frame = 0, time = 0, credit = 0;
  let drained: (() => void) | undefined;
  function close() {
    cancelAnimationFrame(frame);
    frame = 0;
    drained?.();
    drained = undefined;
  }
  signal.addEventListener('abort', close, {once: true});
  function tick(now: number) {
    if (signal.aborted) return;
    // Accelerate large bursts without adding an unbounded delay to completion.
    credit += Math.min(80, now - time) * Math.max(0.055, rest.length / 600);
    time = now;
    const count = reduced.matches ? rest.length : Math.floor(credit);
    if (count) {
      credit -= count;
      shown += rest.splice(0, count).join('');
      publish(shown);
    }
    if (rest.length) frame = requestAnimationFrame(tick);
    else close();
  }
  function push(text: string) {
    if (signal.aborted || target === text) return;
    target = text;
    if (!target.startsWith(shown) || reduced.matches) {
      close();
      shown = target;
      publish(shown);
      return;
    }
    rest = units(target.slice(shown.length));
    if (!frame && rest.length) {
      time = performance.now();
      credit = 1;
      frame = requestAnimationFrame(tick);
    }
  }
  return {
    push,
    finish(text: string) {
      push(text);
      if (frame) return new Promise<void>(resolve => { drained = resolve; });
    },
  };
}
