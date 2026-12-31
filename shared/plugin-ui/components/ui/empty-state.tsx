import type { ComponentProps, ReactNode } from 'react';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './empty';
import { cn } from './class-names';

const densities = {
  compact: 'px-4 py-6',
  default: 'px-5 py-8',
  comfortable: 'px-5 py-10',
};

type EmptyStateProps = Omit<ComponentProps<typeof Empty>, 'title' | 'children'> & {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  density?: keyof typeof densities;
};

/** Shared empty content; pages and panels choose their surrounding layout. */
export function EmptyState({ icon, title, description, action, density = 'default', className, ...props }: EmptyStateProps) {
  return (
    <Empty data-empty-state="" data-density={density} className={cn('flex-none gap-3', densities[density], className)} {...props}>
      <EmptyHeader className="min-w-0">
        {icon && <EmptyMedia variant="icon" aria-hidden="true" className="mb-0 text-muted-foreground">{icon}</EmptyMedia>}
        <EmptyTitle className="max-w-full text-sm leading-5 wrap-anywhere">{title}</EmptyTitle>
        {description && <EmptyDescription className="max-w-sm text-xs leading-5 wrap-anywhere">{description}</EmptyDescription>}
      </EmptyHeader>
      {action && <EmptyContent className="flex-row flex-wrap justify-center gap-2">{action}</EmptyContent>}
    </Empty>
  );
}
