import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { ButtonTooltip, type ButtonHint } from './tooltip';
import * as Slot from 'radix-ui/slot';

import { cn } from '@/lib/class-names';

const outlineButtonClasses =
  'border border-border bg-background text-foreground hover:border-muted-foreground/35 hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50';

const mutedGhostButtonClasses = 'text-muted-foreground hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50';

// Disabled composer actions read as neutral grey, never faded --primary accent.
const composerDisabledButtonClasses = 'disabled:bg-foreground/12 disabled:text-muted-foreground disabled:opacity-100';

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-[color,background-color,opacity] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        plain: '',
        landing: 'border border-border/80 bg-secondary/70 text-foreground hover:bg-accent',
        'composer-primary': `bg-primary text-primary-foreground hover:bg-primary/90 ${composerDisabledButtonClasses}`,
        'composer-secondary': `bg-secondary text-secondary-foreground hover:bg-secondary/80 ${composerDisabledButtonClasses}`,
        destructive: 'bg-destructive text-white hover:bg-destructive/90',
        outline: outlineButtonClasses,
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
        'chat-ghost':
          'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-chat-foreground-strong',
        'ghost-muted': mutedGhostButtonClasses,
        'muted-field-icon':
          'text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground focus-visible:bg-foreground/[0.08] focus-visible:text-foreground aria-expanded:bg-foreground/[0.08] aria-expanded:text-foreground data-[state=open]:bg-foreground/[0.08] data-[state=open]:text-foreground aria-pressed:bg-foreground/15 aria-pressed:text-foreground data-[active=true]:bg-foreground/15 data-[active=true]:text-foreground',
        'chat-tool':
          'text-chat-foreground-faint hover:bg-accent hover:text-chat-foreground aria-expanded:bg-accent aria-expanded:text-chat-foreground aria-pressed:bg-theme-accent/16 aria-pressed:text-theme-accent aria-pressed:hover:bg-theme-accent/22 aria-pressed:hover:text-theme-accent',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        landing: "max-w-full gap-1.5 px-4 py-2 @max-xs:w-full @max-xs:px-2 [&_svg:not([class*='size-'])]:size-3.5",
        default: 'h-8 px-3 py-1.5 text-form has-[>svg]:px-2.5',
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: 'h-7 gap-1.5 rounded-md px-2.5 py-1 text-form has-[>svg]:px-2',
        toolbar: 'h-7 gap-1.5 rounded-md px-2.5 text-xs has-[>svg]:px-2',
        'icon-toolbar': 'size-7 rounded-md',
        inline: 'h-6 gap-1 px-0 has-[>svg]:px-0',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4',
        icon: 'size-9',
        'icon-xs': "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3.5",
        'icon-sm': 'size-8',
        'icon-round': 'size-8 rounded-full pointer-coarse:size-10',
        'icon-round-compact': 'size-6 rounded-full pointer-coarse:size-8',
        'icon-lg': 'size-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

const Button = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<'button'> &
    VariantProps<typeof buttonVariants> & ButtonHint & {
      asChild?: boolean;
    }
>(function Button(input, ref) {
  const { className, variant = 'default', size = 'default', asChild = false, tooltip, tooltipSide, shortcut, 'aria-describedby': description, ...props } = input;
  const Comp = asChild ? Slot.Root : 'button';

  // Icon-only actions have no visible name. Text buttons, swatches and list rows opt in explicitly.
  // An enclosing TooltipTrigger (e.g. a rich plugin hint) already owns the description.
  const iconAction = size?.startsWith('icon') && props['aria-label'] && !props.title && !props.role && !asChild;
  const outerHint = 'data-tooltip-trigger' in props;
  const hasHint = !outerHint && ('tooltip' in input || !!shortcut || !!iconAction);
  const button = (
    <Comp
      ref={ref}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(
        variant === 'plain'
          ? 'focus-visible:ring-ring/50 cursor-pointer appearance-none outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50'
          : buttonVariants({ variant, size }),
        (props.title || hasHint) && 'disabled:pointer-events-auto disabled:cursor-default',
        className,
      )}
      {...props}
      {...(!hasHint && description ? { 'aria-describedby': description } : {})}
      title={outerHint || hasHint ? undefined : props.title}
    />
  );
  if (!hasHint) return button;
  const suppressed = ('data-state' in props && props['data-state'] === 'open') ||
    (!!props['aria-haspopup'] && (props['aria-expanded'] === true || props['aria-expanded'] === 'true')) ||
    ('data-dragging' in props && !!props['data-dragging']) || ('data-shifting' in props && !!props['data-shifting']);
  return (
    <ButtonTooltip tooltip={'tooltip' in input ? tooltip : true} tooltipSide={tooltipSide} shortcut={shortcut} suppressed={suppressed} description={description}>
      {button}
    </ButtonTooltip>
  );
});

export { Button, buttonVariants };
