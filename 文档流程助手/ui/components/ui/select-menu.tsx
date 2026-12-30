import { ChevronDown } from 'lucide-react';
import { Button } from './button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from './dropdown-menu';
import type { SelectChoice } from './select';

// Small panel settings use the same non-modal radio menu as the workbench.
// Opening a choice must not lock scrolling or hide the entire chat from AT.
export function SelectMenuField({
  label,
  value,
  options,
  change,
  disabled,
}: {
  label: string;
  value: string;
  options: Readonly<Record<string, string>> | SelectChoice[];
  change: (next: string) => void;
  disabled?: boolean;
}) {
  const entries: SelectChoice[] = Array.isArray(options)
    ? options
    : Object.entries(options).map(([value, label]) => ({ value, label }));
  const selected = entries.find((entry) => entry.value === value);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="w-full min-w-0 justify-between" aria-label={label} disabled={disabled}>
          <span className="flex min-w-0 items-center gap-2">
            {selected?.icon}
            <span className="truncate">{selected?.label ?? value}</span>
          </span>
          <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        collisionPadding={8}
        aria-label={label}
        className="w-(--radix-dropdown-menu-trigger-width) max-w-(--radix-dropdown-menu-content-available-width)"
      >
        <DropdownMenuRadioGroup value={value} onValueChange={change} aria-label={label}>
          {entries.map((entry) => (
            <DropdownMenuRadioItem
              key={entry.value}
              value={entry.value}
              disabled={entry.disabled}
              textValue={entry.label}
              indicator="check"
            >
              {entry.icon}
              <span className="flex min-w-0 flex-col gap-0.5">
                <span>{entry.label}</span>
                {entry.description && <span className="text-muted-foreground text-xs">{entry.description}</span>}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
