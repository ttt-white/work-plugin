// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import type { ComponentProps, ReactElement, ReactNode } from 'react';
import { useState } from 'react';
import { Tooltip, TooltipTrigger, TooltipContent } from './tooltip-base';
import { withShortcut, type ShortcutId } from '@/work/lib/keyboard-bindings';
import { useKeyboardBindings } from '@/work/lib/use-keyboard-bindings';
export * from './tooltip-base';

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
