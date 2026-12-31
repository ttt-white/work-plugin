// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import * as React from 'react';
import * as PopoverPrimitive from 'radix-ui/popover';
import { cva } from 'class-variance-authority';

import { cn } from './class-names';
import { FloatingLayerContext, useFloatingLayer } from './floating-layer';

const FLOATING_SHADOW = 'shadow-floating';
const MENU_SURFACE_CLASS = 'work-menu';

const popoverToneVariants = cva('', {
  variants: {
    tone: {
      default: cn(
        'overflow-x-hidden overflow-y-auto rounded-lg border border-floating-border bg-popover text-popover-foreground',
        FLOATING_SHADOW,
      ),
      inverted: 'overflow-visible rounded-lg bg-foreground p-2.5 text-xs text-background shadow-floating',
      menu: cn('overflow-x-hidden overflow-y-auto', MENU_SURFACE_CLASS),
      panel:
        'overflow-x-hidden overflow-y-auto rounded-[10px] border border-panel-border bg-panel-surface p-0 text-popover-foreground [--foreground:var(--popover-foreground)] shadow-floating',
    },
  },
});

function Popover(props: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

function PopoverTrigger(props: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

function PopoverAnchor(props: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />;
}

function PopoverContent({
  ref,
  className,
  align = 'center',
  sideOffset = 4,
  collisionPadding = 8,
  tone = 'default',
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  tone?: 'default' | 'inverted' | 'menu' | 'panel';
}) {
  const layer = useFloatingLayer(ref);
  return (
    <FloatingLayerContext value={layer.owner}>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          ref={layer.ref}
          data-slot="popover-content"
          data-tone={tone}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={collisionPadding}
          className={cn(
            'scrollbar-sleek z-[60] max-h-(--radix-popover-content-available-height) max-w-(--radix-popover-content-available-width) origin-(--radix-popover-content-transform-origin) overscroll-contain outline-none',
            popoverToneVariants({ tone }),
            className,
          )}
          {...props}
          onEscapeKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) event.preventDefault();
            else onEscapeKeyDown?.(event);
          }}
        />
      </PopoverPrimitive.Portal>
    </FloatingLayerContext>
  );
}

function PopoverArrow({ className, ...props }: React.ComponentProps<typeof PopoverPrimitive.Arrow>) {
  return <PopoverPrimitive.Arrow data-slot="popover-arrow" className={cn('fill-popover', className)} {...props} />;
}

export { Popover, PopoverAnchor, PopoverArrow, PopoverContent, PopoverTrigger };
