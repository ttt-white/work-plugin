import * as React from 'react';
import * as PopoverPrimitive from 'radix-ui/popover';
import { cva } from 'class-variance-authority';

import { cn } from '@/lib/class-names';

const FLOATING_SHADOW =
  'shadow-[0_16px_36px_rgba(0,0,0,0.24),inset_0_1px_0_rgba(255,255,255,0.14)] dark:shadow-[0_20px_44px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.04)]';

const MENU_SURFACE_CLASS =
  'rounded-[12px] border border-menu-border bg-popover p-[6px] text-popover-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.08)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)]';

const popoverToneVariants = cva('', {
  variants: {
    tone: {
      default: cn(
        'overflow-hidden rounded-md border border-floating-border bg-floating-surface text-popover-foreground backdrop-blur-2xl',
        FLOATING_SHADOW,
      ),
      inverted:
        'overflow-visible rounded-lg bg-foreground p-2.5 text-xs text-background shadow-floating',
      menu: cn('overflow-hidden', MENU_SURFACE_CLASS),
      panel:
        'overflow-hidden rounded-[10px] border border-panel-border bg-panel-surface p-0 text-popover-foreground [--foreground:var(--popover-foreground)] shadow-[0_22px_52px_rgba(0,0,0,0.16),0_5px_14px_rgba(0,0,0,0.08)] dark:shadow-[0_22px_52px_rgba(0,0,0,0.62),0_5px_14px_rgba(0,0,0,0.38)]',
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
  className,
  align = 'center',
  sideOffset = 4,
  tone = 'default',
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  tone?: 'default' | 'inverted' | 'menu' | 'panel';
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'z-[60] origin-(--radix-popover-content-transform-origin) outline-none',
          popoverToneVariants({ tone }),
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
}

function PopoverArrow({
  className,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Arrow>) {
  return (
    <PopoverPrimitive.Arrow
      data-slot="popover-arrow"
      className={cn('fill-popover', className)}
      {...props}
    />
  );
}

export { Popover, PopoverAnchor, PopoverArrow, PopoverContent, PopoverTrigger };
