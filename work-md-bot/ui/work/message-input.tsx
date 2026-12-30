import { MentionPopup, MentionList } from '@/components/ui/mention-picker';
import {
  editBotDraft,
  insertMention,
  mentionAt,
  mentionChoices,
  needsMentionSpace,
  withNamedProfiles,
  type BotDraft,
  type BotSessions,
  type MentionChoice,
} from '@/work/lib/bot-mentions';
import { AGENT_NAMES } from '@/work/data';
import { useShellFields } from '@/work/runtime';
import { useVirtualizer } from '@tanstack/react-virtual';
import { AgentIcon } from './shared/AgentIcon';
import { botTaskState } from '@/work/lib/bot-panes';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/class-names';
import type { BotConversation, BotProfile } from '@/contracts';
import {
  AtSign,
  ClipboardList,
  ChevronRight,
  CircleDot,
  CornerDownLeft,
  FilePlus2,
  LayoutGrid,
  ListTodo,
  MessagesSquare,
  Plus,
  Users,
} from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { AssistantAvatar } from './assistant-avatar';
import { DingTalkTodos } from './item-reference';
import { MentionText } from './mention-text';

const textLayout = 'block w-full p-1.5 text-sm whitespace-pre-wrap wrap-break-word [unicode-bidi:plaintext]';

const categories = [
  { label: '全部', icon: LayoutGrid, kind: 'all' },
  { label: '联系人', icon: Users, kind: 'profile' },
  { label: '事项', icon: ListTodo, kind: 'item' },
  { label: '对话', icon: MessagesSquare, kind: 'conversation' },
] as const;

function useMatches(choices: MentionChoice[], query: string) {
  const [converter, setConverter] = useState<typeof import('pinyin-pro').pinyin>();
  const latin = /[a-z]/i.test(query);
  // The dictionary is not needed for the first paint or for Chinese input.
  useEffect(() => {
    if (latin && !converter) void import('pinyin-pro').then(({ pinyin }) => setConverter(() => pinyin)).catch(() => {});
  }, [latin, converter]);
  const index = useMemo(() => {
    const result = new Map<string, string>();
    if (converter && latin) {
      for (const { name } of choices) {
        if (result.has(name)) continue;
        const parts = converter(name, { toneType: 'none', type: 'array' });
        result.set(name, (parts.join('') + '/' + parts.map((s) => s[0]).join('')).replace(/\s/g, '').toLowerCase());
      }
    }
    return result;
  }, [choices, converter, latin]);
  const key = query.toLowerCase();
  return choices.filter(
    (c) =>
      c.name.toLowerCase().replace(/\s/g, '').includes(key) ||
      index.get(c.name)?.includes(key) ||
      (c.agent &&
        [c.searchText, c.detail, AGENT_NAMES[c.agent]].some((value) => value?.toLowerCase().replace(/\s/g, '').includes(key))),
  );
}

export function MessageInput({
  input,
  draft,
  change,
  placeholder,
  profiles,
  conversations,
  sessions,
  customize,
  createCard,
  send,
  children,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
  draft: BotDraft;
  change: (draft: BotDraft) => void;
  placeholder: string;
  profiles: BotProfile[];
  conversations: BotConversation[];
  sessions: BotSessions;
  customize: () => void;
  createCard: () => void;
  send: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const selected = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const selection = useRef<{ start: number; end: number } | undefined>(undefined);
  const highlights = useRef<HTMLDivElement>(null);
  const restoreCaret = useRef<number | null>(null);
  const [todos, showTodos] = useState(false);
  const action = useRef<'mention' | 'task' | 'card' | 'todos' | null>(null);
  const [caret, setCaret] = useState(-1);
  const [category, selectCategory] = useState(0);
  const [index, highlight] = useState(0);
  const target = caret < 0 ? undefined : mentionAt(draft, caret);
  const open = !!target;
  const painted = useMemo(() => withNamedProfiles(draft, profiles), [draft, profiles]);
  const colored = open || painted.mentions.length > 0;
  const { shell, actions } = useShellFields(
    'sessionHistoryDepth',
    'sessionHistoryUpdatedAt',
    'sessionHistoryError',
    'sessionHistoryBusy',
  );
  useEffect(() => {
    if (open && (shell.sessionHistoryDepth !== 1000 || Date.now() - (shell.sessionHistoryUpdatedAt ?? 0) > 30000)) {
      void actions.refreshSessionHistory(1000);
    }
  }, [open, actions, shell.sessionHistoryDepth, shell.sessionHistoryUpdatedAt]);
  const choices = useMemo(
    () => (open ? mentionChoices(profiles, conversations, sessions) : []),
    [open, profiles, conversations, sessions],
  );
  const matches = useMatches(choices, target?.query ?? '');
  const groups = categories.slice(1).flatMap((tab, i) => {
    if (category && category !== i + 1) return [];
    const rows = matches.filter((row) => row.kind === tab.kind);
    if (!rows.length) return [];
    const limit = category ? rows.length : tab.kind === 'conversation' ? 3 : 4;
    return [{ tab, category: i + 1, rows: rows.slice(0, limit), count: rows.length }];
  });
  const items = groups.flatMap((group) => group.rows);
  const active = Math.min(index, items.length - 1);
  const windowed = !!category && items.length > 60;
  const virtual = useVirtualizer({
    enabled: windowed,
    count: items.length,
    getScrollElement: () => list.current,
    estimateSize: () => 32,
    paddingStart: 6,
    paddingEnd: 6,
    initialRect: { width: 448, height: 380 },
    overscan: 6,
    useFlushSync: false,
  });
  const windowRows = virtual.getVirtualItems();
  const start = windowRows[0]?.index ?? 0;
  useEffect(() => {
    const field = input.current;
    if (!field) return;
    // Remember the actual replacement range even when the replacement
    // starts with the same title. Pasted text must not inherit a reference.
    const before = () => {
      selection.current = { start: field.selectionStart, end: field.selectionEnd };
    };
    field.addEventListener('beforeinput', before);
    return () => field.removeEventListener('beforeinput', before);
  }, [input]);
  // A textarea owns composition, selection, undo and clipboard. Match its
  // scroll position and available line width, including non-overlay scrollbars.
  useLayoutEffect(() => {
    const el = input.current;
    const mirror = highlights.current;
    if (!colored || !el || !mirror) return;
    function sync() {
      if (!el || !mirror) return;
      mirror.style.width = el.clientWidth + 'px';
      mirror.scrollTop = el.scrollTop;
      mirror.scrollLeft = el.scrollLeft;
    }
    const resize = new ResizeObserver(sync);
    resize.observe(el);
    el.addEventListener('scroll', sync);
    sync();
    return () => {
      resize.disconnect();
      el.removeEventListener('scroll', sync);
    };
  }, [colored, input]);
  useLayoutEffect(() => {
    const pos = restoreCaret.current;
    if (pos !== null) {
      restoreCaret.current = null;
      input.current?.focus();
      input.current?.setSelectionRange(pos, pos);
    }
  });
  useLayoutEffect(() => {
    if (windowed) virtual.scrollToIndex(active, { align: 'auto' });
    else selected.current?.scrollIntoView({ block: 'nearest' });
  }, [active, category, target?.query, virtual, windowed]);
  function switchTo(next: number) {
    selectCategory(next);
    highlight(0);
  }
  function update(next: BotDraft, pos: number) {
    change(next);
    setCaret(pos);
    if (!open) switchTo(0);
    else highlight(0);
  }
  function pick(choice: MentionChoice) {
    if (!target) return;
    const next = insertMention(draft, target, choice);
    restoreCaret.current = next.caret;
    change(next.draft);
    setCaret(-1);
  }
  function insertAt() {
    const el = input.current;
    if (!el) return;
    el.focus();
    const { selectionStart: start, selectionEnd: end } = el;
    switchTo(0);
    if (start === end && mentionAt(draft, start)) {
      setCaret(start);
      return;
    }
    const head = draft.body.slice(0, start) + (needsMentionSpace(draft.body, start) ? ' @' : '@');
    restoreCaret.current = head.length;
    update(editBotDraft(draft, head + draft.body.slice(end), head.length, { start, end }), head.length);
  }
  return (
    <div className="border-chat-composer-border bg-chat-composer-surface relative rounded-xl border p-1.5">
      {todos && (
        <aside
          className="bg-popover text-popover-foreground border-floating-border shadow-floating absolute bottom-full left-0 z-40 mb-2 max-h-[55dvh] w-[min(26rem,100%)] overflow-y-auto rounded-xl border p-3"
          aria-label="我的钉钉待办"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              showTodos(false);
              input.current?.focus();
            }
          }}
        >
          <div className="flex items-center justify-between text-sm font-medium">
            钉钉待办
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => {
                showTodos(false);
                input.current?.focus();
              }}
            >
              关闭查询
            </Button>
          </div>
          <DingTalkTodos />
        </aside>
      )}
      {target && (
        <MentionPopup
          data-bot-mentions=""
          className="bg-popover border-floating-border text-popover-foreground shadow-floating @container/picker absolute bottom-full left-0 z-50 mb-2 flex max-h-[min(27.5rem,calc(100dvh-15rem))] w-[min(28.75rem,100%)] flex-col overflow-hidden rounded-xl border text-xs"
          onMouseDown={(event) => event.preventDefault()}
        >
          <div role="tablist" aria-label="提及分类" className="flex shrink-0 gap-1 border-b border-(--work-divider) p-1.5">
            {categories.map(({ label, icon: Icon }, i) => (
              <Button
                key={label}
                role="tab"
                tabIndex={-1}
                className="@max-[21rem]/picker:flex-1 @max-[21rem]/picker:px-1"
                size="toolbar"
                variant={category === i ? 'secondary' : 'ghost-muted'}
                aria-selected={category === i}
                onClick={() => switchTo(i)}
              >
                <Icon className="size-3.5 @max-[21rem]/picker:hidden" />
                {label}
              </Button>
            ))}
          </div>
          <MentionList
            ref={list}
            id={id}
            role="listbox"
            aria-label="提及候选"
            className="scrollbar-sleek min-h-0 overflow-y-auto overscroll-contain p-1.5"
          >
            {groups.map((group) => {
              const { tab, count } = group;
              const rows = windowed ? group.rows.slice(start, start + windowRows.length) : group.rows;
              const SectionIcon = tab.icon;
              const contacts = tab.kind === 'profile';
              return (
                <div
                  key={tab.kind}
                  role="group"
                  aria-label={tab.label}
                  style={windowed ? { height: items.length * 32, paddingTop: start * 32 } : undefined}
                >
                  {rows.map((row, i) => {
                    const position = category ? start + i : items.indexOf(row);
                    const current = position === active;
                    const work = contacts && row.id === 'work';
                    const heading = !category && !work && (i === 0 || (contacts && rows[i - 1]?.id === 'work'));
                    return (
                      <div key={row.id}>
                        {heading && (
                          <div className="text-muted-foreground flex h-7 items-center gap-1.5 px-2 text-[11px]">
                            <SectionIcon className="size-3" />
                            {contacts ? '助手' : tab.label}
                            {count > rows.length && (
                              <Button
                                className="ml-auto"
                                variant="ghost-muted"
                                size="inline"
                                tabIndex={-1}
                                onClick={() => switchTo(group.category)}
                              >
                                全部 {count}
                                <ChevronRight />
                              </Button>
                            )}
                          </div>
                        )}
                        <Button variant="plain"
                          id={id + '-' + position}
                          ref={current ? selected : undefined}
                          type="button"
                          role="option"
                          aria-selected={current}
                          aria-label={row.name}
                          title={
                            (row.searchText ?? row.name) +
                            (row.agent
                              ? ' · ' + [AGENT_NAMES[row.agent], row.detail, '引用最近 4 条消息摘要'].filter(Boolean).join(' · ')
                              : row.kind === 'item'
                                ? ' · 引用计划与状态'
                                : ' · ' + row.detail)
                          }
                          tabIndex={-1}
                          className={cn(
                            'flex h-[32px] w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-[13px]',
                            current && 'bg-(--work-active)',
                          )}
                          onMouseMove={(e) => {
                            if (e.movementX || e.movementY) highlight(position);
                          }}
                          onClick={() => pick(row)}
                        >
                          <span
                            aria-hidden
                            data-mention-agent={row.agent}
                            className={cn(
                              'flex size-5.5 shrink-0 items-center justify-center text-base',
                              row.agent && 'bg-muted rounded-md',
                            )}
                          >
                            {row.agent ? (
                              <AgentIcon agent={row.agent} size={14} />
                            ) : row.kind === 'profile' ? (
                              <AssistantAvatar profile={row} />
                            ) : (
                              <CircleDot className="text-muted-foreground size-4" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{row.name}</span>
                          {row.agent && row.detail && (
                            <span className="text-muted-foreground max-w-24 truncate text-[11px]">{row.detail}</span>
                          )}
                          {current ? (
                            <CornerDownLeft className="text-muted-foreground size-3.5" />
                          ) : (
                            !work && (
                              <span className="text-muted-foreground text-[11px]">
                                {contacts ? '助手' : row.kind === 'item' ? botTaskState[row.detail] : ''}
                              </span>
                            )
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {!items.length && (
              <p role="status" className="text-muted-foreground py-6 text-center">
                {category === 3 && shell.sessionHistoryBusy
                  ? '正在读取会话…'
                  : category === 3 && shell.sessionHistoryError
                    ? '读取对话失败，请重新打开提及列表'
                    : target.query
                      ? '没有匹配的内容'
                      : category === 3
                        ? '已添加的项目中暂无未归档对话'
                        : '暂无' + categories[category]?.label}
              </p>
            )}
          </MentionList>
          <div className="text-muted-foreground flex shrink-0 items-center gap-3 border-t border-(--work-divider) px-3 py-2 text-[11px]">
            <span>↑ ↓ 选择</span>
            <span>↵ 插入</span>
            <span>← → 切换分类</span>
            <span className="ml-auto truncate @max-[20rem]/picker:hidden">
              {items[active]?.kind === 'conversation'
                ? '引用最近 4 条消息摘要'
                : items[active]?.kind === 'item'
                  ? '引用计划与状态'
                  : '输入名字或拼音筛选'}
            </span>
          </div>
        </MentionPopup>
      )}
      <div className="relative">
        {colored && (
          <div
            aria-hidden="true"
            ref={highlights}
            dir="auto"
            data-bot-highlights=""
            className={cn(textLayout, 'text-foreground pointer-events-none absolute inset-0 overflow-hidden select-none')}
          >
            <MentionText value={painted} active={target} editing />
            {draft.body.endsWith('\n') && '\u200b'}
          </div>
        )}
        <Textarea
          ref={input}
          aria-label="输入消息"
          aria-autocomplete="list"
          aria-controls={open ? id : undefined}
          aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
          rows={2}
          variant="plain"
          className={cn(
            textLayout,
            'scrollbar-sleek placeholder:text-muted-foreground relative max-h-36 min-h-11 resize-none bg-transparent',
            colored && 'caret-foreground selection:bg-foreground/20 text-transparent',
          )}
          value={draft.body}
          placeholder={placeholder}
          onChange={({ currentTarget: el }) => {
            update(editBotDraft(draft, el.value, el.selectionStart, selection.current), el.selectionStart);
            selection.current = undefined;
          }}
          onSelect={({ currentTarget: el }) => {
            if (open && (caret !== el.selectionStart || caret !== el.selectionEnd)) setCaret(-1);
          }}
          onFocus={() => showTodos(false)}
          onBlur={() => setCaret(-1)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            const { key } = event;
            if (
              open &&
              !event.shiftKey &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              (['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(key) ||
                (key === 'Tab' && active >= 0))
            ) {
              event.preventDefault();
              event.stopPropagation();
              if (key === 'ArrowLeft' || key === 'ArrowRight')
                switchTo((category + (key === 'ArrowLeft' ? -1 : 1) + categories.length) % categories.length);
              else if (key === 'ArrowUp' || key === 'ArrowDown') {
                if (items.length) highlight((active + (key === 'ArrowUp' ? -1 : 1) + items.length) % items.length);
              } else if (key === 'Escape' || active < 0) setCaret(-1);
              else pick(items[active]!);
              return;
            }
            if (key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              send();
            }
          }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="chat-ghost"
              size="icon-toolbar"
              aria-label="添加内容"
              className="pointer-coarse:size-11"
            >
              <Plus className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side="top"
            sideOffset={6}
            onCloseAutoFocus={(event) => {
              const next = action.current;
              action.current = null;
              if (!next) return;
              event.preventDefault();
              if (next === 'todos') {
                showTodos(true);
                return;
              }
              showTodos(false);
              if (next === 'mention') insertAt();
              else if (next === 'card') createCard();
              else customize();
            }}
          >
            <DropdownMenuGroup>
              <DropdownMenuItem
                onSelect={() => {
                  action.current = 'mention';
                }}
              >
                <AtSign />
                提及助手、事项或对话
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  action.current = 'task';
                }}
              >
                <FilePlus2 />
                自定义任务
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  action.current = 'card';
                }}
              >
                <ListTodo />
                新建协作卡片
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  action.current = 'todos';
                }}
              >
                <ClipboardList />
                查询钉钉待办
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {children}
      </div>
    </div>
  );
}
