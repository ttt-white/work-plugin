import { cn } from '@/lib/class-names';
import { MessageScroller } from '@shadcn/react/message-scroller';
import { ArrowDown } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Button } from './button';

export function MessageList({ children, label, compact = false }: { children: ReactNode; label: string; compact?: boolean }) {
  // Opening a disclosure grows the log just like an incoming message. Let the
  // reader keep their place until they return to the end of the transcript.
  const viewport = useRef<HTMLDivElement>(null);
  const [reading, setReading] = useState(false);
  const [showJump, setShowJump] = useState(false);
  const jumpClass = 'absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full shadow-sm data-[active=false]:hidden';
  function resumeAtEnd() {
    const el = viewport.current;
    if (!el) return;
    const away = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
    setShowJump(away);
    if (!away) setReading(false);
  }
  function pauseFollowing() {
    setReading(true);
    // Short disclosures may fit without firing a scroll event.
    requestAnimationFrame(resumeAtEnd);
  }
  return (
    <MessageScroller.Provider autoScroll={!reading} defaultScrollPosition="end">
      <MessageScroller.Root className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <MessageScroller.Viewport
          ref={viewport}
          aria-label={label}
          preserveScrollOnPrepend
          data-message-viewport=""
          onClickCapture={(event) => {
            if (event.target instanceof Element && event.target.closest('summary, [data-reply-toggle]')) {
              pauseFollowing();
            }
          }}
          onFocusCapture={(event) => {
            if (event.target.closest('[data-reply-preview]')) pauseFollowing();
          }}
          onWheel={pauseFollowing}
          onTouchMove={pauseFollowing}
          onKeyDown={(event) => {
            if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) pauseFollowing();
          }}
          onScroll={reading ? resumeAtEnd : undefined}
          className="scrollbar-sleek size-full min-h-0 min-w-0 overflow-y-auto overscroll-contain data-pending-scroll:invisible"
        >
          <MessageScroller.Content
            className={cn(
              'mx-auto flex h-max min-h-full w-full max-w-full min-w-0 flex-col',
              compact ? 'gap-2 px-3 py-2' : 'native-chat-transcript-inset gap-3.5 py-6',
            )}
          >
            {children}
          </MessageScroller.Content>
        </MessageScroller.Viewport>
        {reading ? (
          <Button
            aria-label="跳到最新消息"
            size="icon-toolbar"
            variant="outline"
            className={jumpClass}
            data-active={showJump}
            onClick={() => {
              const el = viewport.current;
              if (el) el.scrollTop = el.scrollHeight;
              setShowJump(false);
              setReading(false);
            }}
          >
            <ArrowDown />
          </Button>
        ) : (
          <MessageScroller.Button
            aria-label="跳到最新消息"
            direction="end"
            render={<Button size="icon-toolbar" variant="outline" />}
            className={jumpClass}
          >
            <ArrowDown />
          </MessageScroller.Button>
        )}
      </MessageScroller.Root>
    </MessageScroller.Provider>
  );
}
export const MessageItem = MessageScroller.Item;
export function Message({
  avatar,
  header,
  actions,
  children,
}: {
  avatar: ReactNode;
  header: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <article data-slot="message" className="group/message flex w-full max-w-full min-w-0 items-start gap-2.5">
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full text-lg">
        {avatar}
      </span>
      <div className="flex max-w-full min-w-0 flex-1 flex-col items-start gap-1">
        <header data-slot="message-header" className="text-muted-foreground flex w-full min-w-0 items-center gap-2 text-xs">
          {header}
        </header>
        {children}
        {actions && (
          <footer data-bot-message-actions="" className="text-muted-foreground flex shrink-0 items-center gap-0.5">
            {actions}
          </footer>
        )}
      </div>
    </article>
  );
}
export function Bubble({ user, error, children }: { user: boolean; error: boolean; children: ReactNode }) {
  return (
    <div
      data-slot="bubble"
      className={cn(
        'max-w-[min(100%,56rem)] min-w-0 overflow-hidden rounded-[14px] px-3 py-2 text-sm leading-relaxed wrap-anywhere',
        user
          ? 'bg-chat-user-surface border-chat-user-border text-chat-foreground-strong border whitespace-pre-wrap'
          : 'bg-(--work-field)',
        error && 'text-destructive',
      )}
    >
      <div data-slot="bubble-content" className="max-w-full min-w-0">
        {children}
      </div>
    </div>
  );
}
export function Marker({ children }: { children: ReactNode }) {
  return (
    <div data-slot="marker" className="text-muted-foreground flex items-center justify-center gap-2 py-1 text-xs">
      {children}
    </div>
  );
}
