import { PanelSurface, PanelToolbar, PanelHeading, PanelBody } from './panel-layout';
import { Activity, Clock3, Expand, FileCode2, Globe2, ListChecks, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Messages, mount, Stop, timeLabel, TrialIcon, type ScreenProps } from './common.tsx';
import { plan } from './core/trial.ts';
import { StateBadge } from './shared/replay/player.tsx';
import { duration } from './shared/replay/timeline.ts';

function Panel(props: ScreenProps) {
  const { session, state } = props;
  const { draft, latest, ticket, lastAI } = state.project;
  const { input } = plan(draft.form);
  const { script } = draft;
  const canOpen = session.api.has('work.openPage');
  const current = latest?.rows?.[0];
  const mode = ticket?.mode ?? current?.mode;
  const scriptStatus = script.verifiedBy ? '复跑通过' : script.text || script.source ? '待复跑' : '未生成';
  return (
    <PanelSurface>
      <PanelToolbar>
        <TrialIcon compact />
        <PanelHeading>AI 测试助手</PanelHeading>
        <Button
          variant="ghost-muted"
          size="icon-toolbar"
          title="刷新状态"
          aria-label="刷新状态"
          disabled={!!state.busy}
          onClick={() => void session.refresh()}
        >
          <RefreshCw data-icon="inline-start" />
        </Button>
      </PanelToolbar>
      <PanelBody>
      <Messages {...props} />
      {!latest && !ticket && !input.steps && !input.url ? (
        <Empty className="min-h-44 flex-none gap-3 border bg-muted/35 px-3 py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon" className="text-muted-foreground">
              <Sparkles />
            </EmptyMedia>
            <EmptyTitle>还没有试跑任务</EmptyTitle>
            <EmptyDescription className="text-xs">在整页输入网址和操作描述，确认后可在这里查看进度。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-[13px] font-semibold">
              <Activity className="size-4" aria-hidden />
              当前试跑
            </h2>
            <Card size="sm">
              <CardHeader className="gap-2">
                <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  <Globe2 className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate" title={input.url}>
                    {input.url || '未填写网址'}
                  </span>
                </div>
                <CardTitle
                  title={input.steps}
                  className="line-clamp-5 leading-5 tracking-tight text-balance whitespace-pre-wrap wrap-anywhere group-data-[size=sm]/card:text-[13px]"
                >
                  {input.steps || '待补充操作'}
                </CardTitle>
              </CardHeader>
              {latest && (
                <CardContent className="space-y-1 text-xs leading-5 text-muted-foreground">
                  {!ticket && !script.source && latest.status === 'passed' && <p>任务已更改，下方为上次记录。</p>}
                  <p role="status" className="whitespace-pre-wrap wrap-anywhere">
                    {latest.last ||
                      latest.error ||
                      current?.category ||
                      (ticket ? '等待新步骤…' : '执行已结束，可在整页查看记录。')}
                  </p>
                </CardContent>
              )}
              {(latest || ticket) && (
                <CardFooter className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                    <Clock3 className="size-3.5" aria-hidden />
                    {latest ? timeLabel(latest.started) + ' · ' + duration(latest.duration) : '等待执行…'}
                  </span>
                  {ticket && <Stop {...props} />}
                </CardFooter>
              )}
            </Card>
          </section>
          <section className="space-y-3 text-[13px]">
            <h2 className="flex items-center gap-2 font-semibold">
              <ListChecks className="size-4" aria-hidden />
              执行状态
            </h2>
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-muted-foreground" aria-hidden />
              <span className="mr-auto">AI 试跑</span>
              {mode === 'ai' && ticket ? (
                <StateBadge status={latest?.status || 'starting'} />
              ) : lastAI ? (
                <StateBadge status={lastAI.status} />
              ) : (
                <Badge variant="secondary" className="rounded-md font-normal text-muted-foreground">
                  待试跑
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2">
              <FileCode2 className="size-4 text-muted-foreground" aria-hidden />
              <span className="mr-auto">脚本复跑{script.source ? ' V' + script.version : ''}</span>
              {mode === 'script' && (ticket || script.submitted) ? (
                <StateBadge status={latest?.status || 'starting'} />
              ) : (
                <Badge variant="secondary" className="rounded-md font-normal text-muted-foreground">
                  {scriptStatus}
                </Badge>
              )}
            </div>
          </section>
        </>
      )}
      {canOpen && (
        <Button
          size="sm"
          variant="outline"
          className="w-full"
          disabled={!!state.busy}
          onClick={() => void session.openPage()}
        >
          <Expand data-icon="inline-start" />
          打开整页
        </Button>
      )}
    </PanelBody>
    </PanelSurface>
  );
}
mount(Panel, 'panel');
