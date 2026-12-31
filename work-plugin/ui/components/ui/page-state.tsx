// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import type { ComponentProps, ReactNode } from 'react';
import { CircleAlert, Inbox } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from './alert';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from './empty';
import { Spinner } from './spinner';
import { cn } from './class-names';

type Props = Omit<ComponentProps<'div'>, 'title'> & {
  state?: 'empty' | 'loading' | 'error';
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  compact?: boolean;
};

export function PageState({ state = 'empty', title, description, icon, compact, children, className, ...props }: Props) {
  if (state === 'error')
    return (
      <Alert variant="destructive" data-page-state={state} className={cn('min-w-0', className)} {...props}>
        {icon ?? <CircleAlert />}
        <AlertTitle>{title}</AlertTitle>
        {(description || children) && (
          <AlertDescription>
            {description && <div className="wrap-anywhere">{description}</div>}
            {children && <div className="mt-2 flex flex-wrap items-center gap-2">{children}</div>}
          </AlertDescription>
        )}
      </Alert>
    );
  return (
    <Empty
      role="status"
      aria-busy={state === 'loading'}
      data-page-state={state}
      className={cn(compact && 'gap-2 p-3', className)}
      {...props}
    >
      <EmptyHeader>
        {!compact && <EmptyMedia variant="icon">{icon ?? (state === 'loading' ? <Spinner /> : <Inbox />)}</EmptyMedia>}
        <EmptyTitle>
          {compact && state === 'loading' && <Spinner className="mr-2 inline-block align-middle" />}
          {title}
        </EmptyTitle>
        {description && <EmptyDescription>{description}</EmptyDescription>}
      </EmptyHeader>
      {children && <EmptyContent>{children}</EmptyContent>}
    </Empty>
  );
}
