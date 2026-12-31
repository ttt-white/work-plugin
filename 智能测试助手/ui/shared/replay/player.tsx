import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDot,
  CircleMinus,
  CircleX,
  Crosshair,
  Film,
  ImageOff,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Globe,
  MousePointer2,
  Timer,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Badge } from '@/components/ui/badge';
import { Panel, PanelBody, PanelContent, PanelDescription, PanelFooter, PanelHeader, PanelTitle } from '@/panel-layout';
import { SelectField } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import type { Frame, ImageRequest, Replay, ReplayClient } from '../contracts/replay.ts';
import {
  active,
  checkedImage,
  duration,
  failed,
  failureIndex,
  sourceLabel,
  statusText,
  timing,
  replayClock,
  frameOffset,
  filmstripIndices,
  usage,
} from './timeline.ts';

export function StatusIcon({ status }: { status: string }) {
  if (active(status)) return <Spinner className="size-4 text-muted-foreground" />;
  if (failed(status)) return <CircleX className="size-4 text-destructive" aria-hidden />;
  if (['passed', 'finished'].includes(status))
    return <CircleCheck className="size-4 text-status-success" aria-hidden />;
  return <CircleMinus className="size-4 text-muted-foreground" aria-hidden />;
}
export function StateBadge({ status }: { status: string }) {
  return (
    <Badge
      variant={failed(status) ? 'destructive' : 'secondary'}
      className={cn(
        'gap-1 rounded-md px-1.5',
        ['passed', 'finished'].includes(status) && 'bg-status-success/10 text-status-success',
      )}
    >
      <StatusIcon status={status} />
      {statusText(status)}
    </Badge>
  );
}

function frameQuery(data: Replay, i: number): ImageRequest | undefined {
  const f = data.items[i];
  const ref = { runId: data.runId, rowId: data.rowId };
  if (f?.image || f?.imageRef) return { ...ref, seq: f.seq, ...(f.imageRef ? { imageRef: f.imageRef } : {}) };
  if (
    data.screenshot &&
    (i === Math.max(data.items.length - 1, 0) || (f && (failed(f.status) || data.failedStep === f.seq)))
  )
    return { ...ref, seq: Math.max(1, data.items.at(-1)?.seq ?? 1), kind: 'screenshot' };
}
function useImages(data: Replay, index: number, client: ReplayClient | undefined, enabled: boolean, neighbors = true) {
  const [cache, setCache] = useState<Record<string, string>>({});
  const loading = useRef(new Map<string, Promise<string>>());
  const current = frameQuery(data, index);
  const key = JSON.stringify(current);
  useEffect(() => {
    const read = client?.image;
    if (!enabled || !read) return;
    let stale = false;
    const tasks = (neighbors ? [index, index - 1, index + 1] : [index]).map((i) => frameQuery(data, i)).filter((q): q is ImageRequest => !!q);
    const keys = tasks.map((q) => JSON.stringify(q));
    for (const query of tasks) {
      const k = JSON.stringify(query);
      if (Object.hasOwn(cache, k)) continue;
      let request = loading.current.get(k);
      if (!request) {
        request = read(query)
          .then(checkedImage)
          .catch(() => '')
          .finally(() => loading.current.delete(k));
        loading.current.set(k, request);
      }
      void request.then((value) => {
        if (stale) return;
        setCache((old) => ({
          ...Object.fromEntries(Object.entries(old).filter(([s]) => keys.includes(s))),
          [k]: value,
        }));
      });
    }
    return () => {
      stale = true;
    };
  }, [data, index, client, enabled, neighbors, cache]);
  return {
    src: enabled && current && client?.image ? cache[key] : undefined,
    loading: enabled && current && client?.image && !Object.hasOwn(cache, key),
    final: current?.kind === 'screenshot',
    hasFrame: !!current,
  };
}
export type PlayerProps = {
  data: Replay;
  client?: ReplayClient;
  visible?: boolean;
  textOnly?: boolean;
  label?: string;
  sample?: boolean;
  showUsage?: boolean;
  tokens?: number;
  totalMs?: number;
  replans?: number;
  actions?: ReactNode;
  live?: boolean;
  selectedIndex?: number;
  onSelect?: (index: number) => void;
  media?: ReactNode;
  mediaControls?: ReactNode;
  mediaTitle?: string;
};

export function ReplayPlayer(props: PlayerProps) {
  return <Player key={JSON.stringify([props.data.runId, props.data.rowId])} {...props} />;
}

// Keep the player and any enclosing dialog still. A tall detail starts at its title.
function revealStep(list: HTMLOListElement, step: HTMLElement) {
  if (!list.clientHeight) return;
  const top = step.offsetTop;
  const bottom = top + step.offsetHeight;
  if (top < list.scrollTop || step.offsetHeight >= list.clientHeight) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

function Player({
  data: latest,
  client,
  visible = true,
  textOnly = false,
  label,
  sample = false,
  showUsage,
  tokens,
  totalMs,
  replans,
  actions,
  live: running = false,
  selectedIndex,
  onSelect,
  media,
  mediaControls,
  mediaTitle,
}: PlayerProps) {
  // Keep the displayed frame stable while a live run appends or replaces steps.
  const [expandedReplay, setExpandedReplay] = useState<{ data: Replay; live: boolean }>();
  const { data, live } = expandedReplay ?? { data: latest, live: running };
  const { items } = data;
  const firstBad = failureIndex(data);
  const problem = items[firstBad];
  const last = Math.max(0, items.length - 1);
  const [cursor, setCursor] = useState(firstBad >= 0 ? firstBad : live ? last : 0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState('1');
  const [originalSize, setOriginalSize] = useState(false);
  const [videoError, setVideoError] = useState('');
  const [brokenImage, setBrokenImage] = useState<number>();
  const index = Math.min(last, Math.max(0, selectedIndex ?? cursor));
  const frame = items[index];
  const timed = timing(items);
  const hasMedia = !textOnly && (data.screenshot || items.some((f) => f.image || f.imageRef));
  const { src, loading, final, hasFrame } = useImages(data, index, client, visible && !!hasMedia && !media);
  const showVideo = !!client?.video && !!data.hasVideo && !textOnly;
  const list = useRef<HTMLOListElement>(null);
  const zoom = useRef<HTMLButtonElement>(null);
  const seek = (i: number) => {
    setPlaying(false);
    const next = Math.min(last, Math.max(0, i));
    setCursor(next);
    onSelect?.(next);
  };
  const locateFailure = () => {
    seek(firstBad);
    // Re-locate even when the user has scrolled away without changing the cursor.
    const step = list.current?.children[firstBad];
    if (index === firstBad && list.current && step instanceof HTMLElement) revealStep(list.current, step);
  };
  useEffect(() => {
    if (!visible) {
      setPlaying(false);
      setExpandedReplay(undefined);
    }
  }, [visible]);
  useEffect(() => {
    if (!live && firstBad >= 0) {
      setPlaying(false);
      setCursor(firstBad);
    }
  }, [live, firstBad]);
  useEffect(() => {
    setBrokenImage(undefined);
    setVideoError('');
  }, [index]);
  useEffect(() => {
    if (live && !playing && !expandedReplay) setCursor(last);
  }, [live, last, playing, expandedReplay]);
  useEffect(() => {
    if (!visible || !playing) return;
    if (index === last) {
      setPlaying(false);
      return;
    }
    const ms = timed ? items[index + 1]!.at! - items[index]!.at! : 1400;
    const timer = setTimeout(() => { setCursor(index + 1); onSelect?.(index + 1); }, Math.min(8000, Math.max(400, ms)) / Number(rate));
    return () => clearTimeout(timer);
  }, [playing, index, last, timed, items, visible, rate, onSelect]);
  useLayoutEffect(() => {
    const box = list.current;
    const selected = box?.children[index];
    if (!visible || !box || !(selected instanceof HTMLElement)) return;
    const reveal = () => revealStep(box, selected);
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(box);
    observer.observe(selected);
    return () => observer.disconnect();
  }, [visible, index, frame?.seq]);
  async function video() {
    setVideoError('');
    setPlaying(false);
    const offsetMs = frame?.at && data.videoStarted ? Math.max(0, frame.at - data.videoStarted) : 0;
    try {
      await client?.video?.({ runId: data.runId, rowId: data.rowId, seq: frame?.seq || 1, offsetMs });
    } catch {
      setVideoError('录屏暂不可用，请在运行环境中检查 Chromium。');
    }
  }
  const picture = src && brokenImage !== index && (
    <div className="relative mx-auto w-fit max-w-full">
      <img
        className="mx-auto block max-h-[42dvh] max-w-full object-contain"
        src={src}
        alt={final ? '结尾截图' : (frame?.title ?? '执行截图')}
        onError={() => {
          setBrokenImage(index);
          setExpandedReplay(undefined);
        }}
      />
      {!final && frame?.x != null && frame.y != null && (
        <span
          aria-hidden
          className="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-primary/60 bg-primary/15"
          style={{ left: frame.x + '%', top: frame.y + '%' }}
        >
          <MousePointer2 className="absolute top-2.5 left-2.5 size-5 fill-primary text-primary-foreground" />
        </span>
      )}
    </div>
  );
  const playName = playing ? '暂停' : index === last ? '从头播放' : '播放';
  const thumbnails = filmstripIndices(items, index);
  const controls = mediaControls ?? (items.length > 0 && (
    <div className="flex min-w-0 items-center gap-1 @min-[400px]/player:gap-2" role="group" aria-label="播放控制">
      <Button variant="ghost-muted" size="icon-toolbar" disabled={!index} aria-label="上一步" title="上一步" onClick={() => seek(index - 1)}>
        <ChevronLeft data-icon="inline-start" />
      </Button>
      <Button className="rounded-full" variant="secondary" size="icon-sm" aria-label={playName} title={playName + (hasMedia ? '步骤截图' : '文字步骤')}
        disabled={!last} onClick={() => { if (!playing && index === last) { setCursor(0); onSelect?.(0); } setPlaying(!playing); }}>
        {playing ? <Pause data-icon="inline-start" /> : index === last ? <RotateCcw data-icon="inline-start" /> : <Play className="size-3.5 fill-current" data-icon="inline-start" />}
      </Button>
      <Button variant="ghost-muted" size="icon-toolbar" disabled={index === last} aria-label="下一步" title="下一步" onClick={() => seek(index + 1)}>
        <ChevronRight data-icon="inline-start" />
      </Button>
      <Slider min={0} max={last || 1} disabled={!last} step={1} value={[index]} thumbLabels={['回放进度']}
        thumbValueLabels={['第 ' + (index + 1) + ' 步']} onValueChange={(v) => seek(v[0] ?? 0)}
        className="mx-1 min-w-8 flex-1 cursor-pointer py-2.5 **:data-[slot=slider-track]:h-1 **:data-[slot=slider-thumb]:size-3" />
      <span className="mx-1 shrink-0 text-xs text-muted-foreground tabular-nums">{index + 1} / {items.length}</span>
      <SelectField size="xs" density="compact" label="播放倍速" className="w-[60px] shrink-0 border-transparent px-1 shadow-none dark:bg-transparent"
        value={rate} change={setRate} options={['0.5', '1', '1.5', '2', '4'].map((v) => ({ value: v, label: v + '×' }))} />
    </div>
  ));
  return (
    <section aria-label="步骤回放" className="replay-player @container/player flex min-w-0 flex-col gap-2.5">
      {data.warning && <Alert><AlertDescription>{data.warning}</AlertDescription></Alert>}
      {data.error && <Alert variant="destructive"><CircleX /><AlertDescription className="max-h-32 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
        {problem && <span className="block font-medium">第 {problem.seq} 步 · {problem.title}</span>}{data.error}
      </AlertDescription></Alert>}
      <div className="replay-workbench">
        <aside className="replay-report flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-card" aria-label="执行报告">
          <header className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
            <h3 className="mr-auto text-[13px] font-semibold">执行步骤</h3>
            {totalMs != null && <span className="inline-flex items-center gap-1 text-muted-foreground tabular-nums"><Timer className="size-3.5" aria-hidden />{duration(totalMs)}</span>}
            {firstBad >= 0 && <Button size="xs" variant="outline" onClick={locateFailure}><Crosshair data-icon="inline-start" />定位失败</Button>}
          </header>
          {(showUsage ?? (tokens != null || items.some((item) => item.source === 'midscene' || item.tokens != null))) && !sample && (
            <p className="border-b px-3 py-2 text-xs text-muted-foreground">{usage(items, tokens)}{replans != null && ' · 重规划 ' + replans + ' 次'}</p>
          )}
          {items.length ? <ol ref={list} className="replay-steps scrollbar-sleek relative min-h-0 space-y-0.5 overflow-y-auto py-1" aria-label="执行步骤">
            {items.map((item, i) => <Step key={item.seq} item={item} selected={i === index} onPick={() => seek(i)}
              showSource={!sample || items.some((step) => step.source !== item.source)} />)}
          </ol> : <Empty className="min-h-36"><EmptyMedia variant="icon">{live ? <Spinner /> : <CircleDot />}</EmptyMedia><EmptyHeader>
            <EmptyTitle>{live ? '等待执行步骤' : '暂无步骤'}</EmptyTitle>
            <EmptyDescription>{live ? '运行产生的记录会显示在这里。' : '这次运行没有可用的步骤记录。'}</EmptyDescription>
          </EmptyHeader></Empty>}
          {actions && <div className="flex shrink-0 flex-wrap justify-end gap-1 border-t p-2">{actions}</div>}
        </aside>
        <div className="replay-stage flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-card">
          <header className="flex min-h-10 shrink-0 items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
            <Globe className="size-3.5 shrink-0" aria-hidden />
            <h3 className="min-w-0 flex-1 truncate font-medium text-foreground">{mediaTitle || label || (hasMedia ? '浏览器回放' : '步骤详情')}</h3>
            {sample && <Badge variant="outline" className="rounded-md text-[11px]">示例回放</Badge>}
            {picture && !media && <Button ref={zoom} size="icon-xs" variant="ghost-muted" title="放大截图" aria-label="放大截图"
              onClick={() => { setPlaying(false); setOriginalSize(false); setExpandedReplay({ data, live }); }}><Maximize2 data-icon="inline-start" /></Button>}
          </header>
          {items.length > 0 && <div className="replay-filmstrip scrollbar-sleek flex min-w-0 shrink-0 overflow-x-auto border-b bg-muted/20 p-2" role="group" aria-label="回放时间轴">
            {thumbnails.map((i) => <Thumbnail key={items[i]!.seq} data={data} index={i} selected={i === index} client={client}
              enabled={visible && !textOnly} onSelect={() => seek(i)} />)}
          </div>}
          {(hasMedia || media) && <div className="replay-media flex min-h-0 min-w-0 shrink-0 flex-col">
            <div className="replay-picture grid min-h-24 place-items-center overflow-hidden bg-muted/25">
              {media || picture || <Empty className="min-h-36 gap-2 py-6"><EmptyMedia variant="icon">{loading ? <Spinner /> : <ImageOff />}</EmptyMedia><EmptyHeader><EmptyDescription>
                {loading ? '正在读取截图…' : hasFrame ? '截图不可用，仍可查看执行步骤。' : '此步没有截图'}
              </EmptyDescription></EmptyHeader></Empty>}
            </div>
          </div>}
          {controls && <div className="shrink-0 border-t px-2 py-2">{controls}</div>}
          <div className="replay-caption min-w-0 shrink-0 space-y-1 border-t px-3 py-2.5 text-xs leading-5" aria-live="polite">
            {frame ? <><div className="flex flex-wrap items-center gap-2"><StatusIcon status={frame.status} /><span className="font-medium">第 {frame.seq} 步 · {frame.title}</span>
              <span className="ml-auto text-muted-foreground tabular-nums">{duration(frame.duration)}</span></div>
              {frame.group && <p className="text-muted-foreground wrap-anywhere">{frame.group}</p>}
              {frame.detail && frame.detail !== frame.title && <p className="max-h-24 overflow-y-auto whitespace-pre-wrap text-muted-foreground wrap-anywhere">{frame.detail}</p>}
            </> : <p className="text-muted-foreground">{media ? '按进度条回看已保存的视频。' : '选择步骤后查看执行详情。'}</p>}
            {(!timed || textOnly) && <p className="text-muted-foreground">{textOnly ? '文字回放' : !media ? '按步骤顺序播放' : ''}</p>}
            {showVideo && !!frame?.at && !!data.videoStarted && !media && <Button size="xs" variant="outline" onClick={() => void video()}><Film data-icon="inline-start" />从此步播放视频</Button>}
          </div>
          {videoError && <Alert><AlertDescription>{videoError}</AlertDescription></Alert>}
        </div>
      </div>
      <Panel open={!!expandedReplay} onOpenChange={(open) => { if (!open) setExpandedReplay(undefined); }}>
        <PanelContent wide showClose={false} onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (visible) zoom.current?.focus({ preventScroll: true });
        }}>
          <PanelHeader><PanelTitle>{frame ? '第 ' + frame.seq + ' 步 · ' + frame.title : '结尾截图'}</PanelTitle>
            <PanelDescription>切换原始尺寸可滚动查看细节，按 Esc 返回回放。</PanelDescription></PanelHeader>
          <PanelBody className="gap-0 bg-muted/25"><div className={cn('grid min-h-0 flex-1 place-items-center overflow-auto [&>div]:shrink-0',
            originalSize ? '[&>div]:max-w-none [&_img]:max-h-none [&_img]:max-w-none' : '[&_img]:max-h-[70dvh]')}>{picture}</div></PanelBody>
          <PanelFooter><Button size="toolbar" variant="outline" onClick={() => setOriginalSize(!originalSize)}>{originalSize ? '适应窗口' : '原始尺寸'}</Button>
            <Button size="toolbar" onClick={() => setExpandedReplay(undefined)}><Minimize2 data-icon="inline-start" />退出放大</Button></PanelFooter>
        </PanelContent>
      </Panel>
    </section>
  );
}

function Thumbnail({ data, index, selected, client, enabled, onSelect }: {
  data: Replay; index: number; selected: boolean; client?: ReplayClient; enabled: boolean; onSelect: () => void;
}) {
  const root = useRef<HTMLButtonElement>(null);
  const [nearby, setNearby] = useState(false);
  useEffect(() => {
    if (!enabled || !root.current) return;
    const observer = new IntersectionObserver(([entry]) => setNearby(!!entry?.isIntersecting), { rootMargin: '120px' });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [enabled]);
  const { src } = useImages(data, index, client, enabled && nearby, false);
  const item = data.items[index]!;
  const offset = frameOffset(data, index);
  useLayoutEffect(() => {
    const node = root.current, track = node?.parentElement;
    if (!selected || !node || !track) return;
    const left = node.offsetLeft - track.offsetLeft;
    if (left < track.scrollLeft) track.scrollLeft = left;
    else if (left + node.offsetWidth > track.scrollLeft + track.clientWidth) track.scrollLeft = left + node.offsetWidth - track.clientWidth;
  }, [selected]);
  return <Button ref={root} variant="plain" aria-label={'定位第 ' + item.seq + ' 步 · ' + item.title} aria-pressed={selected} onClick={onSelect}
    className={cn('replay-thumbnail mr-1.5 flex w-28 shrink-0 flex-col gap-1 rounded-md border p-1 text-left focus-visible:ring-inset', selected ? 'border-primary bg-accent' : 'border-transparent hover:bg-accent/60')}>
    <span className="flex w-full items-center justify-between gap-1 px-0.5 text-[10px] text-muted-foreground tabular-nums"><span>{offset === undefined ? '第 ' + item.seq + ' 步' : replayClock(offset)}</span><StatusIcon status={item.status} /></span>
    <span className="grid aspect-video w-full overflow-hidden rounded-sm border bg-muted/40 place-items-center">{src ? <img alt="" src={src} className="size-full object-cover" /> : <span className="line-clamp-2 px-1 text-[10px] leading-4 text-muted-foreground">{item.title}</span>}</span>
  </Button>;
}

function Step({
  item,
  selected,
  onPick,
  showSource,
}: {
  item: Frame;
  selected: boolean;
  onPick: () => void;
  showSource: boolean;
}) {
  const detail = item.detail !== item.title ? item.detail : '';
  return (
    <li>
      <Button
        variant="plain"
        aria-current={selected ? 'step' : undefined}
        onClick={onPick}
        className={cn(
          'grid w-full grid-cols-[1rem_1rem_minmax(0,1fr)_auto] items-start gap-2 rounded-md px-2.5 py-2 text-left text-[13px] leading-5 transition-colors hover:bg-accent/60 focus-visible:ring-inset @min-[440px]/player:gap-3',
          selected && 'bg-accent text-accent-foreground',
          failed(item.status) && 'text-destructive',
        )}
      >
        <span className="text-center font-mono text-xs leading-5 text-muted-foreground">
          {String(item.seq).padStart(2, '0')}
        </span>
        <span className="mt-0.5">
          <StatusIcon status={item.status} />
          <span className="sr-only">{statusText(item.status)}</span>
        </span>
        <span className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {item.group && selected && <span className="mb-0.5 block text-xs text-muted-foreground">{item.group}</span>}
          <span className={cn(selected && 'font-medium')}>{item.title}</span>
          {(selected || failed(item.status)) && detail && (
            <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{detail}</span>
          )}
          {selected && (
            <span className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
              {showSource && <span className="@min-[450px]/player:hidden">{sourceLabel(item.source)}</span>}
              {item.at && item.at > 1e12 && (
                <time>{new Date(item.at).toLocaleTimeString('zh-CN', { hour12: false })}</time>
              )}
              {!!item.tokens && <span>{item.tokens.toLocaleString()} Token</span>}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-3 text-xs leading-5 text-muted-foreground tabular-nums">
          {showSource && <span className="hidden @min-[450px]/player:inline">{sourceLabel(item.source)}</span>}
          <span className="min-w-11 text-right">{duration(item.duration)}</span>
        </span>
      </Button>
    </li>
  );
}
