// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import * as React from 'react';
import { type VariantProps } from 'class-variance-authority';
import { ButtonTooltip, type ButtonHint } from './tooltip';
import { ButtonBase, buttonVariants } from './button-base';

import { cn } from './class-names';

const Button = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<'button'> &
    VariantProps<typeof buttonVariants> &
    ButtonHint & {
      asChild?: boolean;
    }
>(function Button(input, ref) {
  const {
    className,
    variant = 'default',
    size = 'default',
    asChild = false,
    tooltip,
    tooltipSide,
    shortcut,
    'aria-describedby': description,
    ...props
  } = input;

  // Icon-only actions have no visible name. Text buttons, swatches and list rows opt in explicitly.
  // An enclosing TooltipTrigger (e.g. a rich plugin hint) already owns the description.
  const iconAction = size?.startsWith('icon') && props['aria-label'] && !props.title && !props.role && !asChild;
  const outerHint = 'data-tooltip-trigger' in props;
  const hasHint = !outerHint && ('tooltip' in input || !!shortcut || !!iconAction);
  const button = (
    <ButtonBase
      ref={ref}
      asChild={asChild}
      variant={variant}
      size={size}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn((props.title || hasHint) && 'disabled:pointer-events-auto disabled:cursor-default', className)}
      {...props}
      {...(!hasHint && description ? { 'aria-describedby': description } : {})}
      title={outerHint || hasHint ? undefined : props.title}
    />
  );
  if (!hasHint) return button;
  const suppressed =
    ('data-state' in props && props['data-state'] === 'open') ||
    (!!props['aria-haspopup'] && (props['aria-expanded'] === true || props['aria-expanded'] === 'true')) ||
    ('data-dragging' in props && !!props['data-dragging']) ||
    ('data-shifting' in props && !!props['data-shifting']);
  return (
    <ButtonTooltip
      tooltip={'tooltip' in input ? tooltip : true}
      tooltipSide={tooltipSide}
      shortcut={shortcut}
      suppressed={suppressed}
      description={description}
    >
      {button}
    </ButtonTooltip>
  );
});

export { Button, buttonVariants };
