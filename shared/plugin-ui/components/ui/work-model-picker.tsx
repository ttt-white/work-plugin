import { useRef, useState, type ComponentProps } from 'react';
import { ChevronDown, Cpu } from 'lucide-react';
import { cn } from '@/lib/class-names';
import { getPanelAPI, type PanelAPI, type WorkModelSelection } from '../../../src/sdk.ts';
import { Alert, AlertDescription } from './alert';
import { Button } from './button';
import { SelectField } from './select';
import { Spinner } from './spinner';

type Model = WorkModelSelection & { value: string; label: string };
type Props = {
  work?: PanelAPI;
  id?: string;
  label: string;
  models: Model[];
  value: string;
  effort?: string;
  change: (value: string, effort?: string) => void;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  size?: ComponentProps<typeof Button>['size'];
};

/** Work owns the menu, model catalog, agent icons, theme and keyboard navigation. */
export function WorkModelPicker({ models, value, effort, change, label, placeholder = '选择 Work 模型', work, ...props }: Props) {
  const host = (work ?? getPanelAPI()).host;
  const selected = models.find((m) => m.value === value);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // Earlier Work releases keep their existing selector until the host is updated.
  if (!host.has('model.pick'))
    return (
      <SelectField
        {...props}
        size={props.size === 'sm' ? 'sm' : 'default'}
        label={label}
        value={value}
        options={models}
        placeholder={placeholder}
        change={(key) => change(key)}
      />
    );

  async function choose() {
    if (pending.current || !trigger.current) return;
    const { x, y, width, height } = trigger.current.getBoundingClientRect();
    pending.current = true;
    setOpen(true);
    setError('');
    try {
      const result = await host.call('model.pick', {
        ...(selected && { agent: selected.agent, model: selected.model }),
        ...(effort && { effort }),
        anchor: { x, y, width, height },
      });
      if (result) {
        const model = models.find((m) => m.agent === result.agent && m.model === result.model);
        if (!model) throw new Error('所选模型已不可用，请刷新模型列表。');
        change(model.value, result.effort);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法打开 Work 模型选择器，请重试。');
    } finally {
      pending.current = false;
      setOpen(false);
      requestAnimationFrame(() => {
        if (trigger.current?.getClientRects().length) trigger.current.focus({ preventScroll: true });
      });
    }
  }
  return (
    <>
      <Button
        {...props}
        className={cn('pointer-fine:h-8 pointer-fine:text-[13px]', props.className)}
        ref={trigger}
        type="button"
        variant="outline"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={props.disabled || open}
        title={selected?.label}
        onClick={() => void choose()}
      >
        {open ? <Spinner data-icon="inline-start" /> : <Cpu data-icon="inline-start" />}
        <span className="min-w-0 flex-1 truncate text-left">{selected?.label || placeholder}</span>
        <ChevronDown className="text-muted-foreground size-3.5" />
      </Button>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </>
  );
}
