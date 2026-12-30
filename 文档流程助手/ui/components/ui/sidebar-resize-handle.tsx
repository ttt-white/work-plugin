import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { LEFT_MIN, RIGHT_MIN } from '@/work/lib/sidebar-layout';

type Gesture = {
  pointerId: number;
  move: (clientX: number) => void;
  stop: (clientX?: number) => void;
};

export function SidebarResizeHandle({
  side,
  width,
  maxWidth,
  minWidth = side === 'left' ? LEFT_MIN : RIGHT_MIN,
  defaultWidth = side === 'left' ? 280 : 350,
  controls,
  setWidth,
}: {
  side: 'left' | 'right';
  width: number;
  maxWidth: number;
  minWidth?: number;
  defaultWidth?: number;
  controls?: string;
  setWidth: (width: number) => void;
}) {
  const left = side === 'left';
  const direction = left ? 1 : -1;
  const drag = useRef<Gesture | null>(null);
  useLayoutEffect(() => () => drag.current?.stop(), [side, width, maxWidth, setWidth]);

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    const handle = event.currentTarget;
    const { pointerId, clientX: origin } = event;
    const nextWidth = (x: number) => Math.min(maxWidth, Math.max(minWidth, Math.round(width + direction * (x - origin))));
    event.preventDefault();
    handle.setPointerCapture(pointerId);
    handle.dataset['dragging'] = 'true';

    // The guide can move without changing the layout of the Git list or any chat pane.
    // Save the width only when the pointer is released.
    let pointer = origin;
    let preview = width;
    let frame = 0;
    const events = new AbortController();
    const { signal } = events;
    const cancel = () => stop();
    window.addEventListener('resize', cancel, { signal });
    window.addEventListener('blur', cancel, { signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) stop();
      },
      { signal },
    );
    window.addEventListener(
      'keydown',
      (key) => {
        if (key.key !== 'Escape' || key.isComposing) return;
        key.preventDefault();
        key.stopPropagation();
        stop();
      },
      { capture: true, signal },
    );

    function stop(final?: number) {
      drag.current = null;
      events.abort();
      if (frame) cancelAnimationFrame(frame);
      handle.removeAttribute('data-dragging');
      handle.style.removeProperty('transform');
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      if (final === undefined) return;
      const next = nextWidth(final);
      if (next !== width) setWidth(next);
    }

    drag.current = {
      pointerId,
      move(clientX) {
        pointer = clientX;
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          const next = nextWidth(pointer);
          if (preview === next) return;
          preview = next;
          handle.style.transform = 'translateX(' + direction * (next - width) + 'px)';
        });
      },
      stop,
    };
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={left ? '调整侧边栏宽度' : '调整右侧边栏宽度'}
      aria-controls={controls ?? (left ? 'workspace-list-region' : 'right-sidebar-content')}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      tabIndex={0}
      className={left ? 'app-sidebar-resize' : 'right-resize-handle'}
      onPointerDown={start}
      onPointerMove={(event) => {
        if (event.pointerId === drag.current?.pointerId) drag.current.move(event.clientX);
      }}
      onPointerUp={(event) => {
        if (event.pointerId === drag.current?.pointerId) drag.current.stop(event.clientX);
      }}
      onPointerCancel={(event) => {
        if (event.pointerId === drag.current?.pointerId) drag.current.stop();
      }}
      onLostPointerCapture={(event) => {
        if (event.pointerId === drag.current?.pointerId) drag.current.stop();
      }}
      onDoubleClick={() => setWidth(defaultWidth)}
      onKeyDown={(event) => {
        if (drag.current) return;
        switch (event.key) {
          case 'ArrowLeft':
            setWidth(width - direction * 10);
            break;
          case 'ArrowRight':
            setWidth(width + direction * 10);
            break;
          case 'Home':
            setWidth(minWidth);
            break;
          case 'End':
            setWidth(maxWidth);
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
    />
  );
}
