// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from './class-names';
import { actionTrigger } from './action-popover-anchor';
import { Button } from './button';
import { Popover, PopoverAnchor, PopoverContent } from './popover';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './dialog';

/** A short, disposable edit anchored to the action that opened it. */
export function ActionPopover({
  title,
  description,
  children,
  close,
  locked = false,
  restore,
  className,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  close: () => void;
  locked?: boolean;
  restore?: () => void;
  className?: string;
}) {
  const id = useId();
  const outside = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const [desktop, setDesktop] = useState(() => matchMedia('(min-width: 640px) and (pointer: fine)').matches);
  useEffect(() => {
    const media = matchMedia('(min-width: 640px) and (pointer: fine)');
    const update = () => setDesktop(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [opener] = useState(actionTrigger);
  const anchor = useRef({
    getBoundingClientRect: () =>
      opener.element?.isConnected && opener.element !== document.body ? opener.element.getBoundingClientRect() : opener.rect,
  });
  const restoreFocus = () => {
    if (restore) restore();
    else if (opener.element?.isConnected && opener.element !== document.body) opener.element.focus({ preventScroll: true });
  };
  const focusField = (event: Event) => {
    const field = content.current?.querySelector<HTMLElement>(
      '[data-initial], [autofocus], input:not(:disabled):not([type=hidden]), textarea:not(:disabled), [role=combobox]:not(:disabled)',
    );
    if (field) {
      event.preventDefault();
      field.focus({ preventScroll: true });
    }
  };
  if (!desktop)
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !locked) close();
        }}
      >
        <DialogContent
          ref={content}
          showClose={!locked}
          aria-describedby={description ? id + '-description' : undefined}
          onOpenAutoFocus={focusField}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription id={id + '-description'}>{description}</DialogDescription>}
          </DialogHeader>
          {children}
        </DialogContent>
      </Dialog>
    );
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open && !locked) close();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        ref={content}
        data-lightweight-popover=""
        aria-labelledby={id}
        aria-describedby={description ? id + '-description' : undefined}
        align="start"
        collisionPadding={8}
        onOpenAutoFocus={focusField}
        onEscapeKeyDown={(event) => {
          if (locked || event.isComposing || event.keyCode === 229) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (locked) event.preventDefault();
          else outside.current = true;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (outside.current) return;
          restoreFocus();
        }}
        className={cn(
          'scrollbar-sleek flex max-h-[min(80dvh,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1rem)] flex-col gap-3 overflow-y-auto p-3',
          className,
        )}
      >
        <header className="relative shrink-0 space-y-1 pr-6">
          <h2 id={id} className="text-[13px] font-semibold wrap-anywhere">
            {title}
          </h2>
          {description && (
            <p id={id + '-description'} className="text-muted-foreground text-xs leading-5">
              {description}
            </p>
          )}
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label="关闭浮层"
            disabled={locked}
            className="absolute top-0 right-0"
            onClick={close}
          >
            <X data-icon="inline-start" />
          </Button>
        </header>
        {children}
      </PopoverContent>
    </Popover>
  );
}
