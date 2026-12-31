// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from './class-names';

import { Label } from './label';
import { Separator } from './separator';

type FieldContextValue = {
  invalid: boolean;
  descriptions: string[];
  errors: string[];
  register: (kind: 'descriptions' | 'errors', id: string) => () => void;
};

const FieldContext = createContext<FieldContextValue | null>(null);

/** Preserve explicit ARIA while connecting a control to its field's help and errors. */
function useFieldControlProps(props: React.AriaAttributes) {
  const field = useContext(FieldContext);
  const invalid = props['aria-invalid'] ?? (field?.invalid || undefined);
  const describedBy = [
    ...new Set(
      [...(props['aria-describedby']?.split(/\s+/) ?? []), ...(field?.descriptions ?? []), ...(field?.errors ?? [])].filter(
        Boolean,
      ),
    ),
  ].join(' ');
  return {
    'aria-describedby': describedBy || undefined,
    'aria-invalid': invalid,
    'aria-errormessage': props['aria-errormessage'] ?? (invalid && field?.errors.length ? field.errors.join(' ') : undefined),
  };
}

function useFieldMessage(kind: 'descriptions' | 'errors', explicitId?: string, active = true) {
  const field = useContext(FieldContext);
  const generatedId = useId();
  const id = explicitId ?? generatedId;
  const register = field?.register;
  useEffect(() => {
    return active ? register?.(kind, id) : undefined;
  }, [active, id, kind, register]);
  return id;
}

function FieldSet({ className, ...props }: React.ComponentProps<'fieldset'>) {
  return (
    <fieldset
      data-slot="field-set"
      className={cn(
        'flex min-w-0 flex-col gap-3 has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3',
        className,
      )}
      {...props}
    />
  );
}

function FieldLegend({
  className,
  variant = 'legend',
  ...props
}: React.ComponentProps<'legend'> & { variant?: 'legend' | 'label' }) {
  return (
    <legend
      data-slot="field-legend"
      data-variant={variant}
      className={cn('data-[variant=label]:text-form mb-1.5 font-medium data-[variant=legend]:text-base', className)}
      {...props}
    />
  );
}

function FieldGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="field-group"
      className={cn(
        'group/field-group @container/field-group flex w-full min-w-0 flex-col gap-3 data-[slot=checkbox-group]:gap-3 *:data-[slot=field-group]:gap-3',
        className,
      )}
      {...props}
    />
  );
}

const fieldVariants = cva('group/field flex w-full min-w-0 gap-2 data-[invalid=true]:text-destructive', {
  variants: {
    orientation: {
      vertical: 'flex-col gap-1 *:w-full [&>.sr-only]:w-auto',
      horizontal:
        'flex-row items-center has-[>[data-slot=field-content]]:items-start *:data-[slot=field-label]:flex-auto has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px',
      responsive:
        'flex-col gap-1 *:w-full @md/field-group:gap-2 @md/field-group:flex-row @md/field-group:items-center @md/field-group:*:w-auto @md/field-group:has-[>[data-slot=field-content]]:items-start @md/field-group:*:data-[slot=field-label]:flex-auto [&>.sr-only]:w-auto @md/field-group:has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px',
    },
  },
  defaultVariants: {
    orientation: 'vertical',
  },
});

function Field({
  className,
  orientation = 'vertical',
  'data-invalid': explicitInvalid,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof fieldVariants> & { 'data-invalid'?: boolean | 'true' | 'false' }) {
  const [messages, setMessages] = useState({ descriptions: [] as string[], errors: [] as string[] });
  const register = useCallback((kind: 'descriptions' | 'errors', id: string) => {
    setMessages((previous) => ({ ...previous, [kind]: [...previous[kind], id] }));
    return () => setMessages((previous) => ({ ...previous, [kind]: previous[kind].filter((value) => value !== id) }));
  }, []);
  const invalid = explicitInvalid === true || explicitInvalid === 'true' || messages.errors.length > 0;
  const context = useMemo(() => ({ ...messages, invalid, register }), [messages, invalid, register]);
  return (
    <FieldContext.Provider value={context}>
      <div
        role="group"
        data-slot="field"
        data-orientation={orientation}
        data-invalid={invalid || undefined}
        className={cn(fieldVariants({ orientation }), className)}
        {...props}
      />
    </FieldContext.Provider>
  );
}

function FieldContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="field-content"
      className={cn('group/field-content flex min-w-0 flex-1 flex-col gap-0.5 leading-snug', className)}
      {...props}
    />
  );
}

function FieldLabel({ className, ...props }: React.ComponentProps<typeof Label>) {
  return (
    <Label
      data-slot="field-label"
      className={cn(
        'group/field-label peer/field-label has-data-[state=checked]:border-primary/30 has-data-[state=checked]:bg-primary/5 has-[>[data-slot=field]]:not-has-[:disabled,[data-disabled]]:hover:bg-muted/50 has-[>[data-slot=field]]:has-[:focus-visible]:border-ring has-[>[data-slot=field]]:has-[:focus-visible]:ring-ring/50 dark:has-data-[state=checked]:border-primary/20 dark:has-data-[state=checked]:bg-primary/10 flex w-fit min-w-0 gap-2 leading-snug group-data-[disabled=true]/field:opacity-50 has-[>[data-slot=field]]:rounded-lg has-[>[data-slot=field]]:border has-[>[data-slot=field]]:has-[:focus-visible]:ring-3 *:data-[slot=field]:p-2.5',
        'has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col',
        className,
      )}
      {...props}
    />
  );
}

function FieldTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="field-label"
      className={cn(
        'text-form flex w-fit min-w-0 flex-wrap items-center gap-2 leading-snug font-medium wrap-anywhere group-data-[disabled=true]/field:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

function FieldDescription({ className, id: explicitId, ...props }: React.ComponentProps<'p'>) {
  const id = useFieldMessage('descriptions', explicitId);
  return (
    <p
      data-slot="field-description"
      id={id}
      className={cn(
        'text-muted-foreground text-form min-w-0 text-left leading-normal font-normal wrap-anywhere group-has-data-horizontal/field:text-balance [[data-variant=legend]+&]:-mt-1.5',
        'last:mt-0 nth-last-2:-mt-1',
        '[&>a:hover]:text-action-text [&>a]:underline [&>a]:underline-offset-4',
        className,
      )}
      {...props}
    />
  );
}

function FieldSeparator({
  children,
  className,
  ...props
}: React.ComponentProps<'div'> & {
  children?: React.ReactNode;
}) {
  return (
    <div
      data-slot="field-separator"
      data-content={!!children}
      className={cn('relative -my-2 h-5 text-sm group-data-[variant=outline]/field-group:-mb-2', className)}
      {...props}
    >
      <Separator className="absolute inset-0 top-1/2" />
      {children && (
        <span
          className="bg-background text-muted-foreground relative mx-auto block w-fit px-2"
          data-slot="field-separator-content"
        >
          {children}
        </span>
      )}
    </div>
  );
}

function FieldError({
  className,
  children,
  errors,
  id: explicitId,
  ...props
}: React.ComponentProps<'div'> & {
  errors?: Array<{ message?: string } | undefined>;
}) {
  const content = useMemo(() => {
    if (children) {
      return children;
    }

    if (!errors?.length) {
      return null;
    }

    const uniqueErrors = [
      ...new Set(errors.map((error) => error?.message).filter((message): message is string => !!message?.trim())),
    ];

    if (uniqueErrors.length === 1) {
      return uniqueErrors[0];
    }
    if (!uniqueErrors.length) return null;

    return (
      <ul className="ml-4 flex list-disc flex-col gap-1">
        {uniqueErrors.map((message) => (
          <li key={message}>{message}</li>
        ))}
      </ul>
    );
  }, [children, errors]);
  const id = useFieldMessage('errors', explicitId, !!content);

  if (!content) {
    return null;
  }

  return (
    <div
      role="alert"
      id={id}
      data-slot="field-error"
      className={cn('text-destructive text-form min-w-0 font-normal wrap-anywhere', className)}
      {...props}
    >
      {content}
    </div>
  );
}

export {
  Field,
  FieldLabel,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldContent,
  FieldTitle,
  useFieldControlProps,
};
