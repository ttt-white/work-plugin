// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { cn } from './class-names';

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      aria-hidden="true"
      data-slot="skeleton"
      className={cn('bg-muted rounded-md motion-safe:animate-pulse', className)}
      {...props}
    />
  );
}

export { Skeleton };
