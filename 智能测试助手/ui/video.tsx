import { useEffect, useRef, useState } from 'react';
import { Download, Maximize2, Minimize2, Pause, Play, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Panel, PanelBody, PanelContent, PanelDescription, PanelFooter, PanelHeader, PanelTitle } from './panel-layout.tsx';
import { SelectField } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Spinner } from '@/components/ui/spinner';
import { message, type Client } from './core/client.ts';
import { DirectoryField } from './directory.tsx';
import type { Replay, ReplayClient, RowRef } from './shared/contracts/replay.ts';
import { ReplayPlayer } from './shared/replay/player.tsx';
import { frameAtOffset, frameOffset, replayClock } from './shared/replay/timeline.ts';

export type VideoRequest = RowRef & { seq: number; offsetMs: number };
export type RecordingAPI = Pick<Client, 'videoRead' | 'videoClose'> & Partial<Pick<Client, 'videoExport' | 'has' | 'work'>>;

// Work isolates the iframe from media URLs. Only keep the current batch and
// one prefetched batch of frames decoded from the saved WebM in memory.
export function Recording({ api, request, data, close, checkEnvironment, media, canExport }: {
  api: RecordingAPI;
  request: VideoRequest;
  data?: Replay;
  close: () => void;
  checkEnvironment?: () => void;
  media?: ReplayClient;
  canExport?: boolean;
}) {
  const [position, setPosition] = useState(request.offsetMs);
  const [seek, setSeek] = useState<number>();
  const [target, setTarget] = useState({ offset: request.offsetMs, play: true });
  const [total, setTotal] = useState(0);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [directory, setDirectory] = useState('');
  const [saving, setSaving] = useState(false);
  const [hint, setHint] = useState('');
  const [rate, setRate] = useState('1');
  const [picked, setPicked] = useState<number>();
  const root = useRef<HTMLElement>(null);
  const ended = !!total && position >= total;
  const playing = target.play && !ended && !error;
  const replay = data ?? { ...request, items: [] };
  const index = picked ?? frameAtOffset(replay, position);
  const exportAvailable = !!api.videoExport && !!api.work && (canExport ?? api.has?.('trial.video.export') ?? true);
  function jump(offset: number, play: boolean) {
    setError('');
    setPicked(undefined);
    setSeek(undefined);
    setPosition(offset);
    setTarget({ offset, play });
  }
  useEffect(() => {
    root.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  useEffect(() => {
    const control = new AbortController();
    const { signal } = control;
    let token: string | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let resume: (() => void) | undefined;
    const release = () => {
      if (token) void api.videoClose(token);
      token = undefined;
    };
    async function read() {
      const batch = await api.videoRead(request, target.offset, token, signal);
      token = batch.done ? undefined : batch.token;
      if (signal.aborted) release();
      signal.throwIfAborted();
      if (!batch.total || (!batch.parts.length && !batch.done)) throw Error('录屏数据不完整。');
      return batch;
    }
    async function load() {
      let batch = await read();
      setTotal(batch.total);
      let start = 0, first = true, partial = '';
      while (true) {
        signal.throwIfAborted();
        const next = !batch.done && target.play ? read() : undefined;
        // The next batch can fail before the current one has finished displaying.
        void next?.catch(() => {});
        for (const part of batch.parts) {
          partial += part.data;
          if (partial.length > 12 * 1024 * 1024) throw Error('录屏画面过大。');
          if (!part.complete) continue;
          if (first) start = part.time - performance.now() * Number(rate);
          const delay = (part.time - start) / Number(rate) - performance.now();
          if (delay > 1) await new Promise<void>((done) => { resume = done; timer = setTimeout(done, delay); });
          signal.throwIfAborted();
          setImage('data:image/png;base64,' + partial);
          setPosition(Math.min(part.time, batch.total - 1));
          first = false;
          partial = '';
          if (!target.play) return;
        }
        if (batch.done) {
          if (first || partial) throw Error('无法解码录屏，请重新准备 Chromium。');
          setPosition(batch.total);
          return;
        }
        batch = await (next ?? read());
      }
    }
    void load().catch((e) => { if (!signal.aborted) setError(message(e)); }).finally(release);
    return () => {
      control.abort();
      clearTimeout(timer);
      resume?.();
      release();
    };
  }, [api, request, target, rate]);
  async function save() {
    setSaving(true);
    try {
      const result = await api.videoExport!(request, directory);
      setHint('已导出 ' + result.name);
      setExporting(false);
      setDirectory('');
    } catch (e) { setHint(message(e)); }
    finally { setSaving(false); }
  }
  const toggle = () => jump(ended ? 0 : position, !playing);
  const label = error ? '重试播放' : ended ? '重新播放' : playing ? '暂停录屏' : '继续播放';
  const zoom = expanded ? '退出放大' : '放大录屏';
  const controls = <div className="flex flex-col gap-2">
    <div className="flex min-w-0 items-center gap-2" role="group" aria-label="录屏播放控制">
      <Button size="icon-toolbar" variant="ghost" title={label} aria-label={label} onClick={toggle}>
        {ended || error ? <RotateCcw data-icon="inline-start" /> : playing ? <Pause data-icon="inline-start" /> : <Play data-icon="inline-start" />}
      </Button>
      <Slider className="min-w-8 flex-1" value={[seek ?? position]} min={0} max={total || 1} step={1}
        disabled={!total} thumbLabels={['录屏进度']} thumbValueLabels={[replayClock(seek ?? position)]}
        onValueChange={([v]) => setSeek(v)} onValueCommit={([v]) => jump(v!, !!playing)} />
      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{replayClock(seek ?? position)} / {total ? replayClock(total) : '--:--'}</span>
      <SelectField label="录屏倍速" size="xs" density="compact" className="w-[58px] shrink-0 border-transparent px-1 shadow-none"
        value={rate} options={['0.5', '1', '1.5', '2', '4'].map((value) => ({ value, label: value + '×' }))}
        change={(value) => { setTarget({ offset: position, play: playing }); setRate(value); }} />
      <Button variant="ghost-muted" size="icon-toolbar" title={zoom} aria-label={zoom} onClick={() => setExpanded(!expanded)}>
        {expanded ? <Minimize2 data-icon="inline-start" /> : <Maximize2 data-icon="inline-start" />}
      </Button>
    </div>
  </div>;
  const picture = error ? <div className="flex flex-col items-center gap-2 p-3 text-center">
    <p className="text-sm text-destructive" role="alert">{error}</p>
    {checkEnvironment && <Button variant="outline" size="sm" onClick={() => { setExpanded(false); checkEnvironment(); }}>检查运行环境</Button>}
  </div> : image ? <img alt="连续录屏画面" src={image} className="size-full object-contain" /> : <Spinner aria-label="正在读取录屏" />;
  const player = <ReplayPlayer data={replay} client={media} selectedIndex={index} media={picture} mediaControls={controls} mediaTitle="连续录屏"
    onSelect={(next) => { const offset = frameOffset(replay, next); if (offset === undefined) setPicked(next); else jump(offset, !!playing); }} />;
  return (
    <section aria-label="连续录屏播放器" ref={root} className="flex min-h-0 min-w-0 flex-col gap-2">
      <header className="flex shrink-0 items-center justify-end gap-1">
        {exportAvailable && <Button size="toolbar" variant="outline" disabled={saving}
          onClick={() => { if (playing) jump(position, false); setExporting(!exporting); setDirectory(''); setHint(''); }}>
          <Download data-icon="inline-start" />{exporting ? '取消导出' : '导出视频'}
        </Button>}
        <Button size="icon-toolbar" variant="ghost-muted" aria-label="关闭录屏" onClick={close}><X data-icon="inline-start" /></Button>
      </header>
      {expanded ? <Panel open onOpenChange={setExpanded}><PanelContent wide showClose={false}>
        <PanelHeader><PanelTitle>连续录屏</PanelTitle><PanelDescription>选择步骤或拖动进度条定位画面，按 Esc 返回。</PanelDescription></PanelHeader>
        <PanelBody className="[&>.replay-player]:shrink [&>.replay-player]:flex-1">{player}</PanelBody>
        <PanelFooter><Button size="toolbar" variant="outline" onClick={() => setExpanded(false)}>返回回放</Button></PanelFooter>
      </PanelContent></Panel> : player}
      {exporting && api.work && <div className="flex min-w-0 flex-wrap items-start justify-end gap-2 [&>div]:basis-60">
        <DirectoryField work={api.work} value={directory} change={setDirectory} />
        <Button size="sm" disabled={!directory || saving} onClick={() => void save()}>保存 WebM</Button>
      </div>}
      {hint && <p role="status" className="trial-help">{hint}</p>}
    </section>
  );
}
