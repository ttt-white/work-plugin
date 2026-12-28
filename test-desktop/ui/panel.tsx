import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, ListChecks, RefreshCw, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { getPanelAPI, type PanelAPI } from '../src/sdk.ts';
import { desktopClient, isActive, message, type Client } from './client.ts';
import { Blank, DesktopIcon, elapsed, IconButton, Notice, RunProgress, Timeline, when } from './shared.tsx';
import { usePanelState, useRun } from './use-run.ts';
import './theme.css';

function Panel({ work, client }: { work: PanelAPI; client: Client }) {
  const { visible, generation } = usePanelState(work);
  const progress = useRun(work, client, visible, generation);
  const { run, error, stop, stopping, refresh } = progress;
  const [openError, setOpenError] = useState('');
  const enabled = client.has('testing.runs.get');
  const active = isActive(run);
  const canOpen = client.has('work.openPage');
  async function open() {
    setOpenError('');
    try {
      await work.host.call('work.openPage');
    } catch (e) {
      setOpenError(message(e));
    }
  }
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-4 p-4">
      <header className="flex items-center gap-2">
        <DesktopIcon compact />
        <h1 className="mr-auto text-sm font-semibold">{active ? '正在测试' : '本机应用测试'}</h1>
        {enabled && (
          <IconButton label="刷新进度" onClick={refresh}>
            <RefreshCw data-icon="inline-end" />
          </IconButton>
        )}
        {canOpen && (
          <IconButton label="打开测试整页" onClick={open}>
            <ArrowUpRight data-icon="inline-end" />
          </IconButton>
        )}
      </header>
      {(error || openError) && <Notice>{error || openError}</Notice>}
      {run && enabled ? (
        <>
          <section className="space-y-3 rounded-xl border p-3">
            <RunProgress run={run} />
            <div className="text-muted-foreground flex flex-wrap justify-between gap-1 text-xs">
              <span>{when(run.started)}</span>
              <span>{elapsed(run.duration)}</span>
            </div>
            {active && client.has('testing.runs.stop') && (
              <Button
                size="sm"
                className="w-full"
                variant="outline"
                disabled={stopping || run.status === 'stopping'}
                onClick={stop}
              >
                {stopping ? <Spinner data-icon="inline-start" /> : <Square data-icon="inline-start" />}停止运行
              </Button>
            )}
          </section>
          {active && <p className="text-muted-foreground text-xs">停止后，已经送达的操作不会撤销。</p>}
          <section>
            <h2 className="mb-1 text-xs font-medium">{active ? '本次进度' : '最近一次运行'}</h2>
            <Timeline run={run} compact />
          </section>
        </>
      ) : (
        <Blank
          icon={<ListChecks />}
          title={enabled ? '暂无运行中的测试' : '当前仅支持编排'}
          hint={enabled ? '从整页选择应用，确认步骤后在这里查看进度。' : '升级 Work 后即可查看本机测试进度。'}
        >
          {canOpen && (
            <Button size="sm" variant="outline" onClick={open}>
              打开编排页
              <ArrowUpRight data-icon="inline-end" />
            </Button>
          )}
        </Blank>
      )}
    </main>
  );
}
const root = createRoot(document.getElementById('root')!);
if ('work' in globalThis) {
  const work = getPanelAPI();
  root.render(<Panel work={work} client={desktopClient(work)} />);
} else root.render(<Blank icon={<DesktopIcon />} title="本机应用测试" hint="请在 Work 中打开侧栏查看测试进度。" />);
