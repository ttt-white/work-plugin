import type { RefObject } from 'react';
import type { Option } from '../shared/protocol.ts';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Combobox,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
  ComboboxValue,
  useComboboxAnchor,
} from '@/components/ui/combobox';

export type PickerProps = {
  container: RefObject<HTMLDivElement | null>;
  label: string;
  id: string;
  value: string;
  change: (value: string) => void;
  required: boolean;
  disabled: boolean;
};

export function Choice({
  container,
  id,
  label,
  value,
  change,
  options,
  required,
  disabled,
  searchable,
}: PickerProps & { options: Option[]; searchable: boolean }) {
  const choices = options.filter((o) => !required || o.value !== '');
  if (!required && !choices.some((o) => o.value === '')) choices.unshift({ value: '', label: '未设置' });
  const selected = choices.find((o) => o.value === value) ?? null;
  const caption = selected?.label || value || '请选择';
  if (searchable || choices.length > 8)
    return (
      <Combobox
        items={choices}
        value={selected}
        disabled={disabled}
        isItemEqualToValue={(a, b) => a.value === b.value}
        onValueChange={(choice) => {
          if (choice) change(choice.value);
        }}
        autoHighlight
      >
        <ComboboxTrigger
          id={id}
          aria-label={label}
          aria-required={required}
          render={<Button variant="outline" className="w-full justify-between" />}
        >
          <span className="min-w-0 truncate" title={caption}>
            {caption}
          </span>
        </ComboboxTrigger>
        <ComboboxContent container={container}>
          <ComboboxInput aria-label={'搜索' + label} placeholder={'搜索' + label} showTrigger={false} />
          <ComboboxEmpty>没有匹配的选项</ComboboxEmpty>
          <ComboboxList>
            {(o: Option) => (
              <ComboboxItem key={o.value} value={o}>
                <span className="wrap-anywhere">{o.label}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    );
  return (
    <Select
      value={selected ? 'option:' + selected.value : ''}
      disabled={disabled}
      onValueChange={(v) => {
        // Radix reserves an empty string to clear the selection. Keep TAPD's
        // explicit empty option distinct from an unknown or absent value.
        if (v.startsWith('option:')) change(v.slice(7));
      }}
    >
      <SelectTrigger id={id} className="w-full" aria-label={label} aria-required={required}>
        <SelectValue>
          <span className="min-w-0 truncate" title={caption}>
            {caption}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        <SelectGroup>
          {choices.map((o) => (
            <SelectItem key={o.value} value={'option:' + o.value}>
              <span className="min-w-0 truncate" title={o.label}>
                {o.label}
              </span>
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

export function Members({
  container,
  id,
  label,
  value,
  change,
  options,
  required,
  disabled,
}: PickerProps & { options: string[] }) {
  const names = [...new Set(value.split(';').filter(Boolean))];
  const anchor = useComboboxAnchor();
  return (
    <Combobox
      multiple
      autoHighlight
      items={options}
      value={names}
      onValueChange={(next) => change(next.join(';'))}
      disabled={disabled}
    >
      <ComboboxChips ref={anchor}>
        <ComboboxValue>
          {(values: string[]) => (
            <>
              {values.map((name) => (
                <ComboboxChip key={name}>{name}</ComboboxChip>
              ))}
              <ComboboxChipsInput
                id={id}
                autoComplete="off"
                aria-label={label}
                aria-required={required}
                placeholder={values.length ? '' : '搜索成员'}
              />
            </>
          )}
        </ComboboxValue>
      </ComboboxChips>
      <ComboboxContent anchor={anchor} container={container}>
        <ComboboxEmpty>没有匹配的成员</ComboboxEmpty>
        <ComboboxList>
          {(name: string) => (
            <ComboboxItem key={name} value={name}>
              {name}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
