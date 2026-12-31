import { useRef, type ComponentProps, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from './button';
import { Input } from './input';
import { cn } from './class-names';

const searchEscapes = new WeakMap<HTMLInputElement, (event: KeyboardEvent) => boolean>();

/** Let the current panel handle its focused search before Radix dismisses that layer. */
export function handleSearchEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const target = event.composedPath().find((node): node is HTMLInputElement => node instanceof HTMLInputElement);
  if (target && searchEscapes.get(target)?.(event)) event.preventDefault();
}

export type SearchFieldProps = Omit<ComponentProps<typeof Input>, 'value' | 'defaultValue' | 'onChange' | 'type' | 'ref'> & {
  label: string;
  value: string;
  change: (value: string) => void;
  inputClassName?: string;
  clearLabel?: string;
  clearable?: boolean;
  shortcut?: ReactNode;
  onSearch?: () => void;
};

/** Shared search chrome; filtering and explicit search actions remain with the caller. */
export function SearchField({
  label,
  value,
  change,
  placeholder = label,
  className,
  inputClassName,
  clearLabel = '清空搜索',
  clearable = true,
  shortcut,
  disabled,
  readOnly,
  onSearch,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  onBlur,
  variant = 'sidebarSearch',
  ...props
}: SearchFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const canClear = clearable && !readOnly && value.length > 0;
  const clear = () => {
    change('');
    input.current?.focus();
  };
  return (
    <div data-slot="search-field" className={cn('relative min-w-0', className)}>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        {...props}
        ref={(node) => {
          if (!node) return;
          input.current = node;
          searchEscapes.set(node, (event) => {
            if (composing.current || event.isComposing || event.keyCode === 229) return true;
            if (!canClear || disabled) return false;
            clear();
            return true;
          });
          return () => {
            searchEscapes.delete(node);
            if (input.current === node) input.current = null;
          };
        }}
        type="text"
        aria-label={label}
        placeholder={placeholder}
        variant={variant}
        inset="leadingIcon"
        adornment={canClear ? 'clearButton' : !value && shortcut ? 'shortcutStatic' : 'none'}
        className={cn('h-8 shadow-none', inputClassName)}
        value={value}
        disabled={disabled}
        readOnly={readOnly}
        onChange={(event) => change(event.currentTarget.value)}
        onCompositionStart={(event) => {
          composing.current = true;
          onCompositionStart?.(event);
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          onCompositionEnd?.(event);
        }}
        onBlur={(event) => {
          composing.current = false;
          onBlur?.(event);
        }}
        onKeyDown={(event) => {
          if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229 || event.nativeEvent.keyCode === 229) return;
          onKeyDown?.(event);
          if (event.defaultPrevented) return;
          if (event.key === 'Escape' && canClear && !disabled) {
            // Consume only an Escape that clears this field; an empty field leaves its layer dismissible.
            event.preventDefault();
            event.stopPropagation();
            clear();
          } else if (event.key === 'Enter' && onSearch) {
            event.preventDefault();
            onSearch();
          }
        }}
      />
      {canClear ? (
        <Button
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          className="absolute top-1/2 right-1 -translate-y-1/2"
          aria-label={clearLabel}
          title={clearLabel}
          disabled={disabled}
          onClick={clear}
        >
          <X aria-hidden data-icon="inline-start" />
        </Button>
      ) : !value && shortcut ? (
        <span aria-hidden className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[11px] text-muted-foreground">
          {shortcut}
        </span>
      ) : null}
    </div>
  );
}
