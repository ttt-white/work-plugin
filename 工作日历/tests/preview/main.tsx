import { createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DownloadLink } from '@/components/ui/preview/download';
import { isDirty, message, type Journal } from '@/journal.ts';
import { mount } from '@/mount.tsx';
import type { WorklogEntry } from '../../src/sdk.ts';
import { createPreviewHost, type Surface } from './host.ts';
import { SourceDialog, Toolbar } from './toolbar.tsx';

const surface = new URLSearchParams(location.search).get('surface') === 'panel' ? 'panel' : 'page';
const tools = createRoot(document.getElementById('tools')!);
const link = createRef<HTMLAnchorElement>();
let journal: Journal | undefined;

async function navigate(mode: Surface) {
  if (journal?.snapshot().day && (!(await journal.save()) || isDirty(journal.snapshot())))
    throw new Error('草稿尚未保存，请先处理当前日志的提示。');
  location.assign(mode === 'panel' ? '/?surface=panel' : '/');
}
function download(filename: string, text: string) {
  if (!link.current) throw new Error('下载尚未就绪，请重试。');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  link.current.download = filename;
  link.current.href = url;
  link.current.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function boot() {
  if (!import.meta.env.DEV || 'work' in globalThis) throw new Error('请在独立的浏览器中打开预览地址。');
  const host = createPreviewHost(surface, { showSource: renderTools, openPage: () => navigate('page'), download });
  function renderTools(entry: WorklogEntry | null = null) {
    tools.render(
      <>
        <Toolbar host={host} navigate={navigate} />
        <SourceDialog entry={entry} close={() => renderTools()} />
        <DownloadLink ref={link} />
      </>,
    );
  }
  Object.defineProperty(globalThis, 'work', { value: host.panel });
  renderTools();
  const { default: View } = surface === 'panel' ? await import('../../ui/panel.tsx') : await import('../../ui/page.tsx');
  journal = mount(View, surface);
}

void boot().catch((error) => {
  tools.render(
    <Alert variant="destructive" className="mx-auto mt-8 max-w-lg">
      <AlertTitle>无法启动浏览器预览</AlertTitle>
      <AlertDescription>
        {message(error)}
        <Button size="sm" variant="outline" onClick={() => location.reload()}>
          重新加载
        </Button>
      </AlertDescription>
    </Alert>,
  );
});
