import { cn } from '@/lib/class-names';

export function Progress({
  value,
  className,
  variant = 'default',
  ...props
}: React.ComponentProps<'div'> & { value?: number; variant?: 'default' | 'success' | 'muted' }) {
  return (
    <div
      data-slot="progress"
      data-variant={variant}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className={cn('relative h-2 w-full overflow-hidden rounded-full bg-muted-foreground/15', className)}
      {...props}
    >
      <div
        data-slot="progress-indicator"
        className={cn(
          'h-full rounded-full motion-safe:transition-transform',
          variant === 'success' ? 'bg-status-success' : variant === 'muted' ? 'bg-muted-foreground/60' : 'bg-primary',
        )}
        style={{ transform: `translateX(-${100 - Math.max(0, Math.min(100, value ?? 0))}%)` }}
      />
    </div>
  );
}
