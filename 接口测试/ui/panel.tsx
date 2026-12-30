import { PanelSurface, PanelToolbar, PanelHeading, PanelBody } from './panel-layout';
import { createRoot } from 'react-dom/client'
import { Activity, Expand, History, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { APIIcon, Blank, IconButton, Notice, Status } from './parts/common.tsx'
import { Progress, StopRun } from './parts/runs.tsx'
import { useBridge, useReports, useTask } from './session.tsx'
import { active, duration, when } from './domain/model.ts'
import './theme.css'

function Panel() {
  const bridge = useBridge(),
    { client } = bridge,
    task = useTask()
  const { data, loading, error, reload } = useReports(bridge, 0, 40, 0)
  const running = data?.items.filter((x) => active(x.status)) ?? [],
    recent = data?.items.filter((x) => !active(x.status)).slice(0, 5) ?? []
  const open = client.api?.host.has('work.openPage')
  function openPage() {
    void task.act(async () => {
      if (client.visible && client.api?.host.has('work.openPage')) await client.api.host.call('work.openPage')
    })
  }
  return (
    <PanelSurface>
      <PanelToolbar>
        <APIIcon />
        <PanelHeading>接口测试</PanelHeading>
        {client.has('reports.list') && <IconButton icon={RefreshCw} label="刷新批次" onClick={reload} disabled={loading} />}
        {open && <IconButton icon={Expand} label="打开接口测试整页" disabled={task.busy} onClick={openPage} />}
      </PanelToolbar>
      <PanelBody>
      <Notice error={error || task.error} retry={reload} />
      {!client.has('reports.list') ? (
        <Blank
          icon={Activity}
          title="尚未连接测试服务"
          action={
            open && (
              <Button onClick={openPage} size="sm" variant="outline">
                打开接口测试
              </Button>
            )
          }
        >
          {client.missing()}
        </Blank>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
              <Activity className="size-4" aria-hidden />
              活动批次<Badge variant="secondary">{running.length}</Badge>
              {data && (
                <span className="text-muted-foreground ml-auto text-xs font-normal tabular-nums">
                  共享并行 {data.used} / {data.limit}
                </span>
              )}
            </h2>
            {loading && !data ? (
              <Skeleton className="h-24 w-full" />
            ) : !running.length && !error ? (
              <p className="text-muted-foreground bg-muted/35 rounded-lg border border-dashed p-4 text-center text-xs">
                暂无排队或运行中的批次
              </p>
            ) : (
              running.map((r) => (
                <Card key={r.runId} size="sm" className="gap-3">
                  <CardHeader>
                    <CardTitle className="flex items-start justify-between gap-2">
                      <span className="min-w-0 wrap-anywhere">{r.name}</span>
                      <Status value={r.status} />
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Progress run={r} />
                  </CardContent>
                  <CardFooter className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-muted-foreground text-xs">{when(r.started)}</span>
                    <StopRun client={client} run={r} reload={reload} />
                  </CardFooter>
                </Card>
              ))
            )}
          </section>
          <section className="space-y-2">
            <h2 className="flex items-center gap-2 text-[13px] font-semibold">
              <History className="size-4" aria-hidden />
              最近完成
            </h2>
            {recent.length ? (
              <div className="divide-y">
                {recent.map((r) => (
                  <div key={r.runId} className="flex min-w-0 items-start gap-2 py-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-[13px] font-medium wrap-anywhere">{r.name}</p>
                      <p className="text-muted-foreground text-xs tabular-nums">
                        {when(r.started)} · {duration(r.duration)}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {r.total} 行 · 失败 {r.counts?.failed || 0} · 跳过 {r.counts?.skipped || 0}
                      </p>
                    </div>
                    <Status value={r.status} />
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground py-3 text-xs">正式运行后，结果将显示在这里。</p>
            )}
          </section>
          {open && (
            <Button size="sm" variant="outline" disabled={task.busy} onClick={openPage}>
              <Expand data-icon="inline-start" />
              打开接口测试
            </Button>
          )}
        </>
      )}
    </PanelBody>
    </PanelSurface>
  )
}
createRoot(document.getElementById('root')!).render(<Panel />)
