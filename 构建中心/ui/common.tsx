import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clock3,
  FileText,
  RefreshCw,
  Search,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Empty, EmptyHeader, EmptyMedia, EmptyDescription, EmptyTitle } from '@/components/ui/empty';
import { Dialog, DialogHeader, DialogTitle, DialogDescription, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/lib/class-names';
import { duration, pending, type Build, type LogTarget, type Status, type Target } from '../shared/builds.ts';
import { message, request } from './bridge.ts';

export function Placeholder({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <Empty className="gap-3 px-4 py-10">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description && <EmptyDescription className="text-xs leading-5 wrap-anywhere">{description}</EmptyDescription>}
      </EmptyHeader>
      {children}
    </Empty>
  );
}
export function Loading({ text = '正在读取流水线' }: { text?: string }) {
  return (
    <div role="status" className="text-muted-foreground flex items-center justify-center gap-2 px-3 py-9 text-xs">
      <Spinner />
      {text}
    </div>
  );
}
export function Problem({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <Alert variant="destructive" className="min-w-0">
      <CircleAlert />
      <AlertDescription className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs leading-5 wrap-anywhere">
        <span className="min-w-0 flex-[1_1_10rem]">{text}</span>
        {retry && (
          <Button variant="outline" size="toolbar" className="text-foreground" onClick={retry}>
            <RefreshCw data-icon="inline-start" />
            重试
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}
export function time(value: number | null) {
  return value
    ? new Date(value).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '—';
}
export function StateBadge({ state }: { state: Build['state'] }) {
  const ok = state === '成功',
    active = pending(state),
    bad = ['失败', '已中止', '不稳定'].includes(state),
    warn = ['待核对', '已被取代'].includes(state);
  const Icon = ok ? CheckCircle2 : bad ? XCircle : active ? Clock3 : warn ? CircleAlert : CircleDashed;
  return (
    <Badge
      variant={bad ? 'destructive' : 'secondary'}
      className={cn(
        'font-medium',
        ok && 'bg-status-success/10 text-foreground',
        (active || warn) && 'bg-status-warning/10 text-status-warning-text',
      )}
    >
      <Icon className={ok ? 'text-status-success' : undefined} aria-hidden="true" />
      {state}
    </Badge>
  );
}
export function Lookup({
  value,
  setValue,
  placeholder,
  onSearch,
}: {
  value: string;
  setValue: (v: string) => void;
  placeholder: string;
  onSearch?: () => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <div className="relative min-w-0 flex-1">
        <Search
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
          aria-hidden="true"
        />
        <Input
          aria-label={placeholder}
          maxLength={80}
          inset="leadingIcon"
          placeholder={placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onSearch?.();
          }}
          className="h-8 text-sm md:text-[13px]"
        />
      </div>
      {onSearch && (
        <Button disabled={!value.trim()} variant="outline" size="sm" onClick={onSearch}>
          搜索
        </Button>
      )}
    </div>
  );
}
export function BuildLog({ item }: { item: LogTarget }) {
  const [text, setText] = useState<string>(),
    [error, setError] = useState(''),
    [term, setTerm] = useState(''),
    [version, refresh] = useState(0);
  const ref = useRef<HTMLPreElement>(null);
  const {
    target: { kind, key },
    job,
    number,
  } = item;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError('');
    setText(undefined);
    void request('log', { target: { kind, key }, job, number }, signal).then(
      (value) => {
        if (!signal.aborted) setText(value);
      },
      (e) => {
        if (!signal.aborted) setError(message(e));
      },
    );
    return () => controller.abort();
  }, [kind, key, job, number, version]);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = term ? 0 : ref.current.scrollHeight;
  }, [text, term]);
  const filtered =
    term && text
      ? text
          .split('\n')
          .filter((v) => v.toLowerCase().includes(term.toLowerCase()))
          .join('\n')
      : text;
  return (
    <section className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto text-xs font-medium">控制台尾部 · 最多 200 行</span>
        <Button
          variant="ghost-muted"
          size="icon-toolbar"
          aria-label="刷新日志"
          title="刷新日志"
          disabled={text === undefined && !error}
          onClick={() => refresh((v) => v + 1)}
        >
          <RefreshCw data-icon="inline-start" />
        </Button>
      </div>
      {error ? (
        <Problem text={error} />
      ) : text === undefined ? (
        <Loading text="正在读取日志" />
      ) : (
        <>
          <Lookup placeholder="筛选日志行" value={term} setValue={setTerm} />
          <pre
            ref={ref}
            tabIndex={0}
            aria-label="构建日志"
            className="scrollbar-sleek bg-muted/65 max-h-[40dvh] min-h-28 overflow-auto rounded-lg border p-3 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap"
          >
            {filtered || (term ? '没有匹配的日志行。' : '暂无日志。')}
          </pre>
          <p className="text-muted-foreground text-xs leading-5">
            仅显示本次查询结果，日志不写入历史。分享前请核对敏感信息。
          </p>
        </>
      )}
    </section>
  );
}
export function Latest({
  target,
  status,
  error,
  onRefresh,
}: {
  target: Target;
  status?: Status;
  error: string;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const canRead = status?.number && status.state !== '排队中';
  return (
    <div className="bg-muted/45 flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-xs">
      <span className="text-muted-foreground">最近构建</span>
      {error ? (
        <span className="text-destructive min-w-0 flex-1 wrap-anywhere">{error}</span>
      ) : status ? (
        <>
          {canRead ? <b className="font-mono text-[13px] font-medium">#{status.number}</b> : null}
          <StateBadge state={status.state} />
          {canRead ? (
            <span className="text-muted-foreground flex flex-wrap gap-x-3 leading-5 tabular-nums">
              <span>{time(status.timestamp)}</span>
              {status.duration !== null && !pending(status.state) && (
                <span>耗时 {duration(status.duration / 1000)}</span>
              )}
            </span>
          ) : null}
        </>
      ) : (
        <Spinner />
      )}
      <div className="ml-auto flex items-center gap-1">
        {!!canRead && status && (
          <Button size="toolbar" ref={opener} variant="ghost" onClick={() => setOpen(true)}>
            <FileText data-icon="inline-start" />
            日志
          </Button>
        )}
        <Button
          size="icon-toolbar"
          variant="ghost-muted"
          aria-label="刷新构建状态"
          title="刷新构建状态"
          disabled={!status && !error}
          onClick={onRefresh}
        >
          <RefreshCw data-icon="inline-start" />
        </Button>
      </div>
      {status?.number && open ? (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent
            className="max-w-3xl p-4 sm:p-6"
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              opener.current?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle className="pr-6 font-semibold">构建日志 · #{status.number}</DialogTitle>
              <DialogDescription className="text-muted-foreground text-xs wrap-anywhere">
                {status.job}
              </DialogDescription>
            </DialogHeader>
            <BuildLog item={{ target, job: status.job, number: status.number }} />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
