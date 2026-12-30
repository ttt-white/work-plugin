// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import type { ComponentProps } from 'react';
import * as Primitive from 'radix-ui/dialog';
import { X } from 'lucide-react';
import { cn } from './class-names';
import { Button } from './button';

export const Dialog = Primitive.Root;
export const DialogTrigger = Primitive.Trigger;
export const DialogClose = Primitive.Close;
export const DialogTitle = Primitive.Title;
export const DialogDescription = Primitive.Description;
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
        onEscapeKeyDown={(event) => {
          if (event.isComposing || event.keyCode === 229) event.preventDefault();
          else onEscapeKeyDown?.(event);
        }}
        className={cn(
          'work-dialog scrollbar-sleek fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-y-auto p-3 outline-none',
          className,
        )}
        {...props}
      >
        {children}
        {showClose && (
          <DialogClose asChild>
            <Button type="button" size="icon-xs" variant="ghost-muted" aria-label="关闭" className="absolute top-2 right-2">
              <X data-icon="inline-start" />
            </Button>
          </DialogClose>
        )}
      </Primitive.Content>
    </Primitive.Portal>
  );
}
export function DialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="dialog-header" className={cn('flex flex-col gap-1 text-left', className)} {...props} />;
}
export function DialogFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="dialog-footer" className={cn('flex shrink-0 items-center justify-end gap-2', className)} {...props} />;
}
