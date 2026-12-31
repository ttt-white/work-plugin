import { useId } from 'react';
import { Field, FieldLabel } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';

export type ScreenshotPolicy = 'all' | 'failure';
export const screenshotText = (policy?: ScreenshotPolicy) => policy === 'failure' ? '仅错误节点' : '每个步骤';

export function ScreenshotPolicyField({ value, change, disabled = false }: {
  value: ScreenshotPolicy;
  change: (value: ScreenshotPolicy) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <Field className="gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <FieldLabel htmlFor={id}>仅错误节点截图</FieldLabel>
        <Switch id={id} checked={value === 'failure'} disabled={disabled}
          onCheckedChange={(checked) => change(checked ? 'failure' : 'all')} aria-describedby={id + '-help'} />
      </div>
      <p id={id + '-help'} className="text-xs leading-relaxed text-muted-foreground">
        开启后仅保留失败步骤的截图。录屏单独设置，AI 识别页面所需的临时截图仍会使用。
      </p>
    </Field>
  );
}
