import { ActionPopover } from '@/components/ui/action-popover';
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCheck,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CirclePause,
  Clock3,
  MousePointerClick,
  Search,
  SkipForward,
  TextCursorInput,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Panel, PanelContent, PanelHeader, PanelTitle, PanelDescription, PanelBody, PanelFooter } from './panel-layout';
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
  passed: Check,
  unknown: CircleHelp,
  failed: X,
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
    <Alert className="min-w-0 rounded-lg" variant={error ? 'destructive' : 'default'} role={error ? 'alert' : 'status'}>
      {error ? <AlertCircle aria-hidden /> : <CircleCheck aria-hidden className="text-status-success" />}
      <AlertDescription className="flex min-w-0 items-center gap-2 text-xs leading-5">
        <div className="min-w-0 flex-1 wrap-anywhere">{children}</div>
        {close && (
          <IconButton label="关闭提示" size="icon-xs" onClick={close}>
            <X data-icon="inline-start" />
          </IconButton>
        )}
      </AlertDescription>
    </Alert>
  );
}
export function Blank({
  icon,
  title,
  hint,
  children,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  children?: ReactNode;
}) {
  return (
    <Empty className="flex-none gap-3 px-2 py-8">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="text-muted-foreground">
          {icon}
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription className="max-w-xs text-xs leading-5">{hint}</EmptyDescription>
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
  footer,
  locked = false,
  lightweight = false,
}: {
  title: string;
  hint: string;
  close: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  lightweight?: boolean;
  locked?: boolean;
}) {
  const opener = useRef(document.activeElement);
  if (lightweight) return <ActionPopover title={title} description={hint} close={close} locked={locked}>
    {children}
    {footer && <div className="flex flex-wrap justify-end gap-2 border-t pt-3">{footer}</div>}
  </ActionPopover>;
  return (
    <Panel
      open
      onOpenChange={(open) => {
        if (!open && !locked) close();
      }}
    >
      <PanelContent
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
        <PanelHeader>
          <PanelTitle>{title}</PanelTitle>
          <PanelDescription>{hint}</PanelDescription>
        </PanelHeader>
        <PanelBody>{children}</PanelBody>
        {footer && <PanelFooter>{footer}</PanelFooter>}
      </PanelContent>
    </Panel>
  );
}
export function Status({ status }: { status: State }) {
  const Icon = stateIcons[status];
  return (
    <Badge
      variant={status === 'failed' ? 'destructive' : 'secondary'}
      className={cn(
        'gap-1 rounded-md px-1.5',
        status === 'passed' && 'bg-status-success/10 text-status-success',
        status === 'unknown' && 'bg-status-warning/10 text-status-warning-text',
        (status === 'pending' || status === 'skipped') && 'text-muted-foreground',
      )}
    >
      <Icon data-icon="inline-start" aria-hidden />
      {states[status]}
    </Badge>
  );
}

export function SearchBox({
  label,
  placeholder,
  value,
  change,
}: {
  label: string;
  placeholder?: string;
  value: string;
  change: (text: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="relative min-w-0 shrink-0">
      <Search
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
      />
      <Input
        ref={input}
        aria-label={label}
        placeholder={placeholder ?? label}
        variant="sidebarSearch"
        inset="leadingIcon"
        className="h-8 pr-8 shadow-none"
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      {value && (
        <IconButton
          label="清空搜索"
          size="icon-xs"
          className="absolute top-1 right-1"
          onClick={() => {
            change('');
            input.current?.focus();
          }}
        >
          <X data-icon="inline-end" />
        </IconButton>
      )}
    </div>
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
export const when = (time: number, compact = false) =>
  new Date(time).toLocaleString('zh-CN', {
    year: compact ? undefined : 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
export const elapsed = (n: number) => (n < 1000 ? n + ' ms' : (n / 1000).toFixed(1) + ' 秒');
export function RunProgress({ run }: { run: Run }) {
  const counts = run.rows.reduce<Partial<Record<State, number>>>((all, row) => {
    all[row.status] = (all[row.status] ?? 0) + 1;
    return all;
  }, {});
  const passed = counts.passed ?? 0;
  const active = isActive(run);
  const positions = new Map(run.rows.map((row) => [row.seq, row.status]));
  return (
    <div className="space-y-2">
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums" role="status">
        <span>
          {active && run.current ? '第 ' + run.current + ' / ' + run.total + ' 步' : passed + ' / ' + run.total + ' 通过'}
        </span>
        {active && !!run.current && passed > 0 && <span className="text-status-success">通过 {passed}</span>}
        {!!counts.failed && <span className="text-destructive">失败 {counts.failed}</span>}
        {!!counts.unknown && <span className="text-status-warning-text">待核对 {counts.unknown}</span>}
        {!!counts.skipped && <span>跳过 {counts.skipped}</span>}
        {active && !!counts.pending && <span>等待 {counts.pending}</span>}
      </div>
      <div className="bg-muted flex h-1.5 overflow-hidden rounded-full" aria-hidden>
        {Array.from({ length: run.total }, (_, i) => {
          const state = positions.get(i + 1);
          return (
            <span
              key={i}
              className={cn(
                'flex-1',
                state === 'passed' && 'bg-status-success',
                state === 'failed' && 'bg-destructive',
                state === 'running' && 'bg-primary',
                state === 'unknown' && 'bg-status-warning',
                state === 'stopped' && 'bg-muted-foreground/50',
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
    // Keep the stop button in view while following a long run.
    const row = active.current;
    const list = row?.parentElement;
    if (run.status !== 'running' || !row || !list) return;
    const item = row.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
  }, [run.current, run.status]);
  return (
    <ol
      aria-label="步骤时间轴"
      className={cn(
        'scrollbar-sleek min-w-0 text-[13px]',
        compact && 'min-h-0 overflow-y-auto',
        !compact && isActive(run) && 'max-h-[clamp(7rem,45dvh,28rem)] overflow-y-auto',
      )}
    >
      {run.rows.map((row) => {
        const Icon = actionIcons[row.action];
        return (
          <li
            key={row.rowId}
            ref={row.status === 'running' ? active : undefined}
            className={cn(
              'group flex min-w-0 gap-2.5 rounded-lg px-2',
              row.status === 'running' && 'bg-accent',
              row.status === 'failed' && 'bg-destructive/5',
            )}
          >
            <div className="flex w-6 shrink-0 flex-col items-center">
              <span
                className={cn(
                  'text-muted-foreground grid size-6 place-items-center text-xs tabular-nums',
                  compact ? 'mt-1.5' : 'mt-2',
                )}
              >
                {row.seq}
              </span>
              <span className="bg-border mt-1 w-px flex-1 group-last:hidden" />
            </div>
            <div className={cn('min-w-0 flex-1 space-y-1', compact ? 'py-2' : 'py-2.5')}>
              <div className="flex min-h-5 flex-wrap items-center gap-x-1.5 gap-y-1 sm:gap-x-2">
                <Icon className="text-muted-foreground size-3.5" aria-hidden />
                <span className="mr-auto font-medium">{verbs[row.action]}</span>
                <Status status={row.status} />
                {!compact && (
                  <span className="text-muted-foreground w-12 text-right text-[11px] whitespace-nowrap tabular-nums sm:w-16 sm:text-xs">
                    {row.duration ? elapsed(row.duration) : '—'}
                  </span>
                )}
              </div>
              {!compact &&
                (row.category || (row.action === 'fill' && row.status === 'passed') || row.status === 'failed') && (
                  <div
                    className={cn(
                      'text-muted-foreground flex flex-wrap items-center gap-1 text-xs leading-5',
                      row.status === 'failed' && 'text-destructive',
                      row.status === 'unknown' && 'text-status-warning-text',
                    )}
                  >
                    <span>
                      {reasons[row.category] ??
                        (row.action === 'fill' && row.status === 'passed'
                          ? '填写已送达，结果以独立检查为准'
                          : '请核对当前窗口')}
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
