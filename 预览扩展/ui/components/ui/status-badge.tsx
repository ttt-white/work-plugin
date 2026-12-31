import type { ComponentProps, ReactNode } from 'react';
import { Badge } from './badge';
import { cn } from './class-names';

const tones = {
  neutral: 'bg-muted text-muted-foreground',
  success: 'bg-status-success/10 text-status-success',
  warning: 'bg-status-warning/10 text-status-warning-text',
  danger: 'bg-destructive/10 text-destructive dark:bg-destructive/20',
  active: 'bg-accent text-accent-foreground',
};

export type StatusTone = keyof typeof tones;
type StatusBadgeProps = Omit<ComponentProps<'span'>, 'children'> & {
  label: string;
  tone?: StatusTone;
  icon?: ReactNode;
};

/** Keep domain status names in the caller; color always has a visible text equivalent. */
export function StatusBadge({ label, tone = 'neutral', icon, className, ...props }: StatusBadgeProps) {
  return (
    <Badge
      variant="secondary"
      data-status-tone={tone}
      className={cn('min-w-0 shrink gap-1 rounded-md px-1.5 font-medium', tones[tone], className)}
      {...props}
    >
      {icon && <span aria-hidden="true" className="inline-flex size-3 shrink-0 items-center justify-center [&>svg]:size-3">{icon}</span>}
      <span className="min-w-0 wrap-anywhere">{label || '未知'}</span>
    </Badge>
  );
}
