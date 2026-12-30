import { titleOnOverflow } from '@/work/lib/title-on-overflow';
import { useRef, useState, type ReactNode } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/class-names';

export type PickerItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  detail?: string;
  keywords?: string[];
  disabled?: boolean;
};
export function SearchPicker({
  label,
  placeholder,
  empty,
  items,
  value,
  change,
  actions = [],
  invalid = false,
  missing,
}: {
  label: string;
  placeholder: string;
  empty: string;
  items: PickerItem[];
  value: string;
  change: (id: string) => void;
  actions?: (PickerItem & { action: () => void })[];
  invalid?: boolean;
  missing?: string | undefined;
}) {
  const [open, setOpen] = useState(false),
    input = useRef<HTMLInputElement>(null);
  const item = items.find((i) => i.id === value);
  const text = item?.label || missing || label;
  const detail = item?.detail !== text ? item?.detail : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-invalid={invalid}
          className="border-input bg-input/30 hover:bg-input/50 w-full min-w-0 justify-between font-normal"
          title={detail}
        >
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {item?.icon}
            <span className={cn('truncate', !item && 'text-muted-foreground')} ref={titleOnOverflow(detail ? undefined : text)}>
              {text}
            </span>
          </span>
          <ChevronsUpDown className="size-3.5 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        align="start"
        className="w-(--radix-popover-trigger-width) max-w-[calc(100vw-1rem)] min-w-[min(16rem,100vw-1rem)] p-0"
        collisionPadding={8}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          input.current?.focus();
        }}
      >
        <Command
          surface="default"
          className="h-auto max-h-[min(410px,var(--radix-popover-content-available-height))]"
          defaultValue={item?.id ?? ''}
          loop
        >
          <CommandInput ref={input} aria-label={placeholder} placeholder={placeholder} />
          <CommandList className="bg-popover min-h-0 scroll-py-1">
            <CommandEmpty className="text-muted-foreground px-3 text-xs">{empty}</CommandEmpty>
            <CommandGroup>
              {items.map((opt) => (
                <CommandItem
                  key={opt.id}
                  value={opt.id}
                  disabled={!!opt.disabled}
                  keywords={[opt.label, opt.detail ?? '', ...(opt.keywords ?? [])]}
                  onSelect={() => {
                    setOpen(false);
                    change(opt.id);
                  }}
                  className="text-form h-8 gap-1.5 rounded-md px-2.5"
                >
                  <span className="flex size-3.5 shrink-0 items-center justify-center">
                    {opt.id === value && <Check className="size-3.5" />}
                  </span>
                  {opt.icon}
                  <span className="min-w-0 truncate" ref={titleOnOverflow(opt.label)}>
                    {opt.label}
                  </span>
                  {opt.detail && (
                    <span className="text-muted-foreground ml-auto min-w-0 truncate text-xs" ref={titleOnOverflow(opt.detail)}>
                      {opt.detail}
                    </span>
                  )}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
          {!!actions.length && (
            <CommandGroup forceMount className="border-border bg-popover shrink-0 border-t p-1">
              {actions.map((opt) => (
                <CommandItem
                  forceMount
                  key={opt.id}
                  value={opt.id}
                  disabled={!!opt.disabled}
                  className="text-form h-8 rounded-md px-2.5"
                  onSelect={() => {
                    setOpen(false);
                    opt.action();
                  }}
                >
                  {opt.icon}
                  {opt.label}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
