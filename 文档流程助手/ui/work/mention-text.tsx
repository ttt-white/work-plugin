import { Button } from "@/components/ui/button";
import { conversationLabel, type MentionTarget } from '@/work/lib/bot-mentions';
import { cn } from '@/lib/class-names';
import type { BotMention } from '@/contracts';
import { MessagesSquare } from 'lucide-react';
import type { ReactNode } from 'react';

// The editor, sent bubble and quote use the same ranges. In the editor only
// change paint, never text metrics, so the browser's caret stays aligned.
export function MentionText({
  value,
  active,
  open,
  editing = false,
}: {
  value: { body: string; mentions?: BotMention[] };
  active?: MentionTarget | undefined;
  open?: (id: string, kind: string) => void;
  editing?: boolean;
}) {
  const { body, mentions = [] } = value;
  const parts: ReactNode[] = [];
  let offset = 0;
  function plain(end: number) {
    if (active && active.start >= offset && active.end <= end) {
      parts.push(
        body.slice(offset, active.start),
        <span key="query" data-mention-query="" className="text-primary rounded bg-(--work-active)">
          {body.slice(active.start, active.end)}
        </span>,
      );
      offset = active.end;
    }
    parts.push(body.slice(offset, end));
  }
  for (const { start, id, kind, label } of mentions) {
    const token = '@' + label;
    if (offset > start || !body.startsWith(token, start)) continue;
    plain(start);
    const color = cn('text-primary', editing ? 'rounded bg-(--work-active)' : 'font-semibold');
    const title = kind === 'conversation' && !editing ? conversationLabel(label.replace(/^对话「|」$/g, '')) : '';
    const content = title ? (
      <>
        <MessagesSquare aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{title}</span>
      </>
    ) : (
      token
    );
    const chip =
      title &&
      'inline-flex max-w-full items-center gap-1 rounded-md bg-(--work-active) px-1.5 py-0.5 align-middle text-[13px] leading-4';
    parts.push(
      !open || (kind !== 'item' && (kind !== 'conversation' || !id.includes(':'))) ? (
        <span key={start} data-mention={kind} className={cn(color, open && chip)}>
          {title && !open ? '@对话[' + title + ']' : content}
        </span>
      ) : (
        <Button variant="plain"
          key={start}
          type="button"
          data-mention={kind}
          className={cn(color, chip, 'cursor-pointer text-left hover:underline')}
          aria-label={title ? '打开对话「' + title + '」' : undefined}
          onClick={() => open(id, kind)}
        >
          {content}
        </Button>
      ),
    );
    offset = start + token.length;
  }
  plain(body.length);
  return <>{parts}</>;
}
