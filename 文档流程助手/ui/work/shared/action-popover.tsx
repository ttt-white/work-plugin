import { useId, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { actionPopoverAnchor, type ActionPopoverAnchor } from '@/work/lib/action-popover';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/class-names';

type Props = Omit<ComponentProps<typeof PopoverContent>, 'title' | 'children' | 'ref'> & {
  anchor?: ActionPopoverAnchor | undefined;
  title: string;
  busy?: boolean;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
};

export function ActionPopover({
  anchor,
  title,
  busy = false,
  wide = false,
  onClose,
  children,
  className,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onInteractOutside,
  ...props
}: Props) {
  const [placement] = useState(() => anchor ?? actionPopoverAnchor());
  const outside = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const virtualRef = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () => {
          const rect = placement.trigger?.isConnected ? placement.trigger.getBoundingClientRect() : undefined;
          return rect && rect.width > 0 && rect.height > 0 ? rect : placement.rect;
        },
      },
    }),
    [placement],
  );
  return (
    <Popover open modal={false} onOpenChange={(open) => !open && !busy && onClose()}>
      <PopoverAnchor virtualRef={virtualRef} />
      <PopoverContent
        ref={content}
        data-action-popover=""
        aria-label={title}
        aria-labelledby={labelId}
        align="start"
        sideOffset={8}
        collisionPadding={8}
        className={cn(
          'scrollbar-sleek flex max-h-[min(740px,var(--radix-popover-content-available-height))] flex-col gap-3 overflow-y-auto p-3 text-xs',
          wide ? 'w-[min(440px,calc(100vw-1rem))]' : 'w-[min(360px,calc(100vw-1rem))]',
          className,
        )}
        {...props}
        onOpenAutoFocus={(event) => {
          onOpenAutoFocus?.(event);
          if (event.defaultPrevented) return;
          const root = event.currentTarget;
          if (!(root instanceof HTMLElement)) return;
          const input =
            root.querySelector<HTMLElement>('input:not(:disabled), textarea:not(:disabled)') ??
            root.querySelector<HTMLElement>('[role=combobox]:not(:disabled), button:not(:disabled)');
          if (input) {
            event.preventDefault();
            input.focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          if (
            !outside.current &&
            placement.trigger?.isConnected &&
            (document.activeElement === document.body || content.current?.contains(document.activeElement))
          )
            placement.trigger.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          if (busy || event.isComposing || event.keyCode === 229) event.preventDefault();
          onEscapeKeyDown?.(event);
        }}
        onInteractOutside={(event) => {
          if (busy) event.preventDefault();
          onInteractOutside?.(event);
          if (!event.defaultPrevented) outside.current = true;
        }}
      >
        <span id={labelId} className="sr-only">
          {title}
        </span>
        {children}
      </PopoverContent>
    </Popover>
  );
}
