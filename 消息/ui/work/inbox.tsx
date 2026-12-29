import { useService } from '../service';
import {
  groupBotInbox,
  inboxGroups,
  inboxKinds as kinds,
  inboxStates as statuses,
  inboxMatches,
  inboxTime,
  nextInboxMorning,
  type InboxGroup,
  type InboxRow,
} from '@/work/lib/bot-inbox';
import { botError, refreshBots, useBotVersion } from '@/work/lib/use-bot-feed';
import { useScopedRead } from '@/work/lib/use-scoped-read';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { PanelHeader, type PanelControls } from './panel';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/class-names';
import { type BotInboxEntry, type BotConversation, type BotProfile } from '@/contracts';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Clock3,
  Ellipsis,
  Inbox,
  RefreshCw,
  Reply,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActionCard } from './cards';
import { atCardDeadline } from './card-deadline';
import { AssistantAvatar } from './assistant-avatar';
import { TopicApproval } from './task-controls';
import { PlanCard } from './plan-card';
import { PlanEditor } from './plan-editor';

type Open = (id: string, seq: number, summary?: string, reply?: boolean) => void;
function Entry({
  row,
  profiles,
  open,
  ai,
  used,
  limit,
  back,
}: {
  row: BotInboxEntry;
  profiles: BotProfile[];
  open: Open;
  ai: boolean;
  used: number;
  limit: number;
  back: () => void;
}) {
  const BotService = useService();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const version = useBotVersion();
  const [editing, edit] = useState(false);
  const proposal = row.kind === 'proposal';
  const target = (proposal && row.link) || row.topicId;
  const read = useCallback((signal: AbortSignal) => BotService.readTopic.with({ signal })(target, 0), [target]);
  const { value: topic, error: problem } = useScopedRead(
    proposal || !!row.card || row.kind === 'attention',
    read,
    version,
    target,
  );
  const plan = proposal && topic?.conversation.status === 'draft' ? topic.plan : undefined;
  const profile = profiles.find((p) => p.id === row.profileId);
  // A recent scheduled run can push an older, still-waiting dispatch
  // out of the first eight batches. Fetch live tasks only on that miss.
  const missingRun =
    !!row.ref && row.status === 'waiting' && !!topic?.moreTasks && !topic.tasks.some((t) => t.ref.runId === row.ref?.runId);
  const readLive = useCallback((signal: AbortSignal) => BotService.listReadyTasks.with({ signal })([]), []);
  const { value: live, error: readError } = useScopedRead(missingRun, readLive, version, target);
  const task = (missingRun ? live : topic?.tasks)?.find(
    (t) =>
      t.topicId === row.topicId &&
      row.status === 'waiting' &&
      row.exchangeId &&
      t.status === 'waiting' &&
      t.ref.runId === row.ref?.runId &&
      t.ref.taskId === row.ref.taskId &&
      t.ref.dispatchId === row.ref.dispatchId,
  );
  const card = row.card;
  const link = row.link;
  async function act(action: 'summary' | 'archive' | number) {
    if (busy) return;
    wait(true);
    fail('');
    try {
      if (action === 'summary') await BotService.summarizeBotEntry(row.topicId, row.seq);
      else {
        if (action === 'archive') await BotService.archiveBotEntry(row.topicId, row.seq, !row.archived);
        else await BotService.snoozeBotEntry(row.topicId, row.seq, action);
        back();
      }
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
      refreshBots();
    }
  }
  return (
    <div data-bot-inbox-entry="" className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 text-xs">
      <div className="scrollbar-sleek flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
        <header className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="flex size-7 items-center justify-center text-lg">
            <AssistantAvatar profile={profile} />
          </span>
          <strong className="truncate text-[13px]">{profile?.name ?? 'Work Bot'}</strong>
          <Badge>{kinds[row.kind] ?? '消息'}</Badge>
          <time className="text-muted-foreground ml-auto">{new Date(row.createdAt).toLocaleString('zh-CN')}</time>
        </header>
        <h3 className="text-base leading-6 font-semibold wrap-anywhere">{row.title}</h3>
        {row.status && !row.wants && <p className="text-muted-foreground">当前状态 · {statuses[row.status] ?? row.status}</p>}
        {row.snoozedUntil && (
          <p className="text-muted-foreground flex items-center gap-1">
            <Clock3 className="size-3.5" />
            已延后至 {new Date(row.snoozedUntil).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}
          </p>
        )}
        {row.wants && <p className="bg-muted rounded-lg p-2.5 text-[13px] leading-5 wrap-anywhere">等你回复 · {row.wants}</p>}
        {row.summary && (
          <section className="flex flex-col gap-1 rounded-lg bg-(--work-field) p-3 text-[13px] leading-5 wrap-anywhere">
            <strong className="flex items-center gap-1 text-xs">
              <Sparkles className="size-3.5" />
              AI 要点
            </strong>
            {row.summary}
          </section>
        )}
        {plan && topic && (
          <PlanCard key={plan.revision} topic={topic} plan={plan} edit={() => edit(true)} confirmed={() => open(target, 0)} />
        )}
        {editing && plan && topic && (
          <PlanEditor
            plan={plan}
            origin={target}
            scope={topic.conversation.scope}
            profiles={profiles}
            close={() => edit(false)}
            saved={(result) => {
              edit(false);
              if (result.problem) fail(result.problem);
              else open(result.topicId, 0);
            }}
          />
        )}
        {!plan && !task && !card && row.body !== row.title && !proposal && (
          <div className="text-[13px] leading-6 wrap-anywhere whitespace-pre-wrap select-text">
            {row.body.replaceAll('**', '').replace(/\n{2,}/g, '\n')}
          </div>
        )}
        {ai && !proposal && (
          <div className="text-muted-foreground flex flex-wrap items-center gap-2">
            {!row.summary && (
              <Button size="xs" variant="outline" disabled={busy || used >= limit} onClick={() => void act('summary')}>
                <Sparkles />
                整理要点
              </Button>
            )}
            今日已用 {used}/{limit} 次
          </div>
        )}
        {card && topic && (
          <ActionCard
            embedded
            card={card}
            key={card.revision}
            seq={row.seq}
            topicId={row.topicId}
            scope={topic.conversation.scope}
          />
        )}
        {row.kind === 'attention' && task && row.exchangeId && (
          <div className="flex flex-col gap-2">
            <strong>
              {task.name} · {task.prompt}
            </strong>
            <TopicApproval task={task} exchangeId={row.exchangeId} />
          </div>
        )}
        {(error || problem || readError) && (
          <p role="alert" className="text-destructive wrap-anywhere">
            {error || problem || readError}
          </p>
        )}
      </div>
      <footer className="mt-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5 border-t border-(--work-divider) px-3 py-3">
        {row.pending &&
          !row.archived &&
          (row.snoozedUntil ? (
            <Button size="toolbar" variant="ghost-muted" disabled={busy} onClick={() => void act(0)}>
              <Clock3 />
              取消延后
            </Button>
          ) : (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button size="toolbar" variant="ghost-muted" disabled={busy}>
                  <Clock3 />
                  延后
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top">
                <p className="text-muted-foreground px-2.5 py-1.5 text-xs">只延后显示，任务照常执行</p>
                <DropdownMenuItem onSelect={() => void act(Date.now() + 3600000)}>1 小时后</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void act(nextInboxMorning())}>明天 09:00</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
        <Button size="toolbar" variant="ghost-muted" disabled={busy} onClick={() => void act('archive')}>
          {row.archived ? (
            <>
              <ArchiveRestore />
              恢复
            </>
          ) : (
            <>
              <Archive />
              归档
            </>
          )}
        </Button>
        {row.canReply && !profile?.disabled && (
          <Button size="toolbar" variant="outline" onClick={() => open(row.topicId, row.seq, row.summary, true)}>
            <Reply />
            回复结果
          </Button>
        )}
        <Button size="toolbar" onClick={() => open(link || row.topicId, link ? 0 : row.seq, row.summary)}>
          {link ? '查看派单话题' : '打开原话题'}
          <ArrowUpRight />
        </Button>
      </footer>
    </div>
  );
}

const todoTabs = ['all', 'pending', 'running', 'snoozed'] as const;
const mailTabs = ['current', 'archived'] as const;
const emptyStates: Record<InboxGroup | 'all', string> = {
  all: '暂无事项',
  pending: '暂无待处理事项',
  running: '暂无进行中的话题',
  snoozed: '暂无已延后事项',
  current: '暂无待看内容',
  archived: '暂无归档记录',
};

function InboxListRow({
  row,
  group,
  profile,
  read,
  detail,
}: {
  row: InboxRow;
  group: InboxGroup;
  profile: BotProfile | undefined;
  read: () => void;
  detail: (() => void) | undefined;
}) {
  const { title, createdAt, status, entry } = row;
  const mail = group === 'current' || group === 'archived';
  const state = statuses[status] || status;
  return (
    <div className="group/entry hover:bg-foreground/5 flex min-w-0 items-center rounded-lg">
      <Button variant="plain"
        data-bot-inbox-row={entry?.seq ?? row.topicId}
        type="button"
        onClick={read}
        className="focus-visible:outline-ring flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left"
      >
        <span className="flex size-6 shrink-0 items-center justify-center text-base">
          <AssistantAvatar profile={profile} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium" title={title}>
              {title}
            </span>
            <time
              className="text-muted-foreground shrink-0 text-[11px] tabular-nums"
              title={new Date(createdAt).toLocaleString('zh-CN')}
            >
              {inboxTime(createdAt)}
            </time>
          </span>
          <span
            className={cn(
              'flex min-w-0 items-center gap-1 text-[11px] leading-4',
              group === 'pending'
                ? 'text-status-warning-text'
                : group === 'running'
                  ? 'text-foreground'
                  : 'text-muted-foreground',
            )}
          >
            {mail && entry ? (
              <>
                <span className="shrink-0">{kinds[entry.kind] ?? '消息'}</span>
                {state && <span className="shrink-0">· {state}</span>}
                {row.preview && row.preview !== title && <span className="min-w-0 truncate">· {row.preview}</span>}
              </>
            ) : entry?.snoozedUntil ? (
              <>
                <Clock3 className="size-3" />
                延后至{' '}
                {new Date(entry.snoozedUntil).toLocaleString('zh-CN', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </>
            ) : (
              <span className="truncate">{state || inboxGroups[group]}</span>
            )}
          </span>
        </span>
      </Button>
      {detail && (
        <Button variant="ghost-muted" size="icon-xs" aria-label={'查看详情 · ' + title} onClick={detail}>
          <Ellipsis />
        </Button>
      )}
    </div>
  );
}

export default function BotInboxPanel({
  profiles,
  conversations,
  controls,
  settings,
  open,
}: {
  profiles: BotProfile[];
  conversations: BotConversation[];
  controls: PanelControls;
  settings: () => void;
  open: Open;
}) {
  const BotService = useService();
  const [tab, setTab] = useState<'items' | 'mail'>('items');
  const [filter, setFilter] = useState<InboxGroup | 'all'>('all');
  const [collapsed, setCollapsed] = useState<Partial<Record<InboxGroup, boolean>>>({});
  const [searching, showSearch] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const [selected, select] = useState<BotInboxEntry>();
  const list = useRef<HTMLDivElement>(null);
  const lastSeq = useRef(0);
  const backButton = useRef<HTMLButtonElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const version = useBotVersion();
  const read = useCallback((signal: AbortSignal) => BotService.readBotInboxIndex.with({ signal })(), []);
  const { value, error, loading } = useScopedRead(true, read, version, 'bot-inbox');
  const readDetail = useCallback(
    (signal: AbortSignal) => BotService.readBotInboxEntry.with({ signal })(selected!.topicId, selected!.seq),
    [selected],
  );
  const detail = useScopedRead(!!selected, readDetail, version, 'inbox-entry/' + selected?.seq);
  const { groups, deadline, total } = useMemo(() => groupBotInbox(value?.entries ?? [], conversations), [value, conversations]);
  const authors = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const items = tab === 'items';
  const term = query.trim().toLowerCase();
  const visible = useMemo(() => {
    const keys: InboxGroup[] = filter === 'all' ? ['pending', 'running', 'snoozed'] : [filter];
    return keys
      .map((key) => ({ key, rows: groups[key].filter((row) => inboxMatches(row, term, authors.get(row.profileId)?.name ?? '')) }))
      .filter(({ rows }) => rows.length);
  }, [groups, term, filter, authors]);
  const sequence = visible.flatMap(({ rows }) => rows.flatMap((row) => (row.entry ? [row.entry] : [])));
  const index = sequence.findIndex((entry) => entry.seq === selected?.seq);
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    return atCardDeadline(deadline, refreshBots);
  }, [deadline]);
  useLayoutEffect(() => {
    if (selected) {
      lastSeq.current = selected.seq;
      backButton.current?.focus({ preventScroll: true });
    } else if (lastSeq.current) {
      const button = list.current?.querySelector<HTMLButtonElement>('[data-bot-inbox-row="' + lastSeq.current + '"]');
      lastSeq.current = 0;
      (button ?? list.current)?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest' });
    }
  }, [selected]);
  useLayoutEffect(() => {
    if (searching) searchInput.current?.focus();
  }, [searching]);
  const prefs = value?.preferences;
  const go: Open = (id, seq, summary, reply) =>
    open(id, seq, prefs?.ai && prefs.autoExpand && prefs.openIn === 'thread' ? summary : undefined, reply);
  function showEntry(entry: BotInboxEntry) {
    select(entry);
    const offset = sequence.indexOf(entry);
    if (offset >= limit) setLimit(Math.ceil((offset + 1) / 50) * 50);
  }
  function chooseFilter(next: InboxGroup | 'all') {
    setFilter(next);
    select(undefined);
    setLimit(50);
    setCollapsed({});
    if (list.current) list.current.scrollTop = 0;
  }
  function changeTab(next: string) {
    setTab(next === 'items' ? 'items' : 'mail');
    chooseFilter(next === 'items' ? 'all' : 'current');
    showSearch(false);
    setQuery('');
  }
  function closeSearch() {
    setQuery('');
    showSearch(false);
    searchButton.current?.focus();
  }
  const problem = error || (selected && detail.error);
  return (
    <div data-bot-inbox="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PanelHeader
        title="收件箱"
        controls={controls}
        menu={
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost-muted" size="icon-toolbar" aria-label="收件箱更多操作">
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={refreshBots}>
                <RefreshCw />
                刷新收件箱
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={settings}>
                <Settings />
                收件箱设置
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      >
        <Tabs value={tab} onValueChange={changeTab}>
          <TabsList
            aria-label="收件箱分类"
            className="flex h-8 w-[9.375rem] flex-nowrap rounded-[10px] p-[3px] @max-[23rem]/panel:w-[7.75rem] @max-[20rem]/panel:w-[6.25rem] [&>button]:h-full [&>button]:flex-1 [&>button]:px-1 [&>button]:text-[13px] [&>button]:data-[state=active]:font-semibold"
          >
            <TabsTrigger value="items">事项{value && total > 0 && <span className="tabular-nums">{total}</span>}</TabsTrigger>
            <TabsTrigger value="mail">消息</TabsTrigger>
          </TabsList>
        </Tabs>
      </PanelHeader>
      {problem && (
        <p role="alert" className="text-destructive flex items-center gap-2 p-3 text-xs wrap-anywhere">
          {problem}
          <Button size="xs" variant="outline" onClick={refreshBots}>
            重试
          </Button>
        </p>
      )}
      {selected && (
        <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
          <div className="text-muted-foreground flex h-[41px] shrink-0 items-center gap-1 border-b border-(--work-divider) px-3 text-xs tabular-nums">
            <Button ref={backButton} size="toolbar" variant="ghost-muted" className="mr-auto" onClick={() => select(undefined)}>
              <ArrowLeft />
              返回收件箱
            </Button>
            {index >= 0 && (
              <span>
                {index + 1} / {sequence.length}
              </span>
            )}
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="上一条"
              disabled={index <= 0}
              onClick={() => showEntry(sequence[index - 1]!)}
            >
              <ChevronUp />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="下一条"
              disabled={index < 0 || index >= sequence.length - 1}
              onClick={() => showEntry(sequence[index + 1]!)}
            >
              <ChevronDown />
            </Button>
          </div>
          {detail.value && value ? (
            <Entry
              row={detail.value}
              key={detail.value.seq}
              profiles={profiles}
              open={go}
              ai={value.preferences.ai}
              used={value.used}
              limit={value.preferences.dailyLimit}
              back={() => select((current) => (current?.seq === detail.value?.seq ? undefined : current))}
            />
          ) : (
            !problem && (
              <p role="status" className="text-muted-foreground m-auto text-sm">
                正在读取详情…
              </p>
            )
          )}
        </div>
      )}

      <div className={cn('mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col', selected && 'hidden')}>
        <div className="flex min-h-[41px] shrink-0 items-center gap-1 border-b border-(--work-divider) px-3.5 @max-[23rem]/panel:px-2">
          <Tabs value={filter} onValueChange={(v) => chooseFilter(v as InboxGroup | 'all')}>
            <TabsList aria-label={items ? '事项状态' : '消息状态'} className="flex gap-0.5 bg-transparent p-0">
              {(items ? todoTabs : mailTabs).map((id) => (
                <TabsTrigger
                  key={id}
                  value={id}
                  className="text-foreground/80 data-[state=active]:bg-muted h-[26px] gap-1 px-1.5 text-xs font-normal data-[state=active]:font-semibold data-[state=active]:shadow-none @max-[20rem]/panel:px-1"
                >
                  {id === 'all' ? '全部' : inboxGroups[id]}
                  {id === 'pending' && groups.pending.length > 0 && <span className="tabular-nums">{groups.pending.length}</span>}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <Button
            ref={searchButton}
            variant="ghost-muted"
            size="icon-toolbar"
            className="aria-expanded:bg-muted aria-expanded:text-foreground ml-auto"
            aria-label="搜索收件箱"
            aria-expanded={searching}
            onClick={() => (searching ? closeSearch() : showSearch(true))}
          >
            <Search className="size-3.5" />
          </Button>
        </div>
        {searching && (
          <div className="relative mx-3 mt-2 shrink-0">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
            <Input
              ref={searchInput}
              density="compact"
              type="search"
              inset="leadingIcon"
              adornment="trailing"
              placeholder="搜索标题、摘要或助手"
              aria-label="搜索标题、摘要或助手"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setLimit(50);
                setCollapsed({});
                if (list.current) list.current.scrollTop = 0;
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.stopPropagation();
                  closeSearch();
                }
              }}
            />
            <Button
              variant="ghost-muted"
              size="icon-xs"
              className="absolute top-1/2 right-1 -translate-y-1/2"
              aria-label="关闭收件箱搜索"
              onClick={closeSearch}
            >
              <X />
            </Button>
          </div>
        )}
        <div
          className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-3 py-1.5 outline-none @max-[23rem]/panel:px-2"
          tabIndex={-1}
          aria-label="收件箱条目"
          ref={list}
        >
          {!visible.length && !error && (
            <div
              className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-[13px]"
              role="status"
            >
              <Inbox className="size-7 opacity-60" />
              {loading ? '正在读取…' : term ? '没有匹配的条目' : emptyStates[filter]}
            </div>
          )}
          {visible.map(({ key, rows }) => (
            <section key={key} data-inbox-group={key} className="mb-1">
              <Button variant="plain"
                type="button"
                className="text-foreground/75 hover:bg-foreground/5 flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-xs font-medium"
                aria-expanded={!collapsed[key]}
                onClick={() => setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }))}
              >
                <ChevronDown className={cn('size-3', collapsed[key] && '-rotate-90')} />
                {inboxGroups[key]} <span className="tabular-nums">{rows.length}</span>
              </Button>
              {!collapsed[key] && (
                <>
                  {rows.slice(0, limit).map((row) => {
                    const { entry } = row;
                    const thread = prefs?.openIn === 'thread';
                    return (
                      <InboxListRow
                        key={entry?.seq ?? row.topicId}
                        profile={authors.get(row.profileId)}
                        row={row}
                        group={key}
                        detail={entry && thread ? () => showEntry(entry) : undefined}
                        read={() => {
                          if (!entry || thread) go(row.topicId, entry && !entry.link ? entry.seq : 0, entry?.summary);
                          else showEntry(entry);
                        }}
                      />
                    );
                  })}
                  {rows.length > limit && (
                    <Button
                      className="w-full"
                      size="toolbar"
                      variant="ghost-muted"
                      onClick={() => setLimit((count) => count + 50)}
                    >
                      加载更多
                    </Button>
                  )}
                </>
              )}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
