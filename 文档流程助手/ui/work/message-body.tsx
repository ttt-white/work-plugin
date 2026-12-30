import { CollapsibleTrigger } from "@/components/ui/collapsible";
import { Collapsible } from "@/components/ui/collapsible";
import { useMessageScroller } from '@shadcn/react/message-scroller';
import { Button } from '@/components/ui/button';
import type { BotMessage, BotQuote, BotReplyActivity } from '@/contracts';
import { Check, ChevronDown, ChevronUp, ChevronRight, Sparkle, CircleAlert } from 'lucide-react';
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { ChatMarkdown } from './shared/markdown';

import { MentionText } from './mention-text';

import { LocateBotMessage } from './message-navigation';

export function ReplyQuote({ quote }: { quote: BotQuote }) {
  const locate = useContext(LocateBotMessage);
  const { scrollToMessage } = useMessageScroller();
  const [missing, notice] = useState(false);
  return (
    <Button variant="plain"
      type="button"
      title="定位到引用的原消息"
      aria-label={'定位引用 · ' + quote.body.slice(0, 40)}
      disabled={!quote.seq}
      onClick={() => {
        if (locate) locate(quote.seq);
        else notice(!scrollToMessage(String(quote.seq), { align: 'center' }));
      }}
      data-bot-quote={quote.seq}
      className="text-muted-foreground mb-2 flex max-w-full min-w-0 cursor-pointer items-center gap-2 border-l-2 border-current/35 pl-2 text-xs leading-[18px]"
    >
      <span className="text-foreground/75 shrink-0 font-medium">{quote.author || '你'}</span>
      <span className="min-w-0 truncate">
        <MentionText value={quote} />
      </span>
      {missing && <span className="shrink-0">请先加载更早的消息</span>}
    </Button>
  );
}

function Counts({ activity }: { activity: BotReplyActivity }) {
  return (
    <div data-bot-counts="" className="text-muted-foreground mt-1 flex flex-wrap gap-x-3 text-[11px] tabular-nums">
      <span>步骤 {activity.total}</span>
      {activity.commands > 0 && <span>命令 {activity.commands}</span>}
      {activity.searches > 0 && <span>搜索 {activity.searches}</span>}
    </div>
  );
}

export function Progress({
  activity,
  pending = false,
  failed = false,
  elapsed = 0,
}: {
  activity?: BotReplyActivity | undefined;
  pending?: boolean;
  failed?: boolean;
  elapsed?: number;
}) {
  const ms = activity?.elapsedMs ?? elapsed;
  const label = pending
    ? activity?.steps?.at(-1) || '正在处理消息…'
    : failed
      ? '处理未完成'
      : '处理了 ' + (ms < 1000 ? '不到 1 秒' : Math.round(ms / 1000) + ' 秒');
  const heading = (
    <>
      {pending ? (
        <Sparkle aria-hidden className="text-foreground size-3.5 shrink-0 fill-current motion-safe:animate-pulse" />
      ) : failed ? (
        <CircleAlert className="size-3.5" />
      ) : (
        <Check className="size-3.5" />
      )}
      <span className={pending ? 'text-foreground truncate text-[13px]' : undefined}>{label}</span>
    </>
  );
  if (!activity?.steps?.length)
    return pending || ms >= 60000 ? (
      <div className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-xs">{heading}</div>
    ) : null;
  return (
    <div data-bot-activity={pending ? 'pending' : 'finished'} className="text-muted-foreground mb-2 text-xs last:mb-0">
      <Collapsible className="group/progress">
        <CollapsibleTrigger className="hover:text-foreground flex w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-sm leading-5 [&::-webkit-details-marker]:hidden">
          {heading}
          <ChevronRight className="size-3.5 shrink-0 group-open/progress:rotate-90" />
        </CollapsibleTrigger>
        <ol
          className="scrollbar-sleek mt-1 max-h-44 list-decimal space-y-1 overflow-y-auto pl-6"
          start={activity.total - activity.steps.length + 1}
        >
          {activity.steps.map((step, index) => (
            <li key={index}>{step}</li>
          ))}
        </ol>
        {!pending && <Counts activity={activity} />}
      </Collapsible>
      {pending && <Counts activity={activity} />}
    </div>
  );
}

export function Reply({ message, path, linked = false }: { message: BotMessage; path: string; linked?: boolean }) {
  const { quote, body, createdAt, role } = message;
  const ref = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const collapseTop = useRef<number | null>(null);
  const [overflows, setLong] = useState(false);
  const measureBody = body.length >= 320 || body.split('\n').length >= 10;
  const long = measureBody && overflows;
  const [expanded, expand] = useState(false);
  const elapsed = quote && role === 'bot' ? createdAt - quote.createdAt : 0;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !measureBody) return;
    const measure = () => {
      const height = el.offsetHeight;
      if (height) setLong(height > 320);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);
    return () => resize.disconnect();
  }, [body, measureBody]);
  useLayoutEffect(() => {
    const top = collapseTop.current;
    collapseTop.current = null;
    const button = toggle.current;
    const viewport = button?.closest<HTMLElement>('[data-message-viewport]');
    if (!expanded && top !== null && button && viewport) {
      // The browser may already have clamped scrollTop when the log shrank.
      viewport.scrollTop += button.getBoundingClientRect().top - top;
    }
  }, [expanded]);
  return (
    <>
      {quote && !linked && <ReplyQuote quote={quote} />}
      <Progress activity={message.activity} elapsed={elapsed} failed={role === 'error'} />
      <div
        className={long && !expanded ? 'max-h-72 overflow-clip mask-b-from-80%' : undefined}
        data-reply-preview={long && !expanded ? '' : undefined}
        onFocusCapture={() => {
          if (long) expand(true);
        }}
      >
        <div ref={ref} className="flow-root max-w-full min-w-0">
          <ChatMarkdown content={body} workspacePath={path} />
        </div>
      </div>
      {long && (
        <Button
          size="inline"
          variant="ghost-muted"
          ref={toggle}
          data-reply-toggle=""
          aria-expanded={expanded}
          onClick={(event) => {
            collapseTop.current = expanded ? event.currentTarget.getBoundingClientRect().top : null;
            expand(!expanded);
          }}
        >
          {expanded ? (
            <>
              收起全文
              <ChevronUp />
            </>
          ) : (
            <>
              展开全文
              <ChevronDown />
            </>
          )}
        </Button>
      )}
    </>
  );
}

export function MessageBody({
  message,
  path,
  open,
}: {
  message: BotMessage;
  path: string;
  open: (id: string, kind?: string) => void;
}) {
  return message.role === 'user' ? (
    <>
      {message.quote && <ReplyQuote quote={message.quote} />}
      <MentionText value={message} open={open} />
    </>
  ) : (
    <Reply message={message} path={path} />
  );
}
