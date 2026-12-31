import { useEffect, useRef, useState } from 'react';
import { AudioLines, Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX } from 'lucide-react';
import { Slider } from '@/components/ui/slider';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { mount } from './lib/preview';
import { Tool } from './lib/toolbar';
import { isVideo, playFile } from './lib/playback';

const speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
function clock(value: number) {
  const seconds = Math.floor(value);
  const digits = (n: number) => String(n).padStart(2, '0');
  return (seconds >= 3600 ? Math.floor(seconds/3600) + ':' : '') + digits(Math.floor(seconds / 60) % 60) + ':' + digits(seconds % 60);
}
mount(function Player({file}) {
  const node = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [drag, setDrag] = useState<number>();
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [detail, setDetail] = useState('');
  const [video, setVideo] = useState(isVideo(file.ext));
  const [size, setSize] = useState('');
  useEffect(() => playFile(node.current!, file, setDetail), [file]);
  function toggle() {
    const media = node.current!;
    if (media.paused) void media.play().catch(e => { if (e.name !== 'AbortError') file.fail(e, '无法播放，请检查系统是否支持此编码'); });
    else media.pause();
  }
  function seek(position: number) {
    const value = Math.min(duration, Math.max(0, position));
    node.current!.currentTime = value;
    setTime(value);
    setDrag(undefined);
  }
  function updateDuration() {
    const value = node.current!.duration;
    if (Number.isFinite(value)) setDuration(value);
  }
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey || event.target instanceof HTMLElement && event.target.closest('[role=slider],button')) return;
      if (event.key === ' ') toggle();
      else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') seek(node.current!.currentTime + (event.key === 'ArrowRight' ? 10 : -10));
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  return <main className="preview-surface">
    <div className="relative flex min-h-0 flex-1 items-center justify-center">
      <video ref={node} className={video ? 'size-full object-contain' : 'absolute size-px opacity-0'}
        playsInline preload="auto" aria-label={video ? '视频内容' : '音频内容'}
        onLoadedData={() => {
          const media = node.current!;
          setVideo(media.videoWidth > 0);
          if (media.videoWidth) setSize(media.videoWidth + ' × ' + media.videoHeight);
          updateDuration(); setWaiting(false); file.ready();
        }} onDurationChange={updateDuration} onWaiting={() => setWaiting(true)} onSeeked={() => setWaiting(false)}
        onPlaying={() => {setPlaying(true); setWaiting(false);}} onPause={() => {setPlaying(false); setWaiting(false);}}
        onTimeUpdate={e => setTime(e.currentTarget.currentTime)} />
      {!video && <div className="flex flex-col items-center gap-3">
        <AudioLines aria-hidden className="size-14 stroke-1" />
        <span className="text-muted-foreground text-xs tabular-nums">{file.ext.toUpperCase()} · {clock(duration)}</span>
      </div>}
      {waiting && <div className="bg-background/85 absolute rounded-full p-2"><Spinner /></div>}
    </div>
    <footer className="flex shrink-0 flex-col gap-1 border-t bg-background px-3 py-2">
      <div className="text-muted-foreground flex items-center gap-3 text-xs tabular-nums">
        <span>{clock(drag ?? time)}</span>
        <Slider thumbLabels={['播放位置']} thumbValueLabels={[clock(drag ?? time)]} value={[drag ?? time]} min={0} max={duration || 1}
          disabled={!duration} step={0.1} onValueChange={([v]) => setDrag(v)} onValueCommit={([v]) => seek(v!)} />
        <span>{clock(duration)}</span>
      </div>
      <div className="flex items-center gap-1">
        <Tool icon={RotateCcw} label="后退 10 秒" action={() => seek(time - 10)} />
        <Button size="icon-sm" aria-label={playing ? '暂停' : '播放'} className="rounded-full" onClick={toggle}>{playing ? <Pause /> : <Play />}</Button>
        <Tool icon={RotateCw} label="前进 10 秒" action={() => seek(time + 10)} />
        <span className="text-muted-foreground hidden truncate px-2 text-xs min-[540px]:block">{[size,detail].filter(Boolean).join(' · ')}</span>
        <div className="preview-spacer" />
        <Button variant="ghost" size="toolbar" aria-label="切换播放速度" title="切换播放速度" onClick={() => {
          const rate = speeds[(speeds.indexOf(speed) + 1) % speeds.length]!;
          node.current!.playbackRate = rate;
          setSpeed(rate);
        }}>{speed}×</Button>
        <Tool icon={muted || !volume ? VolumeX : Volume2} label={muted ? '取消静音' : '静音'}
          action={() => { node.current!.muted = !muted; setMuted(!muted); }} />
        <Slider thumbLabels={['音量']} className="hidden w-20 min-[360px]:flex" max={1} min={0} step={0.01}
          value={[muted ? 0 : volume]} onValueChange={([v]) => {
            node.current!.volume = v!; node.current!.muted = false; setMuted(false); setVolume(v!);
          }} />
      </div>
    </footer>
  </main>;
});
