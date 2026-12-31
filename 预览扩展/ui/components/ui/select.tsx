// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
'use client';

import * as React from 'react';
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from 'lucide-react';
import * as SelectPrimitive from 'radix-ui/select';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './class-names';
import { useFieldControlProps } from './field';
import { FloatingLayerContext, useFloatingLayer } from './floating-layer';

function Select({ ...props }: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

function SelectValue({ ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" className="min-w-0 truncate" {...props} />;
}

function SelectGroup({ ...props }: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn('text-muted-foreground px-2 py-1.5 text-xs', className)}
      {...props}
    />
  );
}

const selectTriggerVariants = cva('', {
  variants: {
    density: {
      default: '',
      compact: 'text-xs',
    },
  },
  defaultVariants: { density: 'default' },
});

function SelectTrigger({
  className,
  size = 'default',
  density,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> &
  VariantProps<typeof selectTriggerVariants> & {
    size?: 'xs' | 'sm' | 'default';
  }) {
  const field = useFieldControlProps(props);
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[placeholder]:text-muted-foreground dark:aria-invalid:ring-destructive/40 [&_svg:not([class*='text-'])]:text-muted-foreground bg-background text-foreground text-form flex w-fit min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1 whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        size === 'xs' ? 'h-7 gap-1 px-2 py-0 text-xs' : size === 'sm' ? 'h-7 px-2' : 'h-8',
        selectTriggerVariants({ density }),
        className,
      )}
      {...props}
      {...field}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4 opacity-50" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  ref,
  className,
  children,
  position = 'popper',
  align = 'start',
  sideOffset = 4,
  collisionPadding = 8,
  portalContainer,
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content> & {
  portalContainer?: HTMLElement | null;
}) {
  const layer = useFloatingLayer(ref);
  return (
    <FloatingLayerContext value={layer.owner}>
      <SelectPrimitive.Portal container={portalContainer}>
        <SelectPrimitive.Content
          ref={layer.ref}
          data-slot="select-content"
          className={cn(
            'border-floating-border bg-popover text-popover-foreground shadow-floating relative z-[70] flex max-h-[min(240px,var(--radix-select-content-available-height))] max-w-(--radix-select-content-available-width) min-w-0 origin-(--radix-select-content-transform-origin) flex-col overflow-hidden rounded-lg border',
            // Leave room for the label and checkmark; only truncate at the width limit.
            position === 'popper' &&
              'w-max max-w-[min(24rem,var(--radix-select-content-available-width))] min-w-[min(var(--radix-select-trigger-width),var(--radix-select-content-available-width))]',
            className,
          )}
          position={position}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={collisionPadding}
          {...props}
          onEscapeKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) event.preventDefault();
            else onEscapeKeyDown?.(event);
          }}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.Viewport className="scrollbar-sleek min-h-0 w-full scroll-my-1 overscroll-contain p-1">
            {children}
          </SelectPrimitive.Viewport>
          <SelectScrollDownButton />
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </FloatingLayerContext>
  );
}

function SelectItem({
  className,
  children,
  description,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item> & {
  /** A muted second line shown only in the list, never in the trigger. */
  description?: React.ReactNode;
}) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground [&_svg:not([class*='text-'])]:text-muted-foreground text-form relative flex min-h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md py-1.5 pr-8 pl-2 text-left outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      {...props}
    >
      <span data-slot="select-item-indicator" className="absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      {description ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <SelectPrimitive.ItemText asChild>
            <span className="flex min-w-0 items-center gap-2">{children}</span>
          </SelectPrimitive.ItemText>
          <span className="text-muted-foreground text-xs">{description}</span>
        </div>
      ) : (
        <SelectPrimitive.ItemText asChild>
          <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
        </SelectPrimitive.ItemText>
      )}
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn('bg-border pointer-events-none -mx-1 my-1 h-px', className)}
      {...props}
    />
  );
}

function SelectScrollUpButton({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn('flex cursor-default items-center justify-center py-1', className)}
      {...props}
    >
      <ChevronUpIcon className="size-4" />
    </SelectPrimitive.ScrollUpButton>
  );
}

function SelectScrollDownButton({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn('flex cursor-default items-center justify-center py-1', className)}
      {...props}
    >
      <ChevronDownIcon className="size-4" />
    </SelectPrimitive.ScrollDownButton>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};

export type SelectChoice = { value: string; label: string; disabled?: boolean; description?: string; icon?: React.ReactNode };

// Prefix every key so that the empty string remains a real, selectable default
// and cannot be confused with Radix's placeholder or a user-provided path.
export function SelectField({
  value,
  options,
  label,
  change,
  placeholder,
  portalContainer,
  ...props
}: {
  label: string;
  value: string;
  options: Readonly<Record<string, string>> | SelectChoice[];
  change: (next: string) => void;
  placeholder?: string;
  portalContainer?: HTMLElement | null;
} & Omit<React.ComponentProps<typeof SelectTrigger>, 'value' | 'onChange' | 'children'>) {
  const entries: SelectChoice[] = Array.isArray(options)
    ? options
    : Object.entries(options).map(([value, label]) => ({ value, label }));
  const key = entries.some((o) => o.value === value) ? 'v:' + value : '';
  return (
    <Select
      value={key}
      disabled={props.disabled ?? false}
      onValueChange={(v) => {
        if (v.startsWith('v:')) change(v.slice(2));
      }}
    >
      <SelectTrigger {...props} className={cn('w-full', props.className)} aria-label={label}>
        <SelectValue placeholder={placeholder ?? value} />
      </SelectTrigger>
      <SelectContent portalContainer={portalContainer ?? null} align="start" position="popper" collisionPadding={8}>
        <SelectGroup>
          {entries.map((entry) => (
            <SelectItem
              key={entry.value}
              value={'v:' + entry.value}
              textValue={entry.label}
              title={entry.label}
              disabled={entry.disabled ?? false}
              description={entry.description}
            >
              {entry.icon}
              <span className="min-w-0 truncate">{entry.label}</span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
