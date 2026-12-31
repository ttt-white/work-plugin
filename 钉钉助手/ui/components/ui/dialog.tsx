// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import type { ComponentProps } from 'react';
import * as Primitive from 'radix-ui/dialog';
import { X } from 'lucide-react';
import { cn } from './class-names';
import { Button } from './button';

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;
export function DialogTitle({ className, ...props }: ComponentProps<typeof Primitive.Title>) {
  return (
    <Primitive.Title
      data-slot="dialog-title"
      className={cn('text-base leading-snug font-semibold tracking-tight wrap-anywhere', className)}
      {...props}
    />
  );
}
export function DialogDescription({ className, ...props }: ComponentProps<typeof Primitive.Description>) {
  return (
    <Primitive.Description
      data-slot="dialog-description"
      className={cn('text-muted-foreground text-form leading-relaxed wrap-anywhere', className)}
      {...props}
    />
  );
}
export function DialogContent({
  className,
  children,
  showClose = true,
  onEscapeKeyDown,
  ...props
}: ComponentProps<typeof Primitive.Content> & { showClose?: boolean }) {
  return (
    <Primitive.Portal>
      <Primitive.Overlay data-slot="dialog-overlay" className="fixed inset-0 z-50 bg-black/35" />
      <Primitive.Content
        data-slot="dialog-content"
        data-show-close={showClose ? 'true' : undefined}
        onEscapeKeyDown={(event) => {
          if (event.isComposing || event.keyCode === 229) event.preventDefault();
          else onEscapeKeyDown?.(event);
        }}
        className={cn(
          'group/dialog work-dialog scrollbar-sleek fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto p-4 outline-none',
          'min-w-0 overscroll-contain',
          className,
        )}
        {...props}
      >
        {children}
        {showClose && (
          <DialogClose asChild>
            <Button type="button" size="icon-toolbar" variant="ghost-muted" aria-label="关闭" className="absolute top-3 right-3">
              <X data-icon="inline-start" />
            </Button>
          </DialogClose>
        )}
      </Primitive.Content>
    </Primitive.Portal>
  );
}
export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-1.5 text-left group-data-[show-close=true]/dialog:pr-8', className)}
      {...props}
    />
  );
}
export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex shrink-0 flex-wrap items-center justify-end gap-2', className)}
      {...props}
    />
  );
}
