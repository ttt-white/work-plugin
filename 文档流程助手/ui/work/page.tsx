import { FieldLabel } from "@/components/ui/field";
import { useService } from '../service';
import { ActionPopover } from './shared/action-popover';
import { actionPopoverAnchor, type ActionPopoverAnchor } from '@/work/lib/action-popover';
import { ContextMenu, copyTextToClipboard, type ContextMenuState } from './shared/context-menu';
import { Panel, PanelContent, PanelTitle, PanelDescription, PanelFooter, PanelHeader, PanelBody } from '../panel-layout';
import { WorkspaceChat, type WorkspaceChatTarget } from './workspace-chat';
import { botError } from '@/work/lib/use-bot-feed';
import { useKeyboardBindings } from '@/work/lib/use-keyboard-bindings';
import { botTaskState, type MessagesLocation } from '@/work/lib/bot-panes';
import { refreshBots, useBotVersion } from '@/work/lib/use-bot-feed';
import { useScopedRead } from '@/work/lib/use-scoped-read';
import { useShellFields, useSidebarSize } from '@/work/runtime';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/class-names';
import { type BotConversation, type BotProfile } from '@/contracts';
import { Hash, Plus, Search, X, Pencil, Trash2, Copy, CheckCheck, MessageSquareReply } from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { pageSurface } from './shared/page-layout';
import { ProfileEditor } from './profile-editor';
import { ThreadViews } from './thread-views';
import BotQueue from './queue';
import { AssistantAvatar } from './assistant-avatar';
import { ChatActivityMark } from './shared/chat-activity-mark';
import { AssistantManager } from './assistant-manager';
import type { BotTaskBinding } from '@/contracts';

import { MessagesLayout } from './sidebar';
import { OpenMessageTask } from './task-navigation';
import { retryableLazy } from './shared/retryable-lazy';
const WorkspaceTask = retryableLazy('工作区对话', () => import('./workspace-task'));
const MemoProfileEditor = memo(ProfileEditor);
const emptyProfiles: BotProfile[] = [];
const emptyConversations: BotConversation[] = [];
const filters = [
  ['all', '全部'],
  ['dm', '私信'],
  ['topic', '话题'],
] as const;
function conversationTime(value: number) {
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}
function ConversationRow({
  item,
  selected,
  profile,
  choose,
  contextMenu,
  activity,
}: {
  item: BotConversation;
  selected: boolean;
  profile: BotProfile | undefined;
  choose: () => void;
  contextMenu: (event: MouseEvent) => ContextMenuState;
  activity: 'running' | 'waiting' | undefined;
}) {
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  return (
    <>
      <Button variant="plain"
        type="button"
        onClick={choose}
        onContextMenu={(event) => {
          event.preventDefault();
          setMenu(contextMenu(event));
        }}
        data-conversation={item.id}
        data-assistant-activity={activity}
        aria-current={selected ? 'true' : undefined}
        className={cn(
          'focus-visible:outline-ring flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
          selected ? 'text-foreground bg-(--work-active)' : 'hover:bg-(--work-hover) focus-visible:bg-(--work-hover)',
        )}
      >
        <span className="flex size-6 shrink-0 items-center justify-center text-base">
          {item.kind === 'dm' ? <AssistantAvatar profile={profile} /> : <Hash className="text-muted-foreground size-4.5" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="flex-1 truncate text-[13px] font-medium" title={item.title}>
              {item.title}
            </span>
            {activity && <ChatActivityMark waiting={activity === 'waiting'} />}
            {item.unread > 0 && <Badge aria-label={item.unread + ' 条未读'}>{item.unread > 99 ? '99+' : item.unread}</Badge>}
            {item.updatedAt > 0 && (
              <time
                title={new Date(item.updatedAt).toLocaleString()}
                className="text-muted-foreground shrink-0 text-[11px] tabular-nums"
              >
                {conversationTime(item.updatedAt)}
              </time>
            )}
          </span>
          <span className="text-muted-foreground flex items-center gap-1 text-[11px] leading-4">
            {item.status && <span className="shrink-0">{botTaskState[item.status] || item.status} ·</span>}
            <span className="truncate">{profile?.disabled ? '已停用' : item.preview || profile?.role}</span>
          </span>
        </span>
      </Button>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </>
  );
}
export default function MessagesPage({ route }: { route: MessagesLocation }) {
  const BotService = useService();
  const {
    shell: { workspace, defaultAgent, catalog },
    actions,
  } = useShellFields('workspace', 'defaultAgent', 'catalog');
  const { width: sidebarWidth } = useSidebarSize('left');
  const { aria, labels } = useKeyboardBindings();
  const searchBox = useRef<HTMLInputElement>(null);
  const version = useBotVersion();
  const [jump, setJump] = useState<{ id: string; seq: number; reply: boolean; summary?: string | undefined }>();
  const [query, setQuery] = useState('');
  const [search, filter] = useState('');
  const [tab, selectTab] = useState('all');
  const [topicFilter, setTopicFilter] = useState('all');
  const [pick, setPick] = useState('');
  const [listOnly, showList] = useState<boolean | undefined>(route.topic ? false : undefined);
  const [assistant, edit] = useState<BotProfile>();
  const [chat, setChat] = useState<WorkspaceChatTarget>();
  const [task, setTask] = useState<BotTaskBinding>();
  const closeTask = useCallback(() => setTask(undefined), []);
  const [opening, setOpening] = useState(false);
  const [panelError, setPanelError] = useState('');
  const request = useRef(0);
  const [tasks, setTasks] = useState<BotTaskBinding[]>([]);
  const [deleting, setDeleting] = useState<BotProfile | BotConversation>();
  const [renaming, setRenaming] = useState<BotConversation>();
  const [renameAnchor, setRenameAnchor] = useState<ActionPopoverAnchor>();
  const [title, setTitle] = useState('');
  const [mutating, setMutating] = useState(false);
  const [problem, setProblem] = useState('');
  const read = useCallback((signal: AbortSignal) => BotService.listConversations.with({ signal })(''), []);
  const matches = useCallback((signal: AbortSignal) => BotService.listConversations.with({ signal })(search), [search]);
  // Filtering only changes the list, leaving the active transcript and panels intact.
  const { value: inbox, error, loading } = useScopedRead(true, read, version, 'messages');
  const filtered = useScopedRead(!!search, matches, version, search);
  const profiles = inbox?.profiles ?? emptyProfiles;
  const all = inbox?.conversations ?? emptyConversations;
  const closePanel = useCallback(() => {
    request.current++;
    edit(undefined);
    setChat(undefined);
    setOpening(false);
    setPanelError('');
  }, []);
  const openWorkspace = useCallback(
    async (item: BotConversation, seq?: number) => {
      setTask(undefined);
      const token = ++request.current;
      edit(undefined);
      setChat(undefined);
      setOpening(true);
      setPanelError('');
      try {
        const topic =
          item.kind === 'topic'
            ? await BotService.readTopic(item.id, 0)
            : await BotService.openMessageTopic(item.id, seq!, {
                workspacePath: workspace.path,
                projectPath: workspace.path,
                branch: workspace.branch,
                identity: '',
              });
        if (request.current !== token) return;
        const profile = profiles.find((p) => p.id === topic.conversation.profileId);
        if (!profile) throw new Error('该助手已被删除');
        const target = await actions.openBotWorkspaceChat(topic, profile);
        if (request.current !== token) return;
        if (!target) throw new Error('无法打开话题工作区，请检查项目和分支');
        setChat({
          ...target,
          topicId: topic.conversation.id,
          title: topic.conversation.title,
          path: topic.conversation.scope.workspacePath || workspace.path,
        });
        const latest = topic.messages.at(-1)?.seq;
        if (latest)
          void BotService.markRead(topic.conversation.id, latest)
            .then(refreshBots)
            .catch(() => {});
        refreshBots();
      } catch (error) {
        if (request.current === token) setPanelError(botError(error));
      } finally {
        if (request.current === token) setOpening(false);
      }
    },
    [workspace.path, workspace.branch, profiles, actions],
  );
  const editProfile = useCallback(
    (profile: BotProfile) => {
      closePanel();
      edit(profile);
    },
    [closePanel],
  );
  const requestDelete = useCallback((value: BotProfile | BotConversation) => {
    setProblem('');
    setDeleting(value);
  }, []);
  async function mutateConversation() {
    if (mutating) return;
    setMutating(true);
    setProblem('');
    try {
      if (deleting) {
        if ('kind' in deleting) await BotService.deleteTopic(deleting.id);
        else await BotService.deleteBot(deleting.id, deleting.revision);
        if (deleting.id === chat?.topicId || !('kind' in deleting)) closePanel();
        setDeleting(undefined);
      } else if (renaming) {
        await BotService.renameTopic(renaming.id, title);
        setChat((prev) => (prev?.topicId === renaming.id ? { ...prev, title: title.trim() } : prev));
        setRenaming(undefined);
      }
      refreshBots();
    } catch (error) {
      setProblem(botError(error));
    } finally {
      setMutating(false);
    }
  }
  function conversationMenu(event: MouseEvent, item: BotConversation) {
    event.preventDefault();
    const anchor = actionPopoverAnchor(event.currentTarget instanceof HTMLElement ? event.currentTarget : null);
    const profile = profiles.find((p) => p.id === item.profileId);
    return {
      x: event.clientX,
      y: event.clientY,
      label: item.kind === 'topic' ? '话题菜单' : '助手菜单',
      items: [
        ...(item.kind === 'topic'
          ? [
              { id: 'open', label: '在工作区聊天中打开', icon: <MessageSquareReply />, onSelect: () => void openWorkspace(item) },
              {
                id: 'rename',
                label: '重命名话题',
                icon: <Pencil />,
                onSelect: () => {
                  setProblem('');
                  setTitle(item.title);
                  setRenameAnchor(anchor);
                  setRenaming(item);
                },
              },
            ]
          : profile
            ? [{ id: 'edit', label: '编辑助手', icon: <Pencil />, onSelect: () => editProfile(profile) }]
            : []),
        { id: 'copy', label: '复制名称', icon: <Copy />, onSelect: () => copyTextToClipboard(item.title) },
        {
          id: 'read',
          label: '标为已读',
          icon: <CheckCheck />,
          disabled: !item.unread,
          onSelect: () => {
            void BotService.readTopic(item.id, 0)
              .then((topic) => BotService.markRead(item.id, topic.messages.at(-1)?.seq ?? 0))
              .then(refreshBots)
              .catch((e) => actions.notifyToast(botError(e)));
          },
        },
        { kind: 'separator', id: 'separator' },
        {
          id: 'delete',
          label: item.kind === 'topic' ? '删除话题' : '删除助手',
          icon: <Trash2 />,
          destructive: true,
          onSelect: () => requestDelete(item.kind === 'topic' ? item : profile!),
        },
      ],
    } satisfies ContextMenuState;
  }

  const [hint, showHint] = useState(() => {
    try {
      return localStorage.getItem('work-bot-add-hint') !== 'hidden';
    } catch {
      return true;
    }
  });
  const dismissHint = useCallback(() => {
    showHint(false);
    try {
      localStorage.setItem('work-bot-add-hint', 'hidden');
    } catch {
      /* Window-only dismissal is still useful. */
    }
  }, []);
  const deleteEditedProfile = useCallback(() => {
    if (assistant) requestDelete(assistant);
  }, [assistant, requestDelete]);
  const savedProfile = useCallback(
    (saved: BotProfile) => {
      const created = !assistant?.id;
      closePanel();
      if (created) {
        dismissHint();
        setPick(saved.id);
        selectTab('all');
        setQuery('');
        filter('');
        showList(false);
        actions.openMessages();
      }
    },
    [assistant?.id, closePanel, dismissHint, actions],
  );

  useEffect(() => {
    const timeout = window.setTimeout(() => filter(query.trim()), 150);
    return () => clearTimeout(timeout);
  }, [query]);
  const rows = search ? (filtered.value?.conversations ?? []) : all;
  const selected =
    all.find((row) => row.id === route.topic && row.kind === 'dm') ??
    all.find(
      (row) =>
        row.kind === 'dm' &&
        row.profileId === all.find((target) => target.id === route.topic && target.kind === 'topic')?.profileId,
    ) ??
    all.find((row) => row.kind === 'dm' && row.profileId === pick) ??
    all.find((row) => row.kind === 'dm');
  const profile = profiles.find((p) => p.id === selected?.profileId);
  const parent = profiles.find((p) => p.id === 'work') ??
    profiles[0] ?? {
      id: '',
      name: '',
      avatar: '🧑‍💻',
      role: '',
      agent: defaultAgent,
      model: ((catalog[defaultAgent] ?? []).find((m) => m.default) ?? (catalog[defaultAgent] ?? [])[0])?.value ?? '',
      effort: '',
      disabled: false,
      revision: 0,
    };
  const go = useCallback(
    (id: string, seq = 0, summary?: string, reply = false) => {
      setTask(undefined);
      setJump(seq ? { id, seq, summary, reply } : undefined);
      if (!all.length) return;
      setQuery('');
      filter('');
      setPick('');
      showList(false);
      const target = all.find((row) => row.id === id);
      if (target?.kind === 'topic') {
        void openWorkspace(target);
        return;
      }
      closePanel();
      selectTab((current) => (target?.kind === current ? current : 'all'));
      actions.openMessages({ topic: id });
    },
    [all, openWorkspace, closePanel, actions],
  );
  const back = useCallback(() => showList(true), []);
  const create = () => {
    if (parent)
      editProfile({
        ...parent,
        limitCalls: true,
        delegates: [],
        id: '',
        name: '',
        avatar: '🧑‍💻',
        role: '',
        disabled: false,
        revision: 0,
      });
  };
  const openedRoute = useRef('');
  useEffect(() => {
    const item = all.find((row) => row.id === route.topic && row.kind === 'topic');
    if (!item || openedRoute.current === item.id) return;
    openedRoute.current = item.id;
    void openWorkspace(item);
  });
  useEffect(
    () => () => {
      request.current++;
      openedRoute.current = '';
    },
    [],
  );
  const unreadOnly = tab === 'topic' && topicFilter === 'unread';
  const entries = rows.filter(
    (row) => (row.kind === 'dm' || !row.status) && (tab === 'all' || row.kind === tab) && (!unreadOnly || row.unread > 0),
  );
  const activity = new Map<string, 'running' | 'waiting'>();
  for (const task of tasks) {
    if (task.completedAt || !task.profileId) continue;
    if (task.status === 'waiting') activity.set(task.profileId, 'waiting');
    else if (['running', 'starting', 'pausing', 'stopping'].includes(task.status) && !activity.has(task.profileId))
      activity.set(task.profileId, 'running');
  }
  return (
    <OpenMessageTask value={setTask}>
      <MessagesLayout
        profiles={profiles}
        conversations={all}
        searchBox={searchBox}
        go={go}
        escape={() => (query ? setQuery('') : actions.closeMessages())}
        closePanel={closePanel}
        closeConversation={task ? closeTask : undefined}
        conversation={
          task && (
            <WorkspaceTask
              key={task.ref.runId + ':' + task.ref.taskId}
              task={task}
              close={closeTask}
              onLoadErrorClose={closeTask}
            />
          )
        }
        renderPanel={
          assistant
            ? (controls) => (
                <MemoProfileEditor
                  key={assistant.id || 'new'}
                  original={assistant}
                  profiles={profiles}
                  controls={controls}
                  close={closePanel}
                  remove={deleteEditedProfile}
                  saved={savedProfile}
                />
              )
            : chat
              ? (controls) => <WorkspaceChat target={chat} controls={controls} profiles={profiles} />
              : opening || panelError
                ? (controls) => (
                    <div
                      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-5 text-center text-sm"
                      role={panelError ? 'alert' : 'status'}
                    >
                      {panelError || '正在打开工作区聊天…'}
                      <Button variant="outline" size="sm" onClick={controls.close}>
                        返回消息
                      </Button>
                    </div>
                  )
                : undefined
        }
      >
        {(docked) => {
          // Opening the inspector can leave room for only one column. Keep
          // the thread there unless the reader explicitly returned to the list.
          const list = !selected || (listOnly ?? !docked);
          return (
            <div className="flex min-h-0 min-w-0 flex-1 @max-[40rem]/messages:flex-col">
              <aside
                aria-label="消息列表"
                className={cn(
                  'bg-worktree-sidebar text-worktree-sidebar-foreground flex min-h-0 max-w-[calc(100%-max(360px,168px+var(--bot-header-end)))] shrink-0 flex-col overflow-hidden select-none @max-[40rem]/messages:w-full! @max-[40rem]/messages:max-w-none @max-[40rem]/messages:flex-1',
                  !list && '@max-[40rem]/messages:hidden',
                )}
                style={{ width: sidebarWidth }}
              >
                <Tabs value={tab} onValueChange={selectTab} className="mx-2 my-1 shrink-0 @max-[40rem]/messages:mr-(--bot-header-end)">
                  <TabsList className="grid grid-cols-3 gap-1 rounded-md bg-(--work-field) p-0.5" aria-label="消息分类">
                    {filters.map(([value, label]) => (
                      <TabsTrigger
                        key={value}
                        value={value}
                        className="data-[state=active]:bg-foreground/12 data-[state=active]:text-foreground dark:data-[state=active]:bg-accent data-[state=active]:[box-shadow:0_0_0_1px_var(--work-divider)]!"
                      >
                        {label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
                <div className="app-sidebar-nav">
                  <FieldLabel className="app-sidebar-search focus-within:inset-ring-foreground/20 min-w-0 cursor-text focus-within:inset-ring-1">
                    <Search aria-hidden />
                    <Input
                      ref={searchBox}
                      aria-keyshortcuts={aria.palette}
                      surface="plain"
                      type="search"
                      value={query}
                      placeholder="搜索消息"
                      aria-label="搜索消息"
                      className="text-foreground placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent select-text"
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(event) => {
                        if (event.key !== 'Escape' || !query || event.nativeEvent.isComposing || event.keyCode === 229) return;
                        event.preventDefault();
                        setQuery('');
                      }}
                    />
                    {!query && labels.palette && (
                      <span aria-hidden className="max-w-1/3 truncate text-xs">
                        {labels.palette}
                      </span>
                    )}
                  </FieldLabel>
                </div>
                <div className="app-projects">
                  <header className="app-sidebar-header">
                    <h1 className="app-sidebar-header-title">消息</h1>
                    <div className="app-sidebar-header-actions">
                      <AssistantManager profiles={profiles} edit={editProfile} />
                      <Button variant="plain" className="app-sidebar-icon-btn" tooltip aria-label="新建助手" onClick={create}>
                        <Plus />
                      </Button>
                    </div>
                  </header>
                  <div className="px-1">
                    {tab === 'topic' && (
                      <ToggleGroup
                        type="single"
                        size="xs"
                        spacing={1}
                        value={topicFilter}
                        onValueChange={(value) => {
                          if (value) setTopicFilter(value);
                        }}
                        aria-label="话题筛选"
                      >
                        {(
                          [
                            ['unread', '未读'],
                            ['all', '全部'],
                          ] as const
                        ).map(([value, label]) => (
                          <ToggleGroupItem
                            key={value}
                            value={value}
                            className="text-muted-foreground data-[state=on]:text-foreground text-xs data-[state=on]:bg-transparent data-[state=on]:font-semibold"
                          >
                            {label}
                          </ToggleGroupItem>
                        ))}
                      </ToggleGroup>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {entries.map((row) => (
                      <Fragment key={row.id}>
                        <ConversationRow
                          item={row}
                          selected={row.id === (chat?.topicId ?? selected?.id)}
                          profile={profiles.find((p) => p.id === row.profileId)}
                          activity={row.kind === 'dm' ? activity.get(row.profileId) : undefined}
                          choose={() => go(row.id)}
                          contextMenu={(event) => conversationMenu(event, row)}
                        />
                        {hint &&
                          row.kind === 'dm' &&
                          row.profileId === 'work' &&
                          tab === 'all' &&
                          !query.trim() &&
                          !search &&
                          profiles.length === 1 && (
                            <div
                              data-bot-add-hint=""
                              className="group/hint mb-1 hidden items-start gap-1 px-2 py-1 text-xs @min-[40rem]/messages:flex"
                            >
                              <div className="flex min-w-0 flex-1 flex-col gap-1">
                                <p className="text-muted-foreground leading-5">添加专长助手，输入 @ 即可点名。</p>
                                <Button size="inline" variant="ghost-muted" className="self-start text-xs" onClick={create}>
                                  <Plus />
                                  添加助手
                                </Button>
                              </div>
                              <Button
                                size="icon-xs"
                                className="opacity-0 group-focus-within/hint:opacity-100 group-hover/hint:opacity-100 [@media(hover:none)]:opacity-100"
                                variant="ghost-muted"
                                aria-label="关闭添加助手提示"
                                onClick={dismissHint}
                              >
                                <X />
                              </Button>
                            </div>
                          )}
                      </Fragment>
                    ))}
                    {!loading && !filtered.loading && !filtered.error && inbox && !entries.length && (
                      <p className="text-muted-foreground px-2 py-10 text-center text-xs">
                        {search ? '没有匹配的消息' : unreadOnly ? '暂无未读话题' : tab === 'topic' ? '暂无话题' : '暂无消息'}
                      </p>
                    )}
                    {(error || filtered.error) && (
                      <p role="alert" className="text-destructive p-2 text-xs wrap-anywhere">
                        {error || filtered.error}{' '}
                        <Button size="xs" variant="outline" onClick={refreshBots}>
                          重试
                        </Button>
                      </p>
                    )}
                  </div>
                </div>
              </aside>
              <section
                className={cn(
                  'flex min-h-0 min-w-0 flex-1 flex-col',
                  list && '@max-[40rem]/messages:order-first @max-[40rem]/messages:flex-none',
                )}
              >
                <BotQueue
                  inbox
                  onTasksChange={setTasks}
                  className={list ? '@max-[40rem]/messages:h-(--app-header-height) @max-[40rem]/messages:pr-(--bot-header-end)' : undefined}
                />
                <div className={cn('contents', list && '@max-[40rem]/messages:hidden')}>
                  {selected && profile && inbox ? (
                    <ThreadViews
                      selected={selected.id}
                      profiles={profiles}
                      reviewPlans={!!inbox.reviewPlans}
                      conversations={all}
                      open={go}
                      focus={jump}
                      back={back}
                      configure={editProfile}
                      remove={requestDelete}
                      workspaceReply={openWorkspace}
                      close={actions.closeMessages}
                    />
                  ) : (
                    <div
                      className={cn(
                        pageSurface,
                        'text-muted-foreground items-center justify-center gap-2 p-4 text-sm',
                      )}
                    >
                      {loading ? '正在加载消息…' : error || '请选择一个会话'}
                    </div>
                  )}
                </div>
              </section>
            </div>
          );
        }}
      </MessagesLayout>
      {deleting && (
        <Panel
          open
          onOpenChange={(open) => {
            if (!open && !mutating) {
              setDeleting(undefined);
              setRenaming(undefined);
            }
          }}
        >
          <PanelContent >
            <PanelHeader>
              <PanelTitle>{'kind' in deleting ? '删除话题' : '删除助手'}</PanelTitle>
              <PanelDescription>从消息列表中移除，已有工作区聊天和执行记录会保留。</PanelDescription>
            </PanelHeader>
            <PanelBody>
              <p className="truncate text-sm">{'name' in deleting ? deleting.name : deleting.title}</p>
              {problem && (
                <p role="alert" className="text-destructive text-xs">
                  {problem}
                </p>
              )}
            </PanelBody>
            <PanelFooter>
              <Button
                variant="outline"
                size="sm"
                disabled={mutating}
                onClick={() => {
                  setDeleting(undefined);
                  setRenaming(undefined);
                }}
              >
                取消
              </Button>
              <Button size="sm" disabled={mutating} onClick={() => void mutateConversation()}>
                {mutating ? '处理中…' : '删除'}
              </Button>
            </PanelFooter>
          </PanelContent>
        </Panel>
      )}
      {renaming && (
        <ActionPopover
          anchor={renameAnchor}
          title="重命名话题"
          busy={mutating}
          onClose={() => setRenaming(undefined)}
          onOpenAutoFocus={(event) => {
            const input = event.currentTarget instanceof HTMLElement && event.currentTarget.querySelector('input');
            if (input) {
              event.preventDefault();
              input.focus();
              input.select();
            }
          }}
        >
          <h2 className="text-sm font-semibold">重命名话题</h2>
          <p className="text-muted-foreground">为话题设置一个便于查找的名称。</p>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim()) void mutateConversation();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
            }}
          >
            <Input
              aria-label="话题名称"
              value={title}
              maxLength={160}
              disabled={mutating}
              onChange={(event) => setTitle(event.target.value)}
            />
            {problem && (
              <p role="alert" className="text-destructive">
                {problem}
              </p>
            )}
            <footer className="flex justify-end gap-2">
              <Button type="button" size="sm" variant="outline" disabled={mutating} onClick={() => setRenaming(undefined)}>
                取消
              </Button>
              <Button size="sm" type="submit" disabled={mutating || !title.trim()}>
                {mutating ? '保存中…' : '保存'}
              </Button>
            </footer>
          </form>
        </ActionPopover>
      )}
    </OpenMessageTask>
  );
}
