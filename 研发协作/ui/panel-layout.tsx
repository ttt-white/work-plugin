import type { ComponentProps } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { handleSearchEscape } from '@/components/ui/search-field';
import {
  Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle,
} from '@/components/ui/sheet';
import { cn } from '@/lib/class-names';

// Keep this composition identical across plugins. Each plugin bundles its own copy.
export const Panel = Sheet;

// Sidebar and docked panels share the drawer's typography and spacing.
// Keep the page layout separate; only the panel surface uses this composition.
export function PanelSurface({
  as: Surface = 'main', className, ...props
}: Omit<ComponentProps<'main'>, 'ref'> & { as?: 'main' | 'section' | 'div' }) {
  return <Surface data-panel-surface="sidebar" className={cn(
    'flex h-dvh min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background text-form leading-5 text-foreground', className,
  )} {...props} />;
}

export function PanelToolbar({ className, ...props }: ComponentProps<'header'>) {
  return <header data-panel-header className={cn(
    'flex min-h-14 min-w-0 shrink-0 flex-wrap items-center gap-2 border-b bg-background px-5 py-3', className,
  )} {...props} />;
}

export function PanelHeading({
  as: Heading = 'h1', className, ...props
}: ComponentProps<'h1'> & { as?: 'h1' | 'h2' }) {
  return <Heading data-panel-heading className={cn(
    'min-w-0 flex-1 text-sm leading-6 font-semibold wrap-anywhere', className,
  )} {...props} />;
}

export function PanelContent({
  children, className, wide = false, showClose = true, onEscapeKeyDown, ...props
}: Omit<ComponentProps<typeof SheetContent>, 'side' | 'showCloseButton'> & {
  wide?: boolean;
  showClose?: boolean;
}) {
  return <SheetContent
    {...props}
    side="right"
    data-panel-surface="drawer"
    showCloseButton={false}
    onEscapeKeyDown={(event) => {
      onEscapeKeyDown?.(event);
      if (!event.defaultPrevented) handleSearchEscape(event);
    }}
    className={cn(
      '@container gap-0 overflow-hidden bg-background p-0 text-form leading-5 text-foreground data-[side=right]:w-full data-[side=right]:max-w-full',
      showClose && '[&>[data-panel-header]>*]:mr-9 pointer-coarse:[&>[data-panel-header]>*]:mr-13',
      wide ? 'data-[side=right]:sm:max-w-[800px]' : 'data-[side=right]:sm:max-w-[560px]',
      className,
    )}
  >
    {children}
    {showClose && <SheetClose asChild>
      <Button type="button" variant="ghost-muted" size="icon-toolbar" aria-label="关闭" className="absolute top-3.5 right-5">
        <X data-icon="inline-start" />
      </Button>
    </SheetClose>}
  </SheetContent>;
}

export function PanelHeader({ className, ...props }: ComponentProps<'header'>) {
  return <header data-panel-header className={cn(
    'flex min-h-14 shrink-0 flex-col justify-center gap-1 border-b px-5 py-3.5', className,
  )} {...props} />;
}

export function PanelTitle({ className, ...props }: ComponentProps<typeof SheetTitle>) {
  return <SheetTitle className={cn('text-sm leading-6 font-semibold wrap-anywhere', className)} {...props} />;
}

export function PanelDescription({ className, ...props }: ComponentProps<typeof SheetDescription>) {
  return <SheetDescription className={cn('text-xs leading-5 text-muted-foreground wrap-anywhere', className)} {...props} />;
}

export function PanelBody({ className, ...props }: ComponentProps<'div'>) {
  return <div data-panel-body className={cn(
    'scrollbar-sleek flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-5 pointer-fine:gap-3 [&>*]:shrink-0', className,
  )} {...props} />;
}

export function PanelFooter({ className, ...props }: ComponentProps<'footer'>) {
  return <footer data-panel-footer className={cn(
    'flex min-h-14 shrink-0 flex-wrap items-center justify-end gap-2 border-t bg-background px-5 py-3 [&>button]:max-w-full [&>button]:whitespace-normal', className,
  )} {...props} />;
}
