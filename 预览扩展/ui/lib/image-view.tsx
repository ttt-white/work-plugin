import { useEffect, useRef, useState } from 'react';
import { EyeOff, FlipHorizontal, Layers, RotateCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { mount, type PreviewProps } from './preview';
import { checkPixels, PreviewError } from './source';
import type { Result, Labels } from './decode';
import { Pager, Tool, Zoom } from './toolbar';

const mime: Record<string, string> = {jpg: 'jpeg', jfif: 'jpeg', apng: 'png', ico: 'x-icon'};
export function imageViewer(Engine?: new () => Worker, limit = 96) {
  mount(function ImageView({file}: PreviewProps) {
    const [zoom, setZoom] = useState<number | null>(null);
    const [angle, setAngle] = useState(0);
    const [flipped, setFlipped] = useState(false);
    const [index, setIndex] = useState(0);
    const [count, setCount] = useState(1);
    const [show, setShow] = useState(false);
    const [labels, setLabels] = useState<Labels>([]);
    const [busy, setBusy] = useState(true);
    const [notice, setNotice] = useState('');
    const [size, setSize] = useState({width: 1, height: 1});
    const [bounds, setBounds] = useState({width: 1, height: 1});
    const field = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const image = useRef<HTMLImageElement>(null);
    const worker = useRef<Worker | null>(null);
    const target = useRef(0);
    const locked = useRef(true);
    const rotated = angle % 180 !== 0;
    const w = rotated ? size.height : size.width;
    const h = rotated ? size.width : size.height;
    const fit = Math.max(0.001, Math.min((bounds.width - 24) / w, (bounds.height - 24) / h, 1));
    const scale = zoom ?? fit;
    function select(next: number) {
      if (locked.current || !worker.current || next === index || next < 0 || next >= Math.max(count, labels.length)) return;
      setNotice('');
      setBusy(true);
      locked.current = true;
      target.current = next;
      worker.current.postMessage({index: next});
    }
    useEffect(() => {
      const host = field.current!;
      const resize = new ResizeObserver(() => setBounds({width: host.clientWidth, height: host.clientHeight}));
      resize.observe(host);
      let url = '';
      let loaded = false;
      function display(width: number, height: number) {
        setSize({width, height});
        setIndex(target.current);
        setZoom(null);
        setBusy(false);
        locked.current = false;
        host.scrollTo(0, 0);
        if (!loaded) {
          loaded = true;
          file.ready();
        }
      }
      async function start() {
        const bytes = await file.all(limit);
        if (file.signal.aborted) return;
        if (!Engine) {
          const node = image.current!;
          url = URL.createObjectURL(new Blob([bytes], {type: 'image/' + (mime[file.ext] ?? file.ext)}));
          node.src = url;
          await node.decode();
          checkPixels(node.naturalWidth, node.naturalHeight);
          display(node.naturalWidth, node.naturalHeight);
          return;
        }
        const decoder = new Engine();
        worker.current = decoder;
        decoder.onerror = e => file.fail(e, '图片解码器启动失败，请更换预览器');
        decoder.onmessage = ({data}: MessageEvent<Result>) => {
          if ('error' in data) {
            if (!loaded) return file.fail(new PreviewError(data.error));
            setBusy(false);
            locked.current = false;
            setNotice(data.error);
            return;
          }
          const {picture, labels, count} = data;
          try {
            const node = canvas.current!;
            node.width = picture.width;
            node.height = picture.height;
            const ctx = node.getContext('2d');
            if (!ctx) throw new Error('Canvas');
            if (picture instanceof ImageData) ctx.putImageData(picture, 0, 0);
            else ctx.drawImage(picture, 0, 0);
            if (labels) setLabels(labels);
            if (count) setCount(count);
            display(node.width, node.height);
          } catch (cause) { file.fail(cause, '图片超出当前窗口的绘制能力，请缩小尺寸后重试'); }
          finally { if (!(picture instanceof ImageData)) picture.close(); }
        };
        decoder.postMessage({bytes, index: 0}, [bytes]);
      }
      void start().catch(e => file.fail(e, '无法显示图片，请检查文件是否完整'));
      return () => {
        resize.disconnect();
        worker.current?.terminate();
        if (url) URL.revokeObjectURL(url);
      };
    }, [file]);
    const style = {width: size.width * scale, height: size.height * scale,
      transform: 'translate(-50%, -50%) rotate(' + angle + 'deg) scaleX(' + (flipped ? -1 : 1) + ')'};
    return <main className="preview-surface">
      <header className="preview-strip">
        {count > 1 && <Pager page={index} count={count} jump={select} />}
        {labels.length > 1 && <Tool label="图层" icon={Layers} pressed={show} action={() => setShow(!show)} />}
        <span className="text-muted-foreground hidden px-1 tabular-nums min-[420px]:inline">{w} × {h}</span>
        {busy && <Spinner />}
        <div className="preview-spacer" />
        <Zoom scale={scale} zoom={dir => setZoom(dir === 0 ? 1 : Math.min(16, Math.max(0.001, scale * 1.25 ** dir)))} fit={() => setZoom(null)}>
          <Tool label="顺时针旋转" icon={RotateCw} action={() => setAngle((angle + 90) % 360)} />
          <Tool label="水平翻转" icon={FlipHorizontal} pressed={flipped} action={() => setFlipped(!flipped)} />
        </Zoom>
      </header>
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
      <section className="flex min-h-0 flex-1">
        <div ref={field} className="flex min-w-0 flex-1 overflow-auto">
          <div className="raster-grid relative m-auto shrink-0 shadow-sm" style={{width: w * scale, height: h * scale}}>
            {Engine ? <canvas className="absolute top-1/2 left-1/2" style={style} ref={canvas} aria-label={labels[index]?.title ?? '图片内容'} />
              : <img className="absolute top-1/2 left-1/2 max-w-none" style={style} ref={image} alt="预览图片" />}
          </div>
        </div>
        {show && <aside aria-label="图层列表" className="flex w-52 max-w-[46%] flex-col gap-1 overflow-auto border-l bg-card p-2">
          <div className="flex items-center justify-between pl-2 text-xs">图层 · {labels.length - 1}<Tool label="收起图层" icon={X} action={() => setShow(false)} /></div>
          {labels.map(({title, hidden, depth}, i) => <Button key={i} variant={i === index ? 'secondary' : 'ghost'} size="toolbar"
            className="justify-start" title={title} aria-pressed={i === index} disabled={busy} onClick={() => select(i)}>
            {hidden && <EyeOff aria-label="原图中已隐藏" />}<span className="truncate" style={{paddingLeft: Math.min(4, depth ?? 0) * 8}}>{title}</span>
          </Button>)}
        </aside>}
      </section>
    </main>;
  });
}
