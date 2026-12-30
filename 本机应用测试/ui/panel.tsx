import { PanelSurface, PanelToolbar, PanelHeading, PanelBody } from './panel-layout';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, Expand, History, ListChecks, RefreshCw, Square } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { getPanelAPI, type PanelAPI } from '../src/sdk.ts';
import { desktopClient, isActive, message, type Client } from './client.ts';
import { Blank, DesktopIcon, elapsed, IconButton, Notice, RunProgress, Status, Timeline, when } from './shared.tsx';
import { usePanelState, useRun } from './use-run.ts';
import './theme.css';

function Panel({ work, client }: { work: PanelAPI; client: Client }) {
  const { visible, generation } = usePanelState(work);
  const { run, error, stop, stopping, refresh } = useRun(work, client, visible, generation);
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
    <PanelSurface>
      <PanelToolbar>
        <DesktopIcon compact />
        <PanelHeading>本机应用测试</PanelHeading>
        {enabled && (
          <IconButton label="刷新进度" onClick={refresh}>
            <RefreshCw data-icon="inline-end" />
          </IconButton>
        )}
        {canOpen && (
          <IconButton label="打开测试整页" onClick={open}>
            <Expand data-icon="inline-end" />
          </IconButton>
        )}
      </PanelToolbar>
      <PanelBody className="[&>[data-panel-timeline]]:shrink">
      {(error || openError) && <Notice>{error || openError}</Notice>}
      {run && enabled ? (
        <>
          <section className="shrink-0 space-y-2.5">
            <h2 className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
              {active ? <Activity className="size-4" aria-hidden /> : <History className="size-4" aria-hidden />}
              {active ? '正在测试' : '最近一次运行'}
              <span className="text-muted-foreground ml-auto text-xs font-normal tabular-nums">
                耗时 {elapsed(run.duration)}
              </span>
            </h2>
            <Card size="sm">
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {run.revision ? '方案 v' + run.revision : '本次草稿'}
                    {run.modified && ' · 含未保存修改'}
                  </span>
                  <Status status={run.status} />
                </CardTitle>
              </CardHeader>
              <CardContent>
                <RunProgress run={run} />
              </CardContent>
              <CardFooter className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted-foreground text-xs tabular-nums">{when(run.started)}</span>
                {active && client.has('testing.runs.stop') && (
                  <Button size="toolbar" variant="outline" disabled={stopping || run.status === 'stopping'} onClick={stop}>
                    {stopping ? <Spinner data-icon="inline-start" /> : <Square data-icon="inline-start" />}停止运行
                  </Button>
                )}
              </CardFooter>
            </Card>
            {active && <p className="text-muted-foreground text-xs leading-5">停止后，已经送达的操作不会撤销。</p>}
          </section>
          <section data-panel-timeline className="flex min-h-28 flex-1 flex-col gap-2">
            <h2 className="flex shrink-0 items-center gap-2 text-[13px] font-semibold">
              <ListChecks className="size-4" aria-hidden />
              {active ? '本次进度' : '步骤时间轴'} <Badge variant="secondary">{run.total}</Badge>
            </h2>
            <Timeline run={run} compact />
          </section>
        </>
      ) : (
        !error && (
          <Blank
            icon={<ListChecks />}
            title={enabled ? '暂无运行中的测试' : '当前仅支持编排'}
            hint={enabled ? '从整页选择应用，确认步骤后在这里查看进度。' : '升级 Work 后即可查看本机测试进度。'}
          />
        )
      )}
      {canOpen && (
        <Button size="sm" variant="outline" onClick={open}>
          <Expand data-icon="inline-start" />
          打开编排页
        </Button>
      )}
    </PanelBody>
    </PanelSurface>
  );
}
const root = createRoot(document.getElementById('root')!);
if ('work' in globalThis) {
  const work = getPanelAPI();
  root.render(<Panel work={work} client={desktopClient(work)} />);
} else root.render(<Blank icon={<DesktopIcon />} title="本机应用测试" hint="请在 Work 中打开侧栏查看测试进度。" />);
