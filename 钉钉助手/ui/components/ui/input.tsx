// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { useImeTextField } from './use-ime-text-field';
import { useFieldControlProps } from './field';
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './class-names';

const inputVariants = cva('', {
  variants: {
    variant: {
      default: '',
      name: 'h-9.5 font-medium not-focus:text-ellipsis',
      identity: 'h-8 border-0 bg-transparent px-0 text-xl font-semibold shadow-none md:text-xl dark:bg-transparent',
      monogram:
        'size-24 rounded-[22%] border-0 bg-(--mark-bg-light) px-0 text-center text-4xl font-semibold text-(--mark-fg-light) shadow-none placeholder:text-current placeholder:opacity-30 md:text-4xl dark:bg-(--mark-bg-dark) dark:text-(--mark-fg-dark)',
      code: 'font-mono text-xs md:text-xs',
      // A large centered name with an underline, for a dialog whose first job is naming something.
      heading:
        'h-auto rounded-none border-0 border-b bg-transparent px-9 pt-1 pb-2 text-center text-2xl font-semibold shadow-none placeholder:font-medium hover:border-ring md:text-2xl dark:bg-transparent',
      // Framed search field inside the Settings sidebar.
      sidebarSearch: 'bg-background/60 text-[13px] not-focus:text-ellipsis md:text-[13px]',
    },
    surface: {
      plain: 'appearance-none outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
      default: '',
      background: 'bg-background text-foreground placeholder:text-muted-foreground dark:bg-background',
      // A bare text run inside a field that draws its own fill and border.
      embedded: 'h-auto border-0 bg-transparent px-0 text-sm shadow-none dark:bg-transparent',
      // Text edited in place, such as a name: one line of the surrounding type, no box, so nothing moves.
      inline: 'h-[1lh] rounded-none border-0 bg-transparent p-0 shadow-none dark:bg-transparent',
    },
    density: {
      default: '',
      // pl/pr, not px: a later sheet re-emits px-2, which would beat the leading icon's pl-8.
      compact: 'h-7 border-border pr-2 pl-2 text-xs shadow-none md:text-xs',
      // Text that matches 30px list rows, for a field drawn among them.
      row: 'text-settings-detail md:text-settings-detail',
    },
    /** Room for an absolutely positioned icon at the start, such as a search glass. */
    inset: {
      default: '',
      leadingIcon: 'pl-8',
      // Aligns input text to the 48px sidebar label rail (12px gutter + 1px border + 35px padding).
      sidebarSearchIcon: 'pl-[35px]',
      wideLeadingIcon: 'pl-11.25',
    },
    // Reserves room for an icon button absolutely positioned inside the field's right edge.
    adornment: {
      none: '',
      trailing: 'pr-8',
      clearButton: 'pr-9',
      warningAndClear: 'pr-20',
      shortcut: 'pr-16 group-focus-within/rail-search:pr-8 @max-[40rem]/rail-page:pr-8',
      shortcutStatic: 'pr-16',
      shortcutAndClear: 'pr-16 @max-[40rem]/rail-page:pr-8',
    },
    focusFeedback: {
      default: 'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]',
      border: 'focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
      quiet: 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    },
  },
  compoundVariants: [{ density: 'compact', surface: 'default', className: 'bg-input/50' }],
  defaultVariants: {
    variant: 'default',
    surface: 'default',
    density: 'default',
    inset: 'default',
    adornment: 'none',
    focusFeedback: 'default',
  },
});

const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<'input'> & VariantProps<typeof inputVariants>>(
  ({ className, type, variant, surface, density, inset, adornment, focusFeedback, ...props }, ref) => {
    const field = useFieldControlProps(props);
    const ime = useImeTextField<HTMLInputElement>(props);
    return (
      <input
        ref={ref}
        type={type}
        data-slot="input"
        data-surface={surface ?? 'default'}
        data-variant={variant ?? 'default'}
        // Lay out typed RTL text right to left; code stays LTR.
        dir={variant === 'code' ? 'ltr' : 'auto'}
        className={
          surface === 'plain'
            ? cn(inputVariants({ surface }), className)
            : cn(
                'border-input selection:bg-primary selection:text-primary-foreground file:text-foreground placeholder:text-muted-foreground bg-background text-foreground file:text-form md:text-form h-8 w-full min-w-0 appearance-none rounded-md border px-2.5 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
                'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
                inputVariants({
                  variant,
                  surface: surface ?? undefined,
                  density,
                  inset,
                  adornment,
                  focusFeedback,
                }),
                className,
              )
        }
        {...props}
        {...ime}
        {...field}
      />
    );
  },
);

Input.displayName = 'Input';

export { Input };
