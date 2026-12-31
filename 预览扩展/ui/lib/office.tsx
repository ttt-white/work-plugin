import type { DocxScrollViewer } from '@silurus/ooxml/docx';
import type { PptxViewer } from '@silurus/ooxml/pptx';
import type { XlsxSheetViewer } from '@silurus/ooxml/xlsx';
import { useEffect, useRef, useState } from 'react';
import { parserURL } from 'virtual:office-wasm';
import { Button } from '@/components/ui/button';
import { mount, type PreviewProps } from './preview';
import { MiB, PreviewError } from './source';
import { Pager, Zoom } from './toolbar';

type Office = {
  viewer: DocxScrollViewer | PptxViewer | XlsxSheetViewer;
  open: (bytes: ArrayBuffer) => Promise<void>;
  jump: (index: number) => void | Promise<void>;
  initial: () => void;
  names?: () => string[];
};
type Change = (index: number, total: number, complete?: boolean) => void;
function settings(wasmUrl: string, onError: (err: unknown) => void, onScaleChange: (scale: number) => void, onPartFailure: () => void) {
  return {
    wasmUrl, mode: 'main' as const, enableHyperlinks: false, cjkFallback: 'sc' as const,
    zoomMin: 0.1, zoomMax: 4, workerTimeoutMs: 24000,
    imageResources: {decodedByteBudget: 96 * MiB, resolution: 'display' as const},
    resourceLimits: {maxArchiveEntries: 8000, maxArchiveEntryBytes: 96 * MiB, maxTotalInflatedBytes: 256 * MiB},
    onError, onScaleChange, onPartFailure,
  };
}

type Context = { surface: HTMLDivElement; canvas: HTMLCanvasElement | null; options: ReturnType<typeof settings>; change: Change; ext: string };
export function office(kind: 'word' | 'slides' | 'sheet', create: (context: Context) => Office) {
  mount(function OfficeView({file}: PreviewProps) {
    const surface = useRef<HTMLDivElement>(null);
    const canvas = useRef<HTMLCanvasElement>(null);
    const [session, setSession] = useState<Office>();
    const [{ index, total, complete }, setPosition] = useState({index: 0, total: 1, complete: true});
    const [scale, setScale] = useState(1);
    const [partial, setPartial] = useState(false);
    const followSize = useRef(true);
    const sheet = kind === 'sheet';
    const slides = kind === 'slides';
    const change: Change = (index, total, complete = true) => setPosition({ index, total, complete });
    function failure(e: unknown) {
      const code = (e as {code?: string})?.code ?? '';
      file.fail(e, /encrypt|password/.test(code) ? '文档已加密，请用 Office 打开' :
        /limit/.test(code) ? '文档内容过大，请使用本机 Office 打开' : '无法预览此文档，请检查格式或用 Office 另存为新版文件');
    }
    useEffect(() => {
      let current: Office | undefined;
      let observer: ResizeObserver | undefined;
      async function load() {
        const text = file.ext === 'csv' || file.ext === 'tsv';
        const [bytes, wasm] = await Promise.all([file.all(text ? 32 : 96), text ? '' : parserURL()]);
        file.signal.throwIfAborted();
        current = create({surface: surface.current!, canvas: canvas.current, change, ext: file.ext,
          options: settings(wasm, failure, setScale, () => setPartial(true))});
        await current.open(bytes);
        file.signal.throwIfAborted();
        const {viewer} = current;
        if (slides) await viewer.fitPage();
        if (kind === 'word') await viewer.fitWidth();
        current.initial();
        if (!sheet && 'pageCount' in viewer && !viewer.pageCount) throw new PreviewError('文档没有可预览的页面');
        setSession(current);
        setScale(viewer.getScale());
        if (slides || sheet) {
          observer = new ResizeObserver(() => {
            if ('sheetIndex' in viewer) void viewer.relayout().catch(failure);
            else if (followSize.current) void Promise.resolve(viewer.fitPage()).catch(failure);
          });
          observer.observe(surface.current!);
        }
      }
      void load().catch(failure);
      return () => { observer?.disconnect(); current?.viewer.destroy(); };
    }, [file]);
    // Work reveals the iframe only after ready(); hidden WebViews may suspend
    // animation frames. Signal from the React commit, not the next paint.
    useEffect(() => { if (session) file.ready(); }, [file, session]);
    const viewer = session?.viewer;
    function run(fn: () => Promise<void> | void, fit = false) {
      followSize.current = fit;
      void Promise.resolve().then(fn).then(() => setScale(viewer!.getScale())).catch(failure);
    }
    function jump(next: number) {
      if (session && next >= 0 && next < total) run(() => session.jump(next), followSize.current);
    }
    useEffect(() => {
      if (!session || sheet) return;
      function key(event: KeyboardEvent) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement) return;
        const delta = event.key === 'PageDown' || (slides && event.key === 'ArrowRight') ? 1 :
          event.key === 'PageUp' || (slides && event.key === 'ArrowLeft') ? -1 : 0;
        if (delta) { event.preventDefault(); jump(index + delta); }
      }
      window.addEventListener('keydown', key);
      return () => window.removeEventListener('keydown', key);
    });
    return <main className="preview-surface">
      <header className="preview-strip">
        {sheet ? <span className="text-muted-foreground px-1">{total} 张工作表</span> :
          <Pager page={index} count={total} jump={jump} pending={!complete} />}
        <div className="preview-spacer" />
        {partial && <span role="status" className="text-muted-foreground">部分内容未能显示</span>}
        {viewer && <Zoom scale={scale} zoom={dir => run(() => dir > 0 ? viewer.zoomIn() : dir < 0 ? viewer.zoomOut() : viewer.setScale(1))}
          fit={() => run(() => viewer.fitPage(), true)} width={() => run(() => viewer.fitWidth())} />}
      </header>
      <div ref={surface} className={'preview-paper relative min-h-0 min-w-0 flex-1 overflow-auto ' + (slides ? 'slide-board m-3 flex' : '')}>
        {kind !== 'word' && <canvas ref={canvas} aria-label={sheet ? '表格内容' : '幻灯片'} className={slides ? 'm-auto shrink-0 shadow-md' : 'block size-full'} />}
      </div>
      {sheet && <nav aria-label="工作表" className="preview-strip border-t border-b-0">
        {session?.names?.().map((name, i) => <Button key={i} size="toolbar" aria-pressed={i === index}
          variant={i === index ? 'secondary' : 'ghost-muted'} onClick={() => jump(i)}>{name}</Button>)}
      </nav>}
    </main>;
  });
}
