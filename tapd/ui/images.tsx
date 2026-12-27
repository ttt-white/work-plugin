import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { ImageOff, LoaderCircle, Maximize2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Block, Target } from '../shared/protocol.ts';
import { message, request } from './bridge.ts';

// Bound outstanding downloads and leave message budget for filters and tasks.
let active = 0;
const queue: Array<() => void> = [];
const calls: number[] = [];
async function readImage(target: Target, key: string, signal: AbortSignal) {
  if (active >= 3) await new Promise<void>((ok) => queue.push(ok));
  active++;
  try {
    const chunks: ArrayBuffer[] = [];
    let offset: number | null = 0;
    let mime = '';
    while (offset !== null) {
      signal.throwIfAborted();
      while (calls.length && calls[0]! < Date.now() - 10000) calls.shift();
      if (calls.length >= 95) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        continue;
      }
      calls.push(Date.now());
      const part: import('../shared/protocol.ts').ImagePart = await request(
        'tapd.image',
        { ...target, key, offset },
        signal,
      );
      const bytes = Uint8Array.from(atob(part.data), (v) => v.charCodeAt(0));
      chunks.push(bytes.buffer);
      if (
        !bytes.length ||
        offset + bytes.length > 12 * 1024 * 1024 ||
        (part.next !== null && part.next !== offset + bytes.length) ||
        (mime && part.mime !== mime)
      )
        throw new Error('图片数据不完整。');
      mime = part.mime;
      offset = part.next;
    }
    return URL.createObjectURL(new Blob(chunks, { type: mime }));
  } finally {
    active--;
    queue.shift()?.();
  }
}
function Lightbox({ src, alt, close }: { src: string; alt: string; close: () => void }) {
  const [zoom, set] = useState(100);
  // A child dialog can receive keyboard focus before Radix reorders its
  // document listeners. Route an immediate Escape to the photo only.
  useLayoutEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      event.stopPropagation();
      event.preventDefault();
      close();
    };
    window.addEventListener('keydown', dismiss, true);
    return () => window.removeEventListener('keydown', dismiss, true);
  }, [close]);
  function scale(by: number) {
    set((x) => Math.max(25, Math.min(400, x + by)));
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        showClose={false}
        className="h-[94dvh] max-h-[94dvh] w-[96vw] max-w-none gap-0 overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">图片预览</DialogTitle>
        <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
          <DialogDescription className="flex-1 truncate text-xs">{alt}</DialogDescription>
          <Button size="icon-toolbar" variant="ghost" aria-label="缩小" onClick={() => scale(-25)}>
            <ZoomOut data-icon="inline-start" />
          </Button>
          <Button
            variant="ghost"
            size="toolbar"
            className="w-12 tabular-nums"
            title="重置缩放"
            onClick={() => set(100)}
          >
            {zoom}%
          </Button>
          <Button size="icon-toolbar" variant="ghost" aria-label="放大" onClick={() => scale(25)}>
            <ZoomIn data-icon="inline-start" />
          </Button>
          <Button size="icon-toolbar" variant="ghost" aria-label="关闭图片" onClick={close}>
            <X data-icon="inline-start" />
          </Button>
        </header>
        <div
          className="min-h-0 flex-1 overflow-auto"
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) scale(e.deltaY < 0 ? 25 : -25);
          }}
        >
          <div
            className="grid h-full min-w-full place-items-center"
            style={{ width: Math.max(zoom, 100) + '%', height: Math.max(zoom, 100) + '%' }}
          >
            <Button
              variant="plain"
              className="flex size-full min-h-0 min-w-0 cursor-zoom-in items-center justify-center"
              aria-label={zoom === 100 ? '切换至两倍大小' : '恢复原始大小'}
              onDoubleClick={() => set(zoom === 100 ? 200 : 100)}
              onClick={(event) => {
                if (event.detail === 0) set(zoom === 100 ? 200 : 100);
              }}
            >
              <img
                alt={alt}
                src={src}
                className="min-h-0 min-w-0 object-contain"
                style={{ width: Math.min(zoom, 100) + '%', height: Math.min(zoom, 100) + '%' }}
              />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
export function Photo({ image, target }: { image: Extract<Block, { type: 'image' }>; target: Target }) {
  const [src, show] = useState(''),
    [error, fail] = useState(''),
    [attempt, retry] = useState(0),
    [large, expand] = useState(false);
  const host = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const { session, workspace, kind, id } = target;
  useEffect(() => {
    if (!image.key) return;
    const ctrl = new AbortController();
    let url = '';
    let started = false;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting || started) return;
        started = true;
        observer.disconnect();
        void readImage({ session, workspace, kind, id }, image.key, ctrl.signal)
          .then((v) => {
            url = v;
            if (ctrl.signal.aborted) URL.revokeObjectURL(v);
            else show(v);
          })
          .catch((e) => {
            if (!ctrl.signal.aborted) fail(message(e));
          });
      },
      { rootMargin: '160px' },
    );
    observer.observe(host.current!);
    return () => {
      observer.disconnect();
      ctrl.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [image.key, session, workspace, kind, id, attempt]);
  return (
    <span ref={host} className="my-3 block min-h-12">
      {!image.key || error ? (
        <span className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-xs text-muted-foreground">
          <ImageOff />
          {error || '此图片请在 TAPD 中查看'}
          {image.key && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                show('');
                fail('');
                retry((n) => n + 1);
              }}
            >
              <RotateCcw data-icon="inline-start" className="size-3" />
              重试图片
            </Button>
          )}
        </span>
      ) : src ? (
        <Button
          ref={trigger}
          variant="plain"
          className="group relative block max-w-full cursor-zoom-in overflow-hidden rounded-lg border border-border bg-muted/40"
          aria-label={'放大查看 ' + image.alt}
          onClick={() => expand(true)}
        >
          <img
            src={src}
            alt={image.alt}
            onError={() => fail('图片解码失败')}
            className="max-h-80 max-w-full object-contain"
          />
          <span className="absolute right-2 bottom-2 rounded bg-foreground/70 p-1 text-background opacity-0 group-hover:opacity-100">
            <Maximize2 data-icon="inline-start" />
          </span>
        </Button>
      ) : (
        <span className="flex min-h-20 items-center justify-center gap-2 rounded-lg bg-muted/60 text-xs text-muted-foreground">
          <LoaderCircle className="motion-safe:animate-spin" />
          加载图片…
        </span>
      )}
      {large && src && (
        <Lightbox
          src={src}
          alt={image.alt}
          close={() => {
            expand(false);
            requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
          }}
        />
      )}
    </span>
  );
}
export function Blocks({ data, target }: { data: Block[]; target: Target }) {
  return (
    <>
      {data.map((b, index) =>
        b.type === 'text' ? (
          <p key={index} className="text-[13px] leading-6 wrap-anywhere whitespace-pre-wrap">
            {b.value}
          </p>
        ) : (
          <Photo key={b.key || index} image={b} target={target} />
        ),
      )}
    </>
  );
}
