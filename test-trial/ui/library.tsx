import { memo, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight, Clock3, FileCode2, FolderOpen, History, RefreshCw, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/class-names';
import { AlertText, Modal, Summary, timeLabel, type ScreenProps } from './common.tsx';
import { StateBadge } from './shared/replay/player.tsx';
import { active, duration } from './shared/replay/timeline.ts';
import { message, type Run, type RunSummary } from './core/client.ts';
import type { SavedCase } from './core/project.ts';
import { Evidence } from './result.tsx';

function SearchBox({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="relative min-w-0 flex-1">
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        ref={input}
        variant="sidebarSearch"
        inset="leadingIcon"
        className="h-8 pr-8 shadow-none"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      {value && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          className="absolute top-1 right-1"
          aria-label="清空搜索"
          onClick={() => {
            change('');
            input.current?.focus();
          }}
        >
          <X data-icon="inline-start" />
        </Button>
      )}
    </div>
  );
}

function filterCases(cases: SavedCase[], term: string) {
  return cases.filter(({ asset }) => (asset.name + ' ' + asset.url).toLowerCase().includes(term));
}

export const CaseList = memo(function CaseList({
  cases,
  open,
}: {
  cases: SavedCase[];
  open: (item: SavedCase | 'cases') => void;
}) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = filterCases(cases, term);
  return (
    <section aria-label="用例列表" className="flex min-h-0 flex-1 flex-col gap-2">
      <Button
        variant="ghost-muted"
        size="toolbar"
        className="justify-start px-1.5"
        aria-label="我的用例"
        onClick={() => open('cases')}
      >
        <FolderOpen data-icon="inline-start" />
        我的用例
        <span className="tabular-nums">{cases.length}</span>
        <ChevronRight className="ml-auto size-3.5" data-icon="inline-end" />
      </Button>
      <div className="shrink-0">
        <SearchBox label="搜索用例或网址" value={query} change={setQuery} />
      </div>
      <div className="trial-pane space-y-0.5">
        {matches.map((item) => (
          <Button
            key={item.asset.id}
            variant="ghost"
            size="sm"
            className="w-full justify-start gap-2 px-2 text-[13px] font-normal focus-visible:ring-inset"
            title={
              item.asset.name + ' · ' + (item.asset.mode === 'yaml' ? 'YAML' : 'Playwright') + ' · ' + item.asset.url
            }
            onClick={() => open(item)}
          >
            <span className="w-8 shrink-0 text-left font-mono text-[11px] font-semibold text-muted-foreground">
              {item.asset.mode === 'yaml' ? 'YAML' : 'PW'}
            </span>
            <span className="truncate">{item.asset.name}</span>
          </Button>
        ))}
        {!matches.length && (
          <p className="trial-help px-2 py-2 text-balance">
            {term ? '没有匹配的用例' : '在「脚本草稿」中另存的用例会显示在这里。'}
          </p>
        )}
      </div>
    </section>
  );
});

type Props = ScreenProps & {
  close: () => void;
  show: (run: Run) => void;
  edit: (row: SavedCase) => void;
  view: 'cases' | 'history' | 'compare';
  initialCase?: SavedCase;
  current?: Run;
};
export function LibrarySheet({ state, session, show, edit, close, view, initialCase, current }: Props) {
  const [query, setQuery] = useState('');
  const [which, setWhich] = useState(initialCase);
  const [items, setItems] = useState<RunSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [other, setOther] = useState<Run>();
  const [prior] = useState(() => document.activeElement);
  const cases = view === 'cases';
  const compare = view === 'compare';
  const { api } = session;
  const term = query.trim().toLowerCase();
  const match = (value: string) => value.toLowerCase().includes(term);
  const history = state.project.history;
  const merged = new Map(history.map((r) => [r.runId, { ...r, browser: 'headed' } as RunSummary]));
  for (const item of items) merged.set(item.runId, item);
  const records = Array.from(merged.values())
    .filter((r) => match(r.name) && (!compare || (r.runId !== current?.runId && !active(r.status))))
    .sort((a, b) => b.started - a.started);
  const assets = filterCases(state.cases, term);
  const disabled = pending || !!state.busy;
  async function load(cursor = 0) {
    if (!state.visible || pending) return;
    setError('');
    setPending(true);
    try {
      const data = await api.reports(cursor);
      setItems((old) => (cursor ? [...old, ...data.items] : data.items));
      setTotal(data.total);
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    if (!cases && state.visible && api.has('testing.reports.list')) void load();
  }, [cases, state.visible, api]);
  async function select(runId: string) {
    if (pending) return;
    setError('');
    setPending(true);
    try {
      const row = await api.get({ runId });
      if (compare) setOther(row);
      else show(row);
    } catch (e) {
      setError(message(e));
    } finally {
      setPending(false);
    }
  }
  if (other && current)
    return (
      <Modal title="执行对照" description="单独播放两次执行的已保存证据，不会重新访问目标页面。" close={close} wide>
        <div className="grid min-w-0 grid-cols-1 gap-5 sm:grid-cols-2">
          {[current, other].map((run) => (
            <Evidence key={run.runId} session={session} state={state} run={run} compare />
          ))}
        </div>
        <Button size="sm" className="self-end" variant="outline" onClick={() => setOther(undefined)}>
          <ArrowLeft data-icon="inline-start" />
          重选记录
        </Button>
      </Modal>
    );
  const title = cases ? '我的用例' : compare ? '选择对照记录' : '运行历史';
  const description = cases
    ? '打开用例副本继续编辑，原用例会保留。'
    : compare
      ? '选择另一次执行进行只读对照。'
      : 'AI 试跑与脚本复跑分别记录，查看历史不会修改当前任务。';
  return (
    <Sheet
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <SheetContent
        className="gap-3 data-[side=right]:w-[min(100%,26rem)] data-[side=right]:sm:max-w-[26rem]"
        onEscapeKeyDown={(e) => {
          if (e.isComposing || e.keyCode === 229) e.preventDefault();
        }}
        onCloseAutoFocus={(e) => {
          if (prior instanceof HTMLElement && prior.isConnected) {
            e.preventDefault();
            prior.focus();
          }
        }}
      >
        <SheetHeader className="gap-2 pr-12 pb-0">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="text-xs leading-5">{description}</SheetDescription>
        </SheetHeader>
        {which ? (
          <div className="trial-pane flex flex-col gap-4 pointer-fine:gap-3 px-4 pb-5">
            <Button variant="ghost-muted" size="toolbar" className="self-start" onClick={() => setWhich(undefined)}>
              <ArrowLeft data-icon="inline-start" />
              返回列表
            </Button>
            <Summary
              items={[
                ['名称', which.asset.name],
                ['目标网址', which.asset.url],
                ['操作', which.asset.steps],
                ['通过条件', which.asset.expected],
              ]}
            />
            <pre className="scrollbar-sleek max-h-56 overflow-auto rounded-lg border bg-muted/30 p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
              {which.asset.script || which.asset.yaml}
            </pre>
            <p className="trial-help">将替换当前编辑内容。打开后不会自动执行。</p>
            <Button size="sm" disabled={disabled || !!state.project.ticket} onClick={() => edit(which)}>
              <FolderOpen data-icon="inline-start" />
              打开副本
            </Button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1.5 px-4">
              <SearchBox label={cases ? '搜索用例或网址' : '筛选运行记录'} value={query} change={setQuery} />
              {!cases && api.has('testing.reports.list') && (
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label="刷新历史"
                  disabled={disabled}
                  onClick={() => void load()}
                >
                  <RefreshCw data-icon="inline-start" />
                </Button>
              )}
            </div>
            {error && (
              <div className="px-4">
                <AlertText danger>{error}</AlertText>
              </div>
            )}
            <div className="trial-pane flex flex-col gap-1 px-2 pb-4">
              {cases
                ? assets.map((item) => (
                    <Button
                      key={item.asset.id}
                      className="flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-accent"
                      variant="plain"
                      onClick={() => setWhich(item)}
                    >
                      <FileCode2 className="size-4 shrink-0 text-muted-foreground" data-icon="inline-start" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">{item.asset.name}</span>
                        <span className="mt-1 block truncate text-xs text-muted-foreground">{item.asset.url}</span>
                      </span>
                      <Badge className="rounded-md" variant="secondary">
                        {item.asset.mode === 'yaml' ? 'YAML' : 'Playwright'}
                      </Badge>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" data-icon="inline-end" />
                    </Button>
                  ))
                : records.map((record) => {
                    const local = history.find((r) => r.runId === record.runId);
                    const mode =
                      local?.mode === 'script' || record.name.startsWith('脚本复跑')
                        ? '脚本复跑' + (local?.version ? ' V' + local.version : '')
                        : 'AI 试跑';
                    return (
                      <Button
                        key={record.runId}
                        variant="plain"
                        disabled={disabled}
                        onClick={() => void select(record.runId)}
                        className={cn(
                          'flex flex-col gap-1.5 rounded-lg px-2.5 py-3 text-left hover:bg-accent',
                          current?.runId === record.runId && 'bg-muted/60',
                        )}
                      >
                        <span className="flex w-full min-w-0 items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                            {record.name.replace(/^(提示词试跑|脚本复跑)\s*·\s*/, '')}
                          </span>
                          <StateBadge status={record.status} />
                        </span>
                        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <Clock3 className="size-3" />
                          {timeLabel(record.started)} · {mode} · {duration(record.duration)}
                        </span>
                      </Button>
                    );
                  })}
              {!pending && !(cases ? assets : records).length && (
                <Empty className="min-h-56">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">{cases ? <FolderOpen /> : <History />}</EmptyMedia>
                    <EmptyTitle>
                      {term
                        ? '没有匹配的结果'
                        : cases
                          ? '还没有保存的用例'
                          : compare
                            ? '没有其他可对照的记录'
                            : '还没有运行记录'}
                    </EmptyTitle>
                    <EmptyDescription className="text-xs">
                      {term
                        ? '请更换关键词。'
                        : cases
                          ? '在脚本草稿中选择「另存用例」。'
                          : '确认运行后，记录会出现在这里。'}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              )}
              {pending && <Spinner className="mx-auto my-4" />}
              {!cases && items.length < total && (
                <Button variant="ghost-muted" size="sm" disabled={pending} onClick={() => void load(items.length)}>
                  加载更多
                </Button>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
