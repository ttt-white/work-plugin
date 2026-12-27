import { ArrowUpRight, Clock3, Layers3, ListChecks, MessagesSquare, Workflow } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { cn } from '@/lib/class-names';
import type { WorklogEntry } from '../src/sdk.ts';

const stateNames: Record<string, string> = {
  completed: '已完成',
  running: '进行中',
  active: '进行中',
  dispatching: '启动中',
  starting: '启动中',
  dispatched: '运行中',
  waiting: '等待中',
  queued: '排队中',
  pending: '等待中',
  paused: '暂停',
  failed: '失败',
  dispatch_failed: '失败',
  skipped_unavailable: '不可用',
  skipped_precheck: '检查未通过',
  skipped_needs_interactive_auth: '等待授权',
  cancelled: '已取消',
  unconfirmed: '待确认',
  continued: '跨日继续',
  blocked: '受阻',
  summarizing: '汇总中',
  skipped: '已跳过',
  skipped_missed: '已错过',
};
const labels = { workbench: '工作台', automation: '自动化', orchestration: '编排' };

const icons = { workbench: MessagesSquare, automation: Clock3, orchestration: Workflow };
export function Records({
  entries,
  disabled,
  open,
  compact = false,
}: {
  entries: WorklogEntry[];
  disabled: boolean;
  open: (id: string) => void;
  compact?: boolean;
}) {
  return (
    <section aria-labelledby="records-title" className="flex min-w-0 flex-col gap-3">
      <h2 id="records-title" className="flex items-center gap-2 font-medium">
        <ListChecks className="size-4" aria-hidden />
        工作记录
        {entries.length > 0 && (
          <Badge variant="secondary" id="total">
            {entries.length}
          </Badge>
        )}
      </h2>
      <div id="records" className="flex min-w-0 flex-col">
        {!entries.length && (
          <Empty className="bg-muted/30 rounded-xl px-3 py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Layers3 />
              </EmptyMedia>
              <EmptyTitle>当天暂无工作记录</EmptyTitle>
              <EmptyDescription>工作台、编排和自动化的任务会自动显示在这里。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {entries.map((entry) => {
          const body = entry.result || (entry.request !== entry.title ? entry.request : '');
          const time = new Date(entry.at);
          const failed = ['failed', 'dispatch_failed', 'blocked'].includes(entry.status);
          const Icon = icons[entry.kind];
          return (
            <Button
              key={entry.id}
              variant="ghost"
              className="source group h-auto w-full min-w-0 items-start justify-start gap-2.5 px-1.5 py-3 text-left whitespace-normal"
              aria-label={'回到' + labels[entry.kind] + ' · ' + entry.title}
              title={body || entry.title}
              data-kind={entry.kind}
              data-id={entry.id}
              data-state={entry.status}
              disabled={disabled}
              onClick={() => open(entry.id)}
            >
              <span className="bg-muted text-muted-foreground mt-0.5 grid size-7 shrink-0 place-content-center rounded-lg">
                <Icon data-icon="inline-start" aria-hidden />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex min-w-0 items-start justify-between gap-2">
                  <span className="line-clamp-2 min-w-0 leading-5 wrap-anywhere">{entry.title}</span>
                  <ArrowUpRight className="text-muted-foreground opacity-60 group-hover:opacity-100" data-icon="inline-end" />
                </span>
                <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-normal">
                  <time className="tabular-nums" dateTime={time.toISOString()}>
                    {time.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}
                  </time>
                  <span>{labels[entry.kind]}</span>
                  <span className="min-w-0 truncate" title={entry.project}>
                    {entry.project}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      aria-hidden
                      className={cn(
                        'size-1.5 rounded-full',
                        failed ? 'bg-destructive' : entry.status === 'completed' ? 'bg-status-success' : 'bg-status-warning',
                      )}
                    />
                    {stateNames[entry.status] ?? entry.status}
                  </span>
                </span>
                {body && !compact && (
                  <span className="text-muted-foreground line-clamp-3 text-[13px] leading-5 font-normal wrap-anywhere">
                    {body}
                  </span>
                )}
              </span>
            </Button>
          );
        })}
      </div>
    </section>
  );
}
