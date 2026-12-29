import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { createContext, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import * as Primitive from 'radix-ui/tooltip';
import { cn } from '@/lib/class-names';
import { FloatingLayerContext, useFloatingLayer } from './floating-layer';
import { withShortcut, type ShortcutId } from '@/work/lib/keyboard-bindings';
import { useKeyboardBindings } from '@/work/lib/use-keyboard-bindings';

const PointerFocus = createContext<RefObject<boolean> | null>(null);
export function TooltipProvider(props: ComponentProps<typeof Primitive.Provider>) {
  const pointer = useRef(false);
  useEffect(() => {
    const onPress = () => {
      pointer.current = true;
    };
    const onKey = (event: KeyboardEvent) => {
      // Dismissing a pointer-opened menu with Escape restores its opener without requesting a new hint.
      if (event.key === 'Tab' || (event.key !== 'Escape' && !(event.metaKey || event.ctrlKey || event.altKey)))
        pointer.current = false;
    };
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);
  return (
    <PointerFocus value={pointer}>
      <Primitive.Provider delayDuration={600} skipDelayDuration={0} disableHoverableContent {...props} />
    </PointerFocus>
  );
}
export const Tooltip = Primitive.Root;
export function TooltipTrigger({ onFocus, onPointerDown, onClick, ...props }: ComponentProps<typeof Primitive.Trigger>) {
  const pointer = useContext(PointerFocus);
  const touch = useRef(false);
  return (
    <Primitive.Trigger
      data-tooltip-trigger=""
      {...props}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        touch.current = event.pointerType === 'touch';
        // Keep a disabled action's explanation visible while it is being pressed.
        if (!touch.current && event.currentTarget.matches('[aria-disabled=true][aria-describedby]')) event.preventDefault();
      }}
      onClick={(event) => {
        onClick?.(event);
        if (!touch.current && event.currentTarget.matches('[aria-disabled=true]')) event.preventDefault();
        touch.current = false;
      }}
      onFocus={(event) => {
        onFocus?.(event);
        // A click or pointer-driven dismissal can restore focus to the opener.
        if (pointer?.current || !event.target.matches(':focus-visible')) event.preventDefault();
      }}
    />
  );
}

export function TooltipContent({ ref, className, children, ...props }: ComponentProps<typeof Primitive.Content>) {
  const layer = useFloatingLayer(ref);
  return (
    <FloatingLayerContext value={layer.owner}>
      <Primitive.Portal>
        <Primitive.Content
          ref={layer.ref}
          data-slot="tooltip-content"
          collisionPadding={6}
          hideWhenDetached
          className={cn(
            'bg-foreground text-background motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 pointer-events-none isolate z-[160] w-fit max-w-[min(22rem,calc(100vw-1rem))] origin-(--radix-tooltip-content-transform-origin) rounded-md px-3 py-1.5 text-xs text-balance wrap-anywhere whitespace-pre-line data-[state=closed]:hidden data-[state=closed]:animate-none',
            '[&_kbd]:border-0 [&_kbd]:bg-current/15 [&_kbd]:text-current [&_kbd]:shadow-none [&>span:has(>[data-slot=tooltip-arrow])]:-z-1',
            className,
          )}
          {...props}
        >
          {children}
          <Primitive.Arrow
            data-slot="tooltip-arrow"
            className="bg-foreground fill-foreground size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px]"
          />
        </Primitive.Content>
      </Primitive.Portal>
    </FloatingLayerContext>
  );
}

export type ButtonHint = {
  /** true reuses the accessible name. Use title for raw text like a path or timestamp. */
  tooltip?: ReactNode;
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left' | undefined;
  shortcut?: ShortcutId | undefined;
};

// Keep the trigger mounted while a popup, drag or changing state suppresses its hint.
export function ButtonTooltip({
  children,
  tooltip,
  tooltipSide,
  shortcut,
  suppressed,
  description,
}: ButtonHint & {
  children: ReactElement<ComponentProps<'button'>>;
  suppressed: boolean;
  description: string | undefined;
}) {
  const bindings = useKeyboardBindings(!!shortcut);
  const [open, setOpen] = useState(false);
  const label = tooltip === true ? children.props['aria-label'] : tooltip;
  const content = shortcut && typeof label === 'string' ? withShortcut(label, bindings.hints[shortcut]) : label;
  const hidden = suppressed || !content;
  if (hidden && open) setOpen(false);
  return (
    <Tooltip open={open && !hidden} onOpenChange={(value) => setOpen(value && !hidden)}>
      <TooltipTrigger asChild aria-describedby={description} aria-keyshortcuts={shortcut ? bindings.aria[shortcut] : undefined}>
        {children}
      </TooltipTrigger>
      {open && !hidden && (
        <TooltipContent side={tooltipSide} sideOffset={6}>
          {content}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
