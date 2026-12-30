// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { cn } from './class-names';

function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="skeleton" className={cn('bg-muted animate-pulse rounded-md', className)} {...props} />;
}

export { Skeleton };
