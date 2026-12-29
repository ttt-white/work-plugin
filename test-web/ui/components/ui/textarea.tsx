import { useImeTextField } from './use-ime-text-field';
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from '@/lib/class-names';

const textareaVariants = cva('', {
  variants: {
    variant: {
      plain: 'appearance-none outline-none',
      default: '',
      code: 'font-mono',
      cell: 'h-full min-h-0 resize-none rounded-none border-0 px-2 py-0 font-mono text-xs shadow-none md:text-xs focus-visible:ring-1 focus-visible:ring-inset',
      composite:
        'resize-none rounded-none border-0 p-0 font-mono text-xs leading-5 shadow-none md:text-xs focus-visible:ring-0 dark:bg-transparent',
    },
  },
  defaultVariants: { variant: 'default' },
});

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<'textarea'> & VariantProps<typeof textareaVariants>>(
  ({ className, variant, ...props }, ref) => {
    const ime = useImeTextField<HTMLTextAreaElement>(props);
    return (
      <textarea
        ref={ref}
        data-slot="textarea"
        // Lay out typed RTL text right to left; code stays LTR.
        dir={variant === 'code' ? 'ltr' : 'auto'}
        // Textareas scroll without overflow classes, bypassing scrollbar lint; opt into the dark scrollbar explicitly.
        className={
          variant === 'plain'
            ? cn(textareaVariants({ variant }), className)
            : cn(
                'scrollbar-sleek border-input placeholder:text-muted-foreground dark:bg-input/30 min-h-16 w-full min-w-0 rounded-md border bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
                'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]',
                'aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40',
                !['cell', 'composite'].includes(variant ?? '') && 'pointer-fine:text-[13px] pointer-fine:md:text-[13px]',
                textareaVariants({ variant }),
                className,
              )
        }
        {...props}
        {...ime}
      />
    );
  },
);

Textarea.displayName = 'Textarea';

export { Textarea };
