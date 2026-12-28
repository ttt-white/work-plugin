import { ArrowUpRight, Clock3, FileCode2, Globe2, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Separator } from '@/components/ui/separator';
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
    <main className="trial-pane flex h-dvh flex-col gap-4 p-4">
      <header className="flex items-center gap-2">
        <TrialIcon compact />
        <h1 className="mr-auto text-sm font-semibold">当前试跑</h1>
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
      </header>
      <Messages {...props} />
      {!latest && !ticket && !input.steps && !input.url ? (
        <Empty className="min-h-44 flex-none border px-3 py-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Sparkles />
            </EmptyMedia>
            <EmptyTitle>还没有试跑任务</EmptyTitle>
            <EmptyDescription className="text-xs">在整页输入网址和操作描述，确认后可在这里查看进度。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          <div className="flex flex-col gap-2 text-[13px]">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Globe2 className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">{input.url || '未填写网址'}</span>
            </div>
            <p className="line-clamp-5 leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {input.steps || '待补充操作'}
            </p>
            {!ticket && latest && !script.source && latest.status === 'passed' && (
              <p className="trial-help">任务已更改，下方为上次记录。</p>
            )}
          </div>
          <Separator />
          <div className="flex flex-col gap-3 text-[13px]">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-muted-foreground" aria-hidden />
              <span className="mr-auto">AI 试跑</span>
              {mode === 'ai' && ticket ? (
                <StateBadge status={latest?.status || 'starting'} />
              ) : lastAI ? (
                <StateBadge status={lastAI.status} />
              ) : (
                <Badge variant="secondary">待试跑</Badge>
              )}
            </div>
            <div className="flex items-center gap-2">
              <FileCode2 className="size-4 text-muted-foreground" aria-hidden />
              <span className="mr-auto">脚本复跑{script.source ? ' V' + script.version : ''}</span>
              {mode === 'script' && (ticket || script.submitted) ? (
                <StateBadge status={latest?.status || 'starting'} />
              ) : (
                <Badge variant="secondary">{scriptStatus}</Badge>
              )}
            </div>
          </div>
          {latest && (
            <>
              <Separator />
              <div className="flex flex-col gap-2 text-[13px]">
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock3 className="size-3.5" />
                  {timeLabel(latest.started)} · {duration(latest.duration)}
                </div>
                <p role="status" className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {latest.last ||
                    latest.error ||
                    current?.category ||
                    (ticket ? '等待新步骤…' : '执行已结束，可在整页查看记录。')}
                </p>
              </div>
            </>
          )}
          {!!ticket && <Stop {...props} />}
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
          打开整页
          <ArrowUpRight data-icon="inline-end" />
        </Button>
      )}
    </main>
  );
}
mount(Panel, 'panel');
