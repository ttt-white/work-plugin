import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCheck,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CirclePause,
  CircleX,
  Clock3,
  MousePointerClick,
  SkipForward,
  TextCursorInput,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogHeader } from '@/components/ui/dialog';
import { cn } from '@/lib/class-names';
import desktopIcon from '../src/test-desktop.svg?inline';
import { isActive, reasons, states, type Run, type State } from './client.ts';
import { verbs, type Step } from './plan.ts';

export function DesktopIcon({ compact = false }: { compact?: boolean }) {
  return <img alt="" aria-hidden src={desktopIcon} className={cn('shrink-0', compact ? 'size-4' : 'size-5')} />;
}

export const actionIcons = {
  press: MousePointerClick,
  fill: TextCursorInput,
  check: CheckCheck,
  up: ArrowUp,
  down: ArrowDown,
  left: ArrowLeft,
  right: ArrowRight,
};
const stateIcons = {
  passed: CircleCheck,
  unknown: CircleHelp,
  failed: CircleX,
  stopped: CirclePause,
  queued: Clock3,
  pending: CircleDashed,
  running: Spinner,
  stopping: Spinner,
  skipped: SkipForward,
};
export function IconButton({ label, children, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button type="button" aria-label={label} title={label} size="icon-toolbar" variant="ghost-muted" {...props}>
      {children}
    </Button>
  );
}
export function Notice({ children, close, error = true }: { children: ReactNode; close?: () => void; error?: boolean }) {
  return (
    <Alert
      className="min-w-0 grid-cols-[auto_1fr_auto] items-center"
      variant={error ? 'destructive' : 'default'}
      role={error ? 'alert' : 'status'}
    >
      {error ? <AlertCircle aria-hidden /> : <CircleCheck aria-hidden className="text-status-success" />}
      <AlertDescription className="min-w-0 text-xs leading-5 wrap-anywhere">{children}</AlertDescription>
      {close && (
        <IconButton label="关闭提示" size="icon-xs" onClick={close}>
          <X data-icon="inline-start" />
        </IconButton>
      )}
    </Alert>
  );
}
export function Blank({ icon, title, hint, children }: { icon: ReactNode; title: string; hint: string; children?: ReactNode }) {
  return (
    <Empty className="gap-3 px-2 py-10">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="text-muted-foreground mb-1 size-10 rounded-xl">
          {icon}
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription className="max-w-xs text-xs">{hint}</EmptyDescription>
      </EmptyHeader>
      {children}
    </Empty>
  );
}
export function Modal({
  title,
  hint,
  close,
  children,
  locked = false,
}: {
  title: string;
  hint: string;
  close: () => void;
  children: ReactNode;
  locked?: boolean;
}) {
  const opener = useRef(document.activeElement);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !locked) close();
      }}
    >
      <DialogContent
        className="gap-4 p-4 sm:p-5"
        showClose={!locked}
        onCloseAutoFocus={(event) => {
          // Radix restores focus asynchronously. Importing a draft or inserting
          // an example may already have moved the caret into the editor.
          const active = document.activeElement;
          if (active && active !== document.body && active !== document.documentElement) {
            event.preventDefault();
            return;
          }
          const el = opener.current;
          if (el instanceof HTMLElement && el.isConnected) {
            event.preventDefault();
            el.focus();
          }
        }}
      >
        <DialogHeader className="pr-5">
          <DialogTitle className="font-semibold">{title}</DialogTitle>
          <DialogDescription className="text-muted-foreground text-xs leading-5 wrap-anywhere">{hint}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function Status({ status }: { status: State }) {
  const Icon = stateIcons[status];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-xs font-medium whitespace-nowrap',
        status === 'failed'
          ? 'text-destructive'
          : status === 'passed'
            ? 'text-status-success'
            : status === 'unknown'
              ? 'text-status-warning-text'
              : 'text-muted-foreground',
      )}
    >
      <Icon aria-hidden className="size-3.5" />
      {states[status]}
    </span>
  );
}
export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="scrollbar-sleek max-h-[42dvh] min-h-20 divide-y overflow-y-auto rounded-lg border text-[13px]">
      {steps.map((step, i) => {
        const Icon = actionIcons[step.action];
        return (
          <li key={step.line} className="flex items-start gap-2 px-3 py-2.5">
            <span className="text-muted-foreground w-4 shrink-0 tabular-nums">{i + 1}</span>
            <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {verbs[step.action]}
              {step.name && '「' + step.name + '」'}
            </span>
            {step.action === 'fill' && (
              <Badge variant="secondary">{step.value ? Array.from(step.value).length + ' 字' : '待填写'}</Badge>
            )}
          </li>
        );
      })}
    </ol>
  );
}
export const when = (time: number) =>
  new Date(time).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
export const elapsed = (n: number) => (n < 1000 ? n + ' ms' : (n / 1000).toFixed(1) + ' 秒');
export function RunProgress({ run }: { run: Run }) {
  const done = run.rows.filter((row) => row.status === 'passed').length;
  return (
    <div className="space-y-2" role="status">
      <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
        <Status status={run.status} />
        <span className="text-muted-foreground tabular-nums">
          {isActive(run) && run.current ? '第 ' + run.current + ' / ' + run.total + ' 步' : done + ' / ' + run.total + ' 通过'}
        </span>
      </div>
      <div className="flex gap-1" aria-hidden>
        {Array.from({ length: run.total }, (_, i) => {
          const state = run.rows[i]?.status;
          return (
            <span
              key={i}
              className={cn(
                'h-1 flex-1 rounded-full',
                state === 'passed'
                  ? 'bg-status-success'
                  : state === 'failed'
                    ? 'bg-destructive'
                    : state === 'running'
                      ? 'bg-primary'
                      : state === 'unknown'
                        ? 'bg-status-warning'
                        : 'bg-muted',
              )}
            />
          );
        })}
      </div>
    </div>
  );
}
export function Timeline({ run, compact, locate }: { run: Run; compact?: boolean; locate?: (line: number) => void }) {
  const active = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (run.status === 'running') active.current?.scrollIntoView({ block: 'nearest' });
  }, [run.current, run.status]);
  return (
    <ol aria-label="步骤时间轴" className="min-w-0 text-[13px]">
      {run.rows.map((row) => {
        const Icon = actionIcons[row.action];
        return (
          <li key={row.rowId} ref={row.status === 'running' ? active : undefined} className="group flex min-w-0 gap-2.5">
            <div className="flex w-6 shrink-0 flex-col items-center">
              <span className="bg-muted mt-2 grid size-6 place-items-center rounded-full text-xs tabular-nums">{row.seq}</span>
              <span className="bg-border mt-1 w-px flex-1 group-last:hidden" />
            </div>
            <div className="min-w-0 flex-1 space-y-1 py-2.5">
              <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1">
                <Icon className="text-muted-foreground size-3.5" aria-hidden />
                <span className="mr-auto font-medium">{verbs[row.action]}</span>
                <Status status={row.status} />
                {!compact && (
                  <span className="text-muted-foreground w-16 text-right text-xs tabular-nums">
                    {row.duration ? elapsed(row.duration) : '—'}
                  </span>
                )}
              </div>
              {!compact && (row.category || (row.action === 'fill' && row.status === 'passed') || row.status === 'failed') && (
                <div className="text-muted-foreground flex flex-wrap items-center gap-1 text-xs leading-5">
                  <span>
                    {reasons[row.category] ??
                      (row.action === 'fill' && row.status === 'passed' ? '填写已送达，结果以独立检查为准' : '请核对当前窗口')}
                  </span>
                  {locate && (row.status === 'failed' || row.status === 'unknown') && (
                    <Button size="xs" variant="link" onClick={() => locate(row.line)}>
                      定位第 {row.line} 行
                    </Button>
                  )}
                </div>
              )}
            </div>
          </li>
        );
      })}
      {!run.rows.length && <li className="text-muted-foreground py-3 text-xs">暂无步骤记录</li>}
    </ol>
  );
}
export function useFilter<T>(items: T[], searchable: (item: T) => string) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  return { query, setQuery, filtered: q ? items.filter((item) => searchable(item).toLowerCase().includes(q)) : items };
}
