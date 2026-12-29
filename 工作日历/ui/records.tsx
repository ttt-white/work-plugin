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

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

function EntryContent({ entry, compact, body }: { entry: WorklogEntry; compact: boolean; body?: string }) {
  const date = new Date(entry.at);
  const time = (
    <time className="tabular-nums" dateTime={date.toISOString()}>
      {clock.format(date)}
    </time>
  );
  const Icon = icons[entry.kind];
  const failed = ['failed', 'dispatch_failed', 'blocked'].includes(entry.status);
  const completed = entry.status === 'completed';
  const status = (
    <>
      <span
        aria-hidden
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          failed ? 'bg-destructive' : completed ? 'bg-status-success' : 'bg-status-warning',
        )}
      />
      <span className="truncate">{stateNames[entry.status] ?? entry.status}</span>
    </>
  );
  if (compact)
    return (
      <>
        <span className="bg-muted text-muted-foreground mt-0.5 grid size-7 shrink-0 place-content-center rounded-lg">
          <Icon data-icon="inline-start" aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-start justify-between gap-2">
            <span className="line-clamp-2 min-w-0 leading-5 wrap-anywhere">{entry.title}</span>
            <ArrowUpRight className="text-muted-foreground opacity-60 group-hover:opacity-100" data-icon="inline-end" />
          </span>
          <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs font-normal">
            {time}
            <span>{labels[entry.kind]}</span>
            <span className="min-w-0 truncate" title={entry.project}>
              {entry.project}
            </span>
            <span className="inline-flex items-center gap-1">{status}</span>
          </span>
        </span>
      </>
    );
  return (
    <>
      <span className="text-muted-foreground hidden w-10 shrink-0 pt-1.5 text-[13px] font-normal @min-[34rem]/journal:block">
        {time}
      </span>
      <span className="after:bg-border relative shrink-0 self-stretch after:absolute after:top-9 after:-bottom-7 after:left-1/2 after:w-px group-last:after:hidden">
        <span className="bg-card text-foreground/75 ring-border grid size-8 place-content-center rounded-full shadow-xs ring-1">
          <Icon data-icon="inline-start" aria-hidden />
        </span>
      </span>
      <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1.5 pt-1 @min-[34rem]/journal:grid-cols-[minmax(0,1fr)_minmax(0,25%)_auto] @min-[34rem]/journal:gap-x-4">
        <span className="flex min-w-0 items-start gap-2.5">
          <span className="line-clamp-2 min-w-0 leading-5.5 wrap-anywhere">{entry.title}</span>
          <Badge
            variant="secondary"
            title={stateNames[entry.status] ?? entry.status}
            className={cn(
              'text-foreground/75 max-w-[45%] gap-1.5 rounded-md px-1.5 font-normal',
              failed ? 'bg-destructive/10' : completed ? 'bg-status-success/10' : 'bg-status-warning/10',
            )}
          >
            {status}
          </Badge>
        </span>
        <span className="text-muted-foreground col-span-full row-start-2 flex min-w-0 items-center gap-2 text-xs leading-5 font-normal @min-[34rem]/journal:col-span-1 @min-[34rem]/journal:col-start-2 @min-[34rem]/journal:row-start-1 @min-[34rem]/journal:justify-end">
          <span className="shrink-0 @min-[34rem]/journal:hidden">{time}</span>
          {entry.project && (
            <>
              <span className="truncate" title={entry.project}>
                {entry.project}
              </span>
              <span aria-hidden>·</span>
            </>
          )}
          <span className="shrink-0">{labels[entry.kind]}</span>
        </span>
        <ArrowUpRight
          className="text-muted-foreground col-start-[-2] row-start-1 mt-0.5 opacity-60 group-hover:opacity-100"
          data-icon="inline-end"
        />
        {body && (
          <span className="text-muted-foreground col-span-full line-clamp-3 text-[13px] leading-5 font-normal wrap-anywhere">
            {body}
          </span>
        )}
      </span>
    </>
  );
}

export function Records({
  entries,
  disabled,
  open,
  description,
  compact = false,
}: {
  entries: WorklogEntry[];
  disabled: boolean;
  open: (id: string) => void;
  description?: string;
  compact?: boolean;
}) {
  return (
    <section aria-labelledby="records-title" className="flex min-w-0 flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-x-4 pointer-fine:gap-x-3 gap-y-1.5">
        <h2 id="records-title" className={cn('flex items-center gap-2 font-medium', !compact && 'text-base font-semibold')}>
          <ListChecks className="size-4" aria-hidden />
          工作记录
          {entries.length > 0 && (
            <Badge variant="secondary" id="total">
              {entries.length}
            </Badge>
          )}
        </h2>
        {description && <p className="text-muted-foreground text-xs leading-5">{description}</p>}
      </header>
      <div id="records" className={cn('flex min-w-0 flex-col', !compact && entries.length > 0 && '-mx-2')}>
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
          return (
            <Button
              key={entry.id}
              variant="ghost"
              className={cn(
                'source group h-auto w-full min-w-0 items-start justify-start text-left whitespace-normal',
                compact ? 'gap-2.5 px-1.5 py-3' : 'gap-3 rounded-lg px-2 py-4 @min-[34rem]/journal:gap-4',
              )}
              aria-label={'回到' + labels[entry.kind] + ' · ' + entry.title}
              title={body && !compact ? entry.title + '\n' + body : body || entry.title}
              data-kind={entry.kind}
              data-id={entry.id}
              data-state={entry.status}
              disabled={disabled}
              onClick={() => open(entry.id)}
            >
              <EntryContent entry={entry} compact={compact} body={body} />
            </Button>
          );
        })}
      </div>
    </section>
  );
}
