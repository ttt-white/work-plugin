import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import { zhCN } from 'react-day-picker/locale';
import { format, isValid, parseISO } from 'date-fns';
import type { PickerProps } from './choices.tsx';
import { Calendar } from '@/components/ui/calendar';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupButton } from '@/components/ui/input-group';
import { Popover, PopoverTrigger, PopoverContent } from '@/components/ui/popover';

export function DateInput({ label, id, value, change, disabled, required, time }: PickerProps & { time: boolean }) {
  const [open, setOpen] = useState(false);
  const date = parseISO(value.slice(0, 10));
  const current = isValid(date) ? date : undefined;
  return (
    <InputGroup>
      <InputGroupInput
        id={id}
        aria-label={label}
        autoComplete="off"
        aria-required={required}
        placeholder={time ? 'YYYY-MM-DD HH:mm:ss' : 'YYYY-MM-DD'}
        value={value}
        disabled={disabled}
        onChange={(e) => change(e.target.value)}
      />
      <InputGroupAddon align="inline-end">
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <InputGroupButton aria-label={'选择' + label} disabled={disabled} size="icon-xs">
              <CalendarDays data-icon="inline-start" />
            </InputGroupButton>
          </PopoverTrigger>
          <PopoverContent
            className="max-h-(--radix-popover-content-available-height) w-auto overflow-auto p-0"
            align="end"
            aria-label={label + '日历'}
          >
            <Calendar
              locale={zhCN}
              mode="single"
              defaultMonth={current}
              selected={current}
              autoFocus
              onSelect={(day) => {
                if (day) change(format(day, 'yyyy-MM-dd') + (time ? ' ' + (value.slice(11) || '00:00:00') : ''));
                else if (!required) change('');
                setOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
      </InputGroupAddon>
    </InputGroup>
  );
}
