// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { useImeTextField } from './use-ime-text-field';
import { useFieldControlProps } from './field';
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './class-names';

const textareaVariants = cva('', {
  variants: {
    variant: {
      plain: 'appearance-none outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
      default: '',
      code: 'font-mono',
      cell: 'h-full min-h-0 resize-none rounded-none border-0 px-2 py-0 font-mono text-xs shadow-none md:text-xs',
      composite: 'resize-none rounded-none border-0 p-0 font-mono text-xs leading-5 shadow-none md:text-xs dark:bg-transparent',
    },
  },
  defaultVariants: { variant: 'default' },
});

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<'textarea'> & VariantProps<typeof textareaVariants>>(
  ({ className, variant, ...props }, ref) => {
    const field = useFieldControlProps(props);
    const ime = useImeTextField<HTMLTextAreaElement>(props);
    return (
      <textarea
        ref={ref}
        data-slot="textarea"
        data-variant={variant ?? 'default'}
        // Lay out typed RTL text right to left; code stays LTR.
        dir={variant === 'code' ? 'ltr' : 'auto'}
        // Textareas scroll without overflow classes, bypassing scrollbar lint; opt into the dark scrollbar explicitly.
        className={
          variant === 'plain'
            ? cn(textareaVariants({ variant }), className)
            : cn(
                'scrollbar-sleek border-input placeholder:text-muted-foreground bg-background text-foreground md:text-form min-h-14 w-full min-w-0 rounded-md border px-2.5 py-1.5 text-base shadow-xs transition-[color,box-shadow] outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
                'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
                'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]',
                textareaVariants({ variant }),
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

Textarea.displayName = 'Textarea';

export { Textarea };
