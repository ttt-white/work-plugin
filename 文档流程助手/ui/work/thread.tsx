import { useRuntime } from './runtime';
import type { JSONValue } from '../../src/sdk';
import { CollapsibleTrigger } from "@/components/ui/collapsible";
import { Collapsible } from "@/components/ui/collapsible";
import { useService } from '../service';
import { ConversationMenu } from './conversation-menu';
import { PluginResult } from './plugin-result';
import { ItemReference, DingTalkTodos } from './item-reference';
import {
  ambiguousConversation,
  bindConversation,
  mentionSessions,
  sessionExcerpts,
  trimBotDraft,
  withNamedProfiles,
  type BotDraft,
} from '@/work/lib/bot-mentions';
import { useChatAppearance } from '@/work/lib/use-chat-appearance';
import { useSessionArchive } from '@/work/lib/use-session-archive';
import { prependHistory, refreshHistory, updateBotStates, type MessagePage } from '@/work/lib/bot-history';
import { botTaskState, botStatus } from '@/work/lib/bot-panes';
import { botError, refreshBots, useBotVersion } from '@/work/lib/use-bot-feed';
import { useScopedRead } from '@/work/lib/use-scoped-read';
import { WorktreeCatalogContext } from '@/work/lib/use-worktree-catalog';
import { useShellFields } from '@/work/runtime';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Bubble, Marker, Message, MessageItem, MessageList } from '@/components/ui/messages';
import {
  type BotConversation,
  type BotMessage,
  type BotPlan,
  type BotProfile,
  type BotTopic,
  type BotQuote,
} from '@/contracts';
import {
  ArrowUp,
  ArrowUpRight,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  MessageSquareReply,
  Sparkles,
  UserRound,
  Reply as ReplyIcon,
  X,
} from 'lucide-react';
import { memo, useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { pageSurface } from './shared/page-layout';
import { cn } from '@/lib/class-names';
import { MessageBody, Progress, ReplyQuote, Reply } from './message-body';
import { LocateBotMessage, type BotFocus } from './message-navigation';
import { AssistantAvatar } from './assistant-avatar';
import { MessageInput } from './message-input';
import { newBotPlan } from './plan';
import { PlanCard, TaskHistory } from './plan-card';
import { PlanEditor } from './plan-editor';
import { ScheduleCard } from './schedule';
import { RetryMessage } from './task-controls';
import { ActionCard, CardEditor } from './cards';
import { FollowEditor, FollowPlans } from './follow-up';
import { useMessageScroller } from '@shadcn/react/message-scroller';

const drafts = new Map<string, BotDraft>();
const sending = new Map<string, BotQuote>();
const replyTargets = new Map<string, BotMessage>();
const example =
  '搜索今天 Hacker News 和 GitHub 上关于 AI 编程工具的热门内容，挑选最值得看的 8 条，每条附一句介绍与链接，整理简报回复到这里。完成后问我是否需要每个工作日上午 9 点自动执行。';

// The latest linked assignment is projected into the original conversation.
// Older turns remain links. Opening the inbox never fans out to every run.
function DispatchUpdate({ topic, open }: { topic: BotTopic; open: (id: string) => void }) {
  const run = topic.tasks.find((task) => !task.scheduled && !task.originSeq)?.ref.runId;
  const tasks = topic.tasks.filter((task) => task.ref.runId === run);
  if (!tasks.length) return null;
  const done = tasks.filter((task) => task.status === 'completed').length;
  const current = tasks.find((task) => task.status === 'waiting') ?? tasks.find((task) => task.status === 'running');
  const deliveries = tasks.every((task) => task.completedAt)
    ? topic.messages.filter(
        (row) =>
          row.role === 'report' &&
          (row.context?.runId === run ||
            (!row.context?.runId &&
              row.createdAt >= tasks[0]!.createdAt &&
              row.createdAt <= Math.max(...tasks.map((t) => t.completedAt)))),
      )
    : [];
  // A retry keeps its run ID. Only display the last delivery, including
  // independent decision requests posted in that same completion transaction.
  const latest = deliveries.at(-1);
  const reports = latest?.context?.wants
    ? deliveries.filter((row) => row.createdAt === latest.createdAt && row.context?.wants)
    : deliveries.slice(-1);
  return (
    <div className="mt-2 space-y-2" data-bot-dispatch-update="">
      <Collapsible className="group/dispatch text-muted-foreground text-xs">
        <CollapsibleTrigger className="hover:text-foreground flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
          <span className="shrink-0 tabular-nums">
            已完成 {done}/{tasks.length}
          </span>
          {current && (
            <span className="truncate">
              {current.name} · {current.prompt}
            </span>
          )}
          <ChevronRight className="size-3.5 shrink-0 group-open/dispatch:rotate-90" />
        </CollapsibleTrigger>
        <ol className="mt-1.5 space-y-1">
          {tasks.map((task) => (
            <li key={task.ref.taskId} className="flex items-start gap-2">
              <span className="shrink-0">
                {task.index + 1}. {botStatus(task)}
              </span>
              <span className="min-w-0">
                {task.name} · {task.prompt}
              </span>
            </li>
          ))}
        </ol>
      </Collapsible>
      {reports.map((report) => (
        <section key={report.seq} className="space-y-1">
          <Reply message={report} path={topic.conversation.scope.workspacePath} linked />
          {report.context?.profileId && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {report.context.wants && !report.context.answered && (
                <span className="text-muted-foreground wrap-anywhere">等你回复 · {report.context.wants}</span>
              )}
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => {
                  replyTargets.set(topic.conversation.id, report);
                  open(topic.conversation.id);
                }}
              >
                <ReplyIcon />
                回复结果
              </Button>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

const MessageRow = memo(function MessageRow({
  message,
  canRetry,
  showItem,
  profile,
  conversation,
  linked,
  open,
  respond,
  workspaceReply,
}: {
  message: BotMessage;
  canRetry: boolean;
  showItem: boolean;
  profile: BotProfile;
  conversation: BotConversation;
  linked?: BotTopic | undefined;
  respond: (m: BotMessage) => void;
  workspaceReply: (m: BotMessage) => void;
  open: (id: string, kind?: string) => void;
}) {
  const user = message.role === 'user';
  const item = message.quote?.mentions?.[0];
  const reference = showItem && item?.kind === 'item' ? item.id : undefined;
  const speaker = message.context?.profileId ? { id: message.context.profileId, avatar: message.context.avatar ?? '' } : profile;
  return (
    <Message
      avatar={
        user ? (
          <UserRound className="bg-muted text-muted-foreground size-8 rounded-full p-2" />
        ) : (
          <AssistantAvatar profile={speaker} />
        )
      }
      actions={
        <>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label="回复"
            tooltip="回复"
            disabled={profile.disabled}
            onClick={() => respond(message)}
          >
            <ReplyIcon />
          </Button>
          {message.context?.status !== 'item_reference' && (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label="在话题中回复"
              tooltip="在话题中回复"
              onClick={() => workspaceReply(message)}
            >
              <MessageSquareReply />
            </Button>
          )}
        </>
      }
      header={
        <>
          <span className="text-foreground truncate font-medium">{user ? '你' : message.context?.name || profile.name}</span>
          <time title={new Date(message.createdAt).toLocaleString()}>
            {new Date(message.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}
          </time>
          {linked?.conversation.status && (
            <span className="text-foreground shrink-0 font-medium">
              {botTaskState[linked.conversation.status] ?? linked.conversation.status}
            </span>
          )}
          {message.role === 'attention' && (
            <Badge>{message.context?.answered ? '已处理' : message.context?.status === 'expired' ? '已失效' : '处理请求'}</Badge>
          )}
        </>
      }
    >
      {!(message.card && message.body === message.card.spec.title && !message.activity && !message.quote) && (
        <Bubble user={user} error={message.role === 'error'}>
          {reference ? (
            <ItemReference key={reference} id={reference} open={open} />
          ) : (
            <MessageBody message={message} path={conversation.scope.workspacePath} open={open} />
          )}
          {message.context?.plugin && <PluginResult result={message.context.plugin} />}
          {message.context?.status === 'dingtalk_todos' && <DingTalkTodos />}
          {linked && <DispatchUpdate topic={linked} open={open} />}
        </Bubble>
      )}
      {message.role === 'error' && canRetry && message.context?.retry && !message.context.retry.used && (
        <RetryMessage topic={conversation.id} seq={message.seq} retry={message.context.retry} />
      )}
      {message.card && (
        <ActionCard
          key={message.card.revision}
          card={message.card}
          seq={message.seq}
          topicId={conversation.id}
          scope={conversation.scope}
        />
      )}
      {message.role === 'report' && message.context?.profileId && (
        <div className="flex max-w-full flex-wrap items-center gap-1.5 text-xs">
          {message.context.wants && !message.context.answered && (
            <span className="text-muted-foreground min-w-0 wrap-anywhere">等你回复 · {message.context.wants}</span>
          )}
          <Button size="xs" variant="ghost-muted" onClick={() => respond(message)}>
            <ReplyIcon />
            回复结果
          </Button>
        </div>
      )}
      {message.link && (
        <Button size="toolbar" variant="outline" onClick={() => open(message.link)}>
          查看派单话题
          <ArrowUpRight />
        </Button>
      )}
    </Message>
  );
});
function ThreadHistory({
  topic,
  profile,
  open,
  edit,
  respond,
  workspaceReply,
  focus,
}: {
  focus?: BotFocus | undefined;
  respond: (m: BotMessage) => void;
  workspaceReply: (m: BotMessage) => void;
  topic: BotTopic;
  profile: BotProfile;
  open: (id: string, kind?: string) => void;
  edit: (plan: BotPlan, origin?: BotConversation) => void;
}) {
  const BotService = useService();
  const [page, setPage] = useState<MessagePage>(topic);
  const history = refreshHistory(page, topic);
  if (history !== page) setPage(history);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const { conversation, plan, tasks } = topic;
  const rows = history.messages;
  const { scrollToMessage } = useMessageScroller();
  // Two clicks on the same inbox row are two independent navigation events.
  const [request, setRequest] = useState(focus);
  const [destination, navigate] = useState<BotFocus | undefined>(focus);
  const locate = useCallback((seq: number) => navigate({ seq }), []);
  const find = destination?.seq;
  const replyAfterNavigation = useEffectEvent((seq: number) => {
    if (!destination?.reply) return;
    const report = rows.find((message) => message.seq === seq && message.role === 'report' && message.context?.profileId);
    if (report && !profile.disabled) respond(report);
    else fail('原执行者暂时不可用，请检查助手配置。');
  });
  const [highlight, mark] = useState(0);
  if (focus !== request) {
    setRequest(focus);
    navigate(focus);
  }
  useEffect(() => {
    if (!highlight) return;
    const handle = window.setTimeout(() => mark(0), 2200);
    return () => clearTimeout(handle);
  }, [highlight]);
  const first = rows[0]?.seq;
  const id = conversation.id;
  useEffect(() => {
    if (!find || !first) return;
    if (find < first && history.more) {
      const controller = new AbortController();
      const { signal } = controller;
      void BotService.readTopic
        .with({ signal })(id, first)
        .then((result) => {
          if (signal.aborted) return;
          if (!result.messages.length) {
            navigate(undefined);
            fail('未找到引用的消息。');
            return;
          }
          setPage((current) => prependHistory(current, first, result));
        })
        .catch((e) => {
          if (!signal.aborted) {
            fail(botError(e));
            navigate(undefined);
          }
        });
      return () => controller.abort();
    }
    // Wait for initial auto-scroll and the prepend anchor to settle first.
    let handle = requestAnimationFrame(() => {
      handle = requestAnimationFrame(() => {
        if (scrollToMessage(String(find), { align: 'center' })) {
          mark(find);
          fail('');
          replyAfterNavigation(find);
        } else fail('未找到引用的消息。');
        navigate(undefined);
      });
    });
    return () => cancelAnimationFrame(handle);
  }, [find, first, id, history.more, scrollToMessage]);
  const lastUser = rows.reduce((last, m) => (m.role === 'user' ? m.seq : last), 0);
  const latestItem = rows
    .filter(
      (m) =>
        m.role === 'bot' &&
        m.quote?.mentions?.length === 1 &&
        m.quote.mentions[0]?.kind === 'item' &&
        (m.context?.status === 'item_reference' ||
          (!m.context?.status && !m.link && !m.card && m.quote.body === '@' + m.quote.mentions[0].label)),
    )
    .at(-1);
  const lastLink = conversation.kind === 'dm' ? rows.filter((row) => row.link).at(-1) : undefined;
  const target = lastLink?.link ?? '';
  const version = useBotVersion();
  const latestStart = topic.messages[0]?.seq ?? 0;
  const mutable = rows
    .filter(
      (row) =>
        row.seq < latestStart &&
        (row.card?.state === 'open' ||
          row.card?.spec.kind === 'collect' ||
          row.context?.status === 'waiting' ||
          (row.context?.wants && !row.context.answered)),
    )
    .map((row) => row.seq)
    .join(',');
  useEffect(() => {
    if (!mutable) return;
    const controller = new AbortController();
    const { signal } = controller;
    const seqs = mutable.split(',').map(Number);
    async function refresh() {
      for (let start = 0; start < seqs.length; start += 64) {
        const states = await BotService.readMessageStates.with({ signal })(id, seqs.slice(start, start + 64));
        if (signal.aborted) return;
        setPage((current) => updateBotStates(current, states));
      }
    }
    void refresh().catch((e) => {
      if (!signal.aborted) fail(botError(e));
    });
    return () => controller.abort();
  }, [mutable, id, version]);
  const readLinked = useCallback((signal: AbortSignal) => BotService.readTopic.with({ signal })(target, 0), [target]);
  const { value: linked } = useScopedRead(!!target, readLinked, version, target);
  async function previous() {
    if (busy) return;
    wait(true);
    fail('');
    try {
      const before = rows[0]!.seq;
      const result = await BotService.readTopic(conversation.id, before);
      setPage((current) => prependHistory(current, before, result));
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  const original = tasks.filter((t) => !t.scheduled && !t.originSeq);
  const complete = conversation.status === 'completed' && original.length > 0 && original.every((t) => t.status === 'completed');
  return (
    <LocateBotMessage value={locate}>
      {!!error && (
        <MessageItem messageId="locate-error">
          <Marker>
            <span className="text-destructive" role="alert">
              {error}
            </span>
          </Marker>
        </MessageItem>
      )}
      {history.more && !!rows.length && (
        <MessageItem messageId="older">
          <Marker>
            <Button size="xs" variant="ghost-muted" disabled={busy || !!find} onClick={() => void previous()}>
              {find ? '正在定位消息…' : '加载更早的消息'}
            </Button>
          </Marker>
        </MessageItem>
      )}
      {plan && conversation.status !== 'draft' && (
        <MessageItem messageId="snapshot">
          <Collapsible>
            <CollapsibleTrigger className="text-muted-foreground cursor-pointer text-xs">执行计划 · {plan.steps.length} 项任务</CollapsibleTrigger>
            <PlanCard plan={plan} topic={topic} edit={() => edit(plan)} />
          </Collapsible>
        </MessageItem>
      )}
      {rows.map((m) => (
        <MessageItem
          className="data-[located=true]:ring-foreground/25 min-w-0 shrink-0 rounded-xl transition-colors select-text data-[located=true]:bg-(--work-active) data-[located=true]:ring-2"
          data-located={highlight === m.seq || undefined}
          messageId={String(m.seq)}
          key={m.seq}
        >
          <MessageRow
            canRetry={m.seq > lastUser && !profile.disabled}
            respond={respond}
            workspaceReply={workspaceReply}
            message={m}
            showItem={m === latestItem}
            profile={profile}
            conversation={conversation}
            open={open}
            linked={m.seq === lastLink?.seq ? linked : undefined}
          />
          {m.seq === lastLink?.seq && linked?.plan && linked.conversation.status === 'draft' && (
            <div className="mt-3">
              <PlanCard plan={linked.plan} topic={linked} edit={() => linked.plan && edit(linked.plan, linked.conversation)} />
            </div>
          )}
          {m.seq === lastLink?.seq &&
            linked &&
            (linked.schedule ||
              (linked.plan?.scheduleRequested && !linked.scheduleDismissed && linked.conversation.status === 'completed')) && (
              <div className="mt-3.5">
                <ScheduleCard topic={linked} key={linked.schedule?.revision ?? 0} />
              </div>
            )}
        </MessageItem>
      ))}
      {plan && /钉钉.*待办|dws todo/i.test(plan.goal) && (
        <MessageItem messageId="dingtalk">
          <DingTalkTodos key={id} />
        </MessageItem>
      )}
      {plan && conversation.status === 'draft' && (
        <MessageItem messageId="plan">
          <PlanCard topic={topic} plan={plan} edit={() => edit(plan)} />
        </MessageItem>
      )}
      {tasks.length > 0 && (
        <MessageItem messageId="runs">
          <TaskHistory tasks={tasks} more={!!topic.moreTasks} />
        </MessageItem>
      )}
      {!!topic.followUps?.length && (
        <MessageItem messageId="follow">
          <FollowPlans topic={topic} />
        </MessageItem>
      )}
      {(topic.schedule || complete) && (
        <MessageItem messageId="schedule">
          <ScheduleCard topic={topic} key={String(topic.scheduleDismissed) + '/' + (topic.schedule?.revision ?? 0)} />
        </MessageItem>
      )}
    </LocateBotMessage>
  );
}
export default function Thread({
  conversation,
  profiles,
  conversations,
  reviewPlans,
  profile,
  open,
  configure,
  remove,
  workspaceReply,
  back,
  summary,
  focus,
}: {
  focus?: BotFocus | undefined;
  summary?: string | undefined;
  conversation: BotConversation;
  profiles: BotProfile[];
  conversations: BotConversation[];
  reviewPlans: boolean;
  profile: BotProfile;
  open: (id: string, kind?: string) => void;
  configure: () => void;
  remove: () => void;
  workspaceReply: (m: BotMessage) => void;
  back: () => void;
}) {
  const BotService = useService();
  const { id, scope, kind } = conversation;
  const {work} = useRuntime();
  const {
    shell: { workspace, sessionHistory, sessionIdentities },
    actions,
  } = useShellFields('workspace', 'sessionHistory', 'sessionIdentities');
  const { archived } = useSessionArchive();
  const { width, appearanceStyle } = useChatAppearance();
  const sessions = useMemo(
    () => mentionSessions(sessionHistory, sessionIdentities, archived, workspace.recent),
    [sessionHistory, sessionIdentities, archived, workspace.recent],
  );
  const catalog = useContext(WorktreeCatalogContext);
  const destination =
    kind === 'topic'
      ? scope
      : {
          workspacePath: workspace.path,
          projectPath: catalog?.byPath.get(workspace.path)?.repository.path || workspace.path,
          branch: workspace.path ? workspace.branch : '',
          identity: '',
        };
  const version = useBotVersion();
  const read = useCallback((signal: AbortSignal) => BotService.readTopic.with({ signal })(id, 0), [id]);
  const { value: topic, error, loading } = useScopedRead(!!conversation.updatedAt || kind === 'topic', read, version, id);
  const [draft, setDraft] = useState<BotDraft>(() => drafts.get(id) ?? ((work.pageState?.get() as {messageDrafts?:Record<string,BotDraft>}|null)?.messageDrafts?.[id]) ?? { body: '', mentions: [] });
  const text = draft.body;
  const [failure, fail] = useState('');
  const [clarify, showChoices] = useState(false);
  const duplicate = clarify ? ambiguousConversation(draft, sessions) : undefined;
  const openLink = useCallback(
    (target: string, kind?: string) => {
      if (kind !== 'conversation') return open(target);
      const session = sessions.get(target);
      if (!session) {
        fail('原对话已归档，或不在当前已添加的项目中。');
        return;
      }
      actions.closeMessages();
      void actions.openSessionRecord(session.record).catch((e) => actions.notifyToast(botError(e)));
    },
    [open, sessions, actions],
  );
  const [editor, setEditor] = useState<{ plan: BotPlan; origin: BotConversation }>();
  const edit = useCallback(
    (plan: BotPlan, origin?: BotConversation) => {
      setEditor({ plan, origin: origin ?? conversation });
    },
    [conversation, setEditor],
  );
  const [cardEditor, createCard] = useState(false);
  const [followEditor, follow] = useState(false);
  const [target, setTarget] = useState<BotMessage | undefined>(() => replyTargets.get(id));
  const replyTo = useCallback(
    (value: BotMessage | undefined) => {
      if (value) replyTargets.set(id, value);
      else replyTargets.delete(id);
      setTarget(value);
    },
    [id],
  );
  const input = useRef<HTMLTextAreaElement>(null);
  const respond = useCallback(
    (message: BotMessage) => {
      replyTo(message);
      input.current?.focus();
    },
    [replyTo],
  );
  const header = useRef<HTMLElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    if (replyTargets.has(id)) input.current?.focus();
  }, [id]);
  const pending = sending.get(id);
  const progress = topic?.replying;
  const parent = progress ? topic.messages.find((row) => row.seq === progress.quoteSeq) : undefined;
  const busy = !!(pending || progress);
  const alreadyReplied = parent && topic?.messages.some((row) => row.quote?.seq === parent.seq);
  const latest = topic?.messages.at(-1)?.seq;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    const target = header.current;
    if (!target || !latest || !conversation.unread || document.hidden) return;
    // The message container can switch between list and split view without
    // a React render. Mark read only after the thread has actually appeared.
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || !target.getClientRects().length || document.hidden) return;
      observer.disconnect();
      void BotService.markRead(id, latest)
        .then(refreshBots)
        .catch(() => {});
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [id, latest, conversation.unread, version]);
  const change = (value: string | BotDraft) => {
    const next = typeof value === 'string' ? { body: value, mentions: [] } : value;
    setDraft(next);
    showChoices(false);
    if (next.body) drafts.set(id, next);
    else drafts.delete(id);
    const memory=work.pageState?.get() as Record<string,JSONValue>|null;
    work.pageState?.set({...memory,messageDrafts:{...memory?.messageDrafts as Record<string,JSONValue>,[id]:next as unknown as JSONValue}});
  };
  async function send(asText = false) {
    if (sending.has(id) || progress || !text.trim() || profile.disabled) return;
    if (!asText && !target && ambiguousConversation(draft, sessions)) {
      showChoices(true);
      return;
    }
    const { body, mentions } = trimBotDraft(withNamedProfiles(draft, profiles));
    let excerpts;
    try {
      excerpts = sessionExcerpts(mentions, sessions);
    } catch (e) {
      fail(botError(e));
      return;
    }
    sending.set(id, { seq: 0, body, mentions, createdAt: Date.now() });
    replyTo(undefined);
    change('');
    fail('');
    refreshBots();
    try {
      // The persisted reply carries a topic link. A late response must never
      // move the reader, including to a draft that still needs a workspace.
      await BotService.sendMessage({
        profileId: profile.id,
        topicId: kind === 'topic' ? id : '',
        scope: destination,
        body,
        mentions,
        sessions: excerpts,
        requestId: crypto.randomUUID(),
        ...(target ? { replyTo: target.seq } : {}),
      });
    } catch (e) {
      if (!drafts.has(id) && !replyTargets.has(id)) {
        change(draft);
        replyTo(target);
      }
      fail(botError(e));
    } finally {
      sending.delete(id);
      refreshBots();
    }
  }
  const empty = !topic?.messages.length && !loading && !error;
  const subtitle =
    kind === 'topic'
      ? profile.name + ' · ' + (botTaskState[conversation.status] || conversation.status)
      : profile.model || '未配置模型';
  return (
    <>
      <header
        ref={header}
        data-rail-page-header=""
        className="order-first flex h-(--app-header-height) min-w-0 shrink-0 items-center gap-1 pr-(--bot-header-end) pl-3 select-none [--app-region:drag] @max-[40rem]/messages:h-11 @max-[40rem]/messages:pl-2 @max-[40rem]/messages:[--app-region:no-drag] [&_button]:[--app-region:no-drag]"
      >
        <Button
          variant="ghost-muted"
          size="icon-toolbar"
          className="@min-[40rem]/messages:hidden"
          aria-label="返回消息列表"
          onClick={back}
        >
          <ChevronLeft />
        </Button>
        <span className="flex size-6 shrink-0 items-center justify-center text-base">
          <AssistantAvatar profile={profile} />
        </span>
        <div className="flex min-w-0 flex-1 items-center gap-2 @max-[40rem]/messages:flex-col @max-[40rem]/messages:items-start @max-[40rem]/messages:gap-0">
          <h2
            className="max-w-full min-w-0 truncate text-[13px] font-semibold @min-[40rem]/messages:max-w-2/3 @min-[40rem]/messages:shrink-0"
            title={conversation.title}
          >
            {conversation.title}
          </h2>
          <span title={subtitle} className="text-muted-foreground max-w-full min-w-0 truncate text-[11px]">
            {subtitle}
          </span>
        </div>
        {kind === 'topic' &&
          topic?.plan &&
          scope.identity &&
          !profile.disabled &&
          !['draft', 'declined'].includes(conversation.status) && (
            <Button size="toolbar" variant="ghost-muted" aria-label="定时跟进" title="定时跟进" onClick={() => follow(true)}>
              <CalendarClock />
              <span className="@max-[48rem]/messages:hidden">定时跟进</span>
            </Button>
          )}
        <ConversationMenu edit={configure} remove={remove} />
      </header>
      <div
        data-bot-thread=""
        data-native-chat-width={width}
        style={appearanceStyle}
        className={cn(
          pageSurface,
          'native-chat-appearance bg-chat-canvas border-sidebar-border group-data-[docked=true]/messages:rounded-r-none group-data-[docked=true]/messages:border-r-0',
        )}
      >
        {summary && (
          <Collapsible open className="mx-4 mt-2 rounded-lg bg-(--work-field) px-3 py-2 text-xs leading-5 wrap-anywhere">
            <CollapsibleTrigger className="cursor-pointer font-medium">收件箱 · AI 要点</CollapsibleTrigger>
            {summary}
          </Collapsible>
        )}
        {empty && !busy ? (
          <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-auto px-6 py-5 text-center">
            <span className="flex size-14 shrink-0 items-center justify-center text-3xl">
              <AssistantAvatar profile={profile} />
            </span>
            <h3 className="text-base font-semibold">{profile.name}</h3>
            <p className="text-muted-foreground max-w-sm text-sm leading-6 wrap-anywhere">{profile.role}</p>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              <Button
                variant="outline"
                size="toolbar"
                onClick={() => {
                  change('检查当前项目的主要模块和技术栈，整理一份简介。');
                  input.current?.focus();
                }}
              >
                <Sparkles />
                了解项目
              </Button>
              <Button
                variant="outline"
                size="toolbar"
                onClick={() => {
                  change(example);
                  input.current?.focus();
                }}
              >
                <CalendarClock />
                Hacker News 与 GitHub 简报
              </Button>
            </div>
          </div>
        ) : loading && !topic && !busy ? (
          <div className="text-muted-foreground m-auto text-xs" role="status">
            正在读取消息…
          </div>
        ) : (
          <MessageList label="消息记录">
            {topic && (
              <ThreadHistory
                topic={topic}
                profile={profile}
                open={openLink}
                edit={edit}
                focus={focus}
                workspaceReply={workspaceReply}
                respond={respond}
              />
            )}
            {busy && !alreadyReplied && (
              <MessageItem messageId="reply">
                <Message
                  avatar={<AssistantAvatar profile={profile} />}
                  header={
                    <>
                      <span className="text-foreground truncate font-medium">{profile.name}</span>
                      <span role="status" className="text-foreground shrink-0 font-medium">
                        正在回复
                      </span>
                    </>
                  }
                >
                  <Bubble user={false} error={false}>
                    {(parent || pending) && <ReplyQuote quote={(parent ?? pending)!} />}
                    <Progress pending activity={progress} />
                  </Bubble>
                </Message>
              </MessageItem>
            )}
          </MessageList>
        )}
        <footer className="mx-auto w-full max-w-[calc(var(--chat-content-max-width)+var(--spacing)*6)] shrink-0 px-3 pt-2 pb-3 sm:max-w-[calc(var(--chat-content-max-width)+var(--spacing)*8)] sm:px-4">
          {(failure || error) && (
            <p role="alert" className="text-destructive mb-2 text-xs wrap-anywhere">
              {failure || error}{' '}
              <Button variant="outline" size="xs" onClick={refreshBots}>
                刷新
              </Button>
            </p>
          )}
          {duplicate && (
            <section
              className="mb-2 flex max-h-56 flex-col gap-2 overflow-y-auto rounded-xl border border-(--work-divider) p-3 text-xs"
              aria-label="选择同名对话"
            >
              <strong className="wrap-anywhere">有多个「{duplicate.name}」，要引用哪一个？</strong>
              <p className="text-muted-foreground">选择后再发送，将附上该对话最近 4 条消息的摘录。</p>
              {duplicate.options.map((option) => (
                <Button
                  key={option.id}
                  size="xs"
                  variant="outline"
                  className="w-full justify-start"
                  onClick={() => {
                    try {
                      change(bindConversation(draft, sessions, duplicate.start, option.id));
                      input.current?.focus();
                    } catch (e) {
                      fail(botError(e));
                    }
                  }}
                >
                  <span className="min-w-0 flex-1 truncate text-left">
                    {option.project} · {option.agent}
                  </span>
                  <span className="text-muted-foreground">
                    {new Date(option.updatedAt).toLocaleDateString()} · {option.id.slice(-6)}
                  </span>
                </Button>
              ))}
              <div className="flex flex-wrap justify-end gap-1">
                <Button size="xs" variant="ghost-muted" onClick={() => showChoices(false)}>
                  继续编辑
                </Button>
                <Button size="xs" variant="ghost-muted" onClick={() => void send(true)}>
                  未选引用按文字发送
                </Button>
              </div>
            </section>
          )}
          {target && (
            <div
              role="group"
              aria-label="正在回复的消息"
              className="mb-1.5 flex min-w-0 items-center gap-2 rounded-lg bg-(--work-field) px-2.5 py-1.5 text-xs"
            >
              <ReplyIcon className="size-3.5 shrink-0" />
              <strong className="shrink-0">回复 {target.role === 'user' ? '你' : target.context?.name || profile.name}</strong>
              <span className="text-muted-foreground truncate">{target.body.replaceAll('**', '')}</span>
              <Button
                className="ml-auto"
                size="icon-xs"
                variant="ghost-muted"
                aria-label="取消回复"
                onClick={() => replyTo(undefined)}
              >
                <X />
              </Button>
            </div>
          )}
          {profile.disabled ? (
            <div className="text-muted-foreground flex items-center justify-center gap-2 py-3 text-xs">
              该助手已停用
              <Button size="xs" variant="outline" onClick={configure}>
                编辑并启用
              </Button>
            </div>
          ) : (
            <MessageInput
              input={input}
              draft={draft}
              change={change}
              profiles={profiles}
              conversations={conversations}
              sessions={sessions}
              customize={() => edit(newBotPlan(profile, text.trim()))}
              createCard={() => createCard(true)}
              send={() => void send()}
              placeholder={
                target
                  ? '回复这条消息…'
                  : kind === 'topic'
                    ? '在话题中追问，或打开任务窗格追加要求…'
                    : '输入消息，@助手、事项或对话…'
              }
            >
              <Button
                size="icon-sm"
                variant="composer-primary"
                className="ml-auto rounded-full"
                aria-label="发送消息"
                disabled={busy || !text.trim()}
                onClick={() => void send()}
              >
                <ArrowUp />
              </Button>
            </MessageInput>
          )}
          <p className="text-muted-foreground mt-2 text-center text-[11px]">
            问答直接回复 · {reviewPlans ? '派单前先确认' : '任务自动执行'}，默认只读 · 定时另行确认
          </p>
        </footer>
      </div>
      {cardEditor && <CardEditor topic={id} close={() => createCard(false)} />}
      {followEditor && topic && <FollowEditor topic={topic} profile={profile} close={() => follow(false)} />}
      {editor && (
        <PlanEditor
          plan={editor.plan}
          origin={editor.origin.id}
          scope={editor.origin.kind === 'topic' ? editor.origin.scope : destination}
          profiles={profiles}
          close={() => setEditor(undefined)}
          saved={(result) => {
            if (!alive.current) return;
            if (!editor.plan.topicId) change('');
            setEditor(undefined);
            fail(result.problem ?? '');
          }}
        />
      )}
    </>
  );
}
