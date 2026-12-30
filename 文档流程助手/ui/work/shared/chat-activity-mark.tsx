import { LoaderCircle, MessageCircleQuestion } from 'lucide-react';
import { cn } from '@/lib/class-names';

export function ChatActivityMark({ waiting, className }: { waiting: boolean; className?: string }) {
  return waiting ? (
    <MessageCircleQuestion
      aria-label="等待批准"
      className={cn('size-3 shrink-0 text-status-warning-text', className)}
    />
  ) : (
    <LoaderCircle
      aria-label="工作中"
      className={cn('size-3 shrink-0 animate-spin text-status-warning-text motion-reduce:animate-none', className)}
    />
  );
}
