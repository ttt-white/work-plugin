import { useEffect, useRef, useState } from 'react';
import { Download, Maximize2, Minimize2, Pause, Play, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SelectField } from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/class-names';
import { message, type Client } from './core/client.ts';
import { DirectoryField } from './directory.tsx';
import type { Replay, RowRef } from './shared/contracts/replay.ts';

export type VideoRequest = RowRef & { seq: number; offsetMs: number };
const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + '.' + Math.floor(ms / 100) % 10;
};

// Work isolates the iframe from media URLs. Only keep the current batch and
// one prefetched batch of frames decoded from the saved WebM in memory.
export function Recording({ api, request, data, close, checkEnvironment }: {
  api: Client;
  request: VideoRequest;
  data?: Replay;
  close: () => void;
  checkEnvironment?: () => void;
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
  const root = useRef<HTMLElement>(null);
  const ended = !!total && position >= total;
  const playing = target.play && !ended && !error;
  const steps = data?.items.filter((f) => f.at && data.videoStarted) ?? [];
  const stepOffset = (at: number) => Math.max(0, at - (data?.videoStarted || 0));
  const current = steps.filter((f) => stepOffset(f.at!) <= position).at(-1);
  function jump(offset: number, play: boolean) {
    setError('');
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
          if (first) start = performance.now() - part.time;
          const delay = start + part.time - performance.now();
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
  }, [api, request, target]);
  async function save() {
    setSaving(true);
    try {
      const result = await api.videoExport(request, directory);
      setHint('已导出 ' + result.name);
      setExporting(false);
      setDirectory('');
    } catch (e) { setHint(message(e)); }
    finally { setSaving(false); }
  }
  const toggle = () => jump(ended ? 0 : position, !playing);
  const label = error ? '重试播放' : ended ? '重新播放' : playing ? '暂停录屏' : '继续播放';
  const zoom = expanded ? '退出全屏' : '全屏播放';
  const controls = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={cn('grid min-h-0 place-items-center overflow-hidden bg-muted/40', expanded ? 'flex-1 [container-type:size]' : 'aspect-video')}>
        {error ? (
          <div className="flex flex-col items-center gap-2 p-3 text-center">
            <p className="text-sm text-destructive" role="alert">{error}</p>
            {checkEnvironment && (
              <Button variant="outline" size="sm" onClick={() => { setExpanded(false); checkEnvironment(); }}>
                检查运行环境
              </Button>
            )}
          </div>
        )
          : image ? <img alt="连续录屏画面" src={image} className={cn('size-full object-contain', expanded && 'max-h-[100cqh]')} />
            : <Spinner aria-label="正在读取录屏" />}
      </div>
      <div className="flex shrink-0 flex-col gap-2.5 border-t p-3">
        <div className="flex items-center gap-3">
          <Button size="icon-toolbar" variant="ghost" title={label} aria-label={label} onClick={toggle}>
            {ended || error ? <RotateCcw data-icon="inline-start" /> : playing ? <Pause data-icon="inline-start" /> : <Play data-icon="inline-start" />}
          </Button>
          <Slider className="min-w-8 flex-1" value={[seek ?? position]} min={0} max={total || 1} step={1}
            disabled={!total} thumbLabels={['录屏进度']} thumbValueLabels={[clock(seek ?? position)]}
            onValueChange={([v]) => setSeek(v)} onValueCommit={([v]) => jump(v!, !!playing)} />
          <span className="text-xs text-muted-foreground tabular-nums">{clock(seek ?? position)} / {clock(total)}</span>
          <Button variant="ghost-muted" size="icon-toolbar" title={zoom} aria-label={zoom} onClick={() => setExpanded(!expanded)}>
            {expanded ? <Minimize2 data-icon="inline-start" /> : <Maximize2 data-icon="inline-start" />}
          </Button>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          {!!steps.length && <SelectField label="跳至录屏步骤" size="sm" className="mr-auto min-w-0 flex-1"
            placeholder="跳至步骤" value={String(current?.seq ?? '')}
            options={steps.map((f) => ({ value: String(f.seq), label: '第 ' + f.seq + ' 步 · ' + f.title }))}
            change={(id) => { const at = steps.find((f) => String(f.seq) === id)?.at; if (at) jump(stepOffset(at), true); }} />}
          {api.has('trial.video.export') && <Button size="sm" variant="outline" disabled={saving}
            onClick={() => { if (playing) jump(position, false); setExporting(!exporting); setDirectory(''); setHint(''); }}>
            <Download data-icon="inline-start" />{exporting ? '取消导出' : '导出视频'}
          </Button>}
        </div>
        {exporting && <div className="flex min-w-0 flex-wrap items-start justify-end gap-2 [&>div]:basis-60">
          <DirectoryField work={api.work} value={directory} change={setDirectory} />
          <Button size="sm" disabled={!directory || saving} onClick={() => void save()}>保存 WebM</Button>
        </div>}
        {hint && <p role="status" className="trial-help">{hint}</p>}
      </div>
    </div>
  );
  return (
    <section aria-label="连续录屏播放器" ref={root} className="flex min-w-0 flex-col overflow-hidden rounded-lg border">
      <header className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
        <h3 className="text-sm font-medium">连续录屏</h3>
        <Button size="icon-toolbar" variant="ghost-muted" aria-label="关闭录屏" onClick={close}><X data-icon="inline-start" /></Button>
      </header>
      {expanded ? (
        <Dialog open onOpenChange={setExpanded}>
          <DialogContent showClose={false} className="h-dvh max-h-none w-screen max-w-none gap-0 overflow-hidden rounded-none border-0 bg-background p-0 shadow-none">
            <DialogTitle className="sr-only">连续录屏</DialogTitle>
            <DialogDescription className="sr-only">拖动进度条或按步骤定位，按 Esc 退出全屏。</DialogDescription>
            {controls}
          </DialogContent>
        </Dialog>
      ) : controls}
    </section>
  );
}
