import { useId } from 'react';
import {
  Boxes,
  Database,
  Eye,
  GitBranch,
  Monitor,
  Package,
  PanelsTopLeft,
  Server,
  Smartphone,
  Tag,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/class-names';
import type { Definition, Parameter, Values } from '../shared/builds.ts';

const icons: Record<string, LucideIcon> = {
  cps_frontend: Monitor,
  cps_web: Monitor,
  cps_api: Server,
  cps_backend: Server,
  cps_blade: Server,
  cps_h5: Smartphone,
  cps_hmi: PanelsTopLeft,
  cps_vision: Eye,
  cps_dmp: Database,
  build_dll: Boxes,
};
function ValueField({ field, change, value }: { field: Parameter; change: (v: string) => void; value: string }) {
  const id = useId(),
    Icon = field.type === 'branch' ? GitBranch : field.type === 'tag' ? Tag : undefined;
  return (
    <Field className="min-w-0 gap-2">
      <FieldLabel htmlFor={id} className="text-[13px] wrap-anywhere">
        {field.label}
        {field.key !== field.label && (
          <span className="text-muted-foreground hidden font-mono text-[11px] font-normal @md/field-group:inline">
            {field.key}
          </span>
        )}
      </FieldLabel>
      {field.choices ? (
        <Select value={value} onValueChange={change}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {field.choices.map((v) => (
                <SelectItem key={v} value={v}>
                  {v}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      ) : (
        <div className="relative">
          {Icon && (
            <Icon
              aria-hidden="true"
              className="text-muted-foreground absolute top-1/2 left-3 size-3.5 -translate-y-1/2"
            />
          )}
          <Input
            id={id}
            aria-label={field.label}
            spellCheck={false}
            autoComplete="off"
            variant="code"
            inset={Icon ? 'leadingIcon' : 'default'}
            className="text-[13px] md:text-[13px]"
            title={field.help}
            placeholder={field.fallback ? '默认 ' + String(field.fallback) : '流水线默认'}
            maxLength={240}
            value={value}
            onChange={(e) => change(e.target.value)}
          />
        </div>
      )}
      {field.help && !Icon && <p className="text-muted-foreground text-xs leading-5 wrap-anywhere">{field.help}</p>}
    </Field>
  );
}
export function Fields({ spec, values, change }: { spec: Definition; values: Values; change: (v: Values) => void }) {
  const prefix = useId();
  const components = spec.fields.filter((f) => f.type === 'component'),
    switches = spec.fields.filter((f) => f.type === 'toggle');
  const inputs = spec.fields.filter((f) => !['component', 'toggle'].includes(f.type));
  const count = components.filter((f) => values[f.key]).length;
  return (
    <FieldGroup className="min-w-0 gap-3.5 sm:gap-5">
      {!!inputs.length && (
        <div
          className={cn(
            'grid min-w-0 gap-3 @md/field-group:grid-cols-2',
            inputs.length === 2 &&
              inputs[0]?.type === 'branch' &&
              inputs[1]?.type === 'tag' &&
              '@min-[270px]/field-group:grid-cols-[1.3fr_1fr] @md/field-group:grid-cols-2',
          )}
        >
          {inputs.map((f) => (
            <ValueField
              key={f.key}
              field={f}
              value={String(values[f.key] ?? '')}
              change={(v) => change({ ...values, [f.key]: v })}
            />
          ))}
        </div>
      )}
      {!!components.length && (
        <section className="grid min-w-0 gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[13px] font-medium">构建组件</h3>
            <span className="text-muted-foreground text-xs tabular-nums">
              {count} / {components.length}
            </span>
            <Button
              className="ml-auto"
              size="xs"
              variant="ghost-muted"
              onClick={() =>
                change({
                  ...values,
                  ...Object.fromEntries(components.map((f) => [f.key, count !== components.length])),
                })
              }
            >
              {count === components.length ? '清空' : '全选'}
            </Button>
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-2 @min-[260px]/field-group:grid-cols-2 @lg/field-group:grid-cols-3">
            {components.map((f) => {
              const enabled = !!values[f.key],
                Icon = icons[f.key] ?? Package;
              return (
                <FieldLabel
                  key={f.key}
                  htmlFor={prefix + f.key}
                  title={f.help || f.key}
                  className={cn(
                    'group flex w-full min-w-0 cursor-pointer flex-row-reverse items-center gap-1 rounded-lg border px-2.5 py-2 transition-colors @md/field-group:flex-col @md/field-group:items-stretch @md/field-group:gap-2 @md/field-group:px-3 @md/field-group:py-2.5',
                    enabled ? 'border-primary/65 bg-primary/5' : 'hover:border-muted-foreground/50 hover:bg-muted/40',
                  )}
                >
                  <span className="flex items-center gap-2">
                    <Icon
                      aria-hidden="true"
                      className={cn('hidden size-4 @md/field-group:block', !enabled && 'text-muted-foreground')}
                    />
                    <Checkbox
                      id={prefix + f.key}
                      className="ml-auto"
                      aria-label={f.label}
                      checked={enabled}
                      onCheckedChange={(checked) => change({ ...values, [f.key]: checked === true })}
                    />
                  </span>
                  <span className="grid min-w-0 flex-1 gap-0.5 wrap-anywhere">
                    <span className="text-[13px] font-medium">{f.label}</span>
                    <span className="text-muted-foreground font-mono text-[11px] font-normal">{f.key}</span>
                  </span>
                </FieldLabel>
              );
            })}
          </div>
        </section>
      )}
      {!!switches.length && (
        <div className="divide-border min-w-0 divide-y border-t">
          {switches.map((f) => (
            <Field key={f.key} orientation="horizontal" className="min-w-0 items-center gap-2 py-3 last:pb-0">
              <FieldLabel
                htmlFor={prefix + f.key}
                className="grid min-w-0 flex-1 cursor-pointer gap-0.5 text-[13px] wrap-anywhere"
              >
                <span>{f.label}</span>
                <span className="text-muted-foreground text-xs leading-5 font-normal">
                  {f.help || (f.key === 'deploy' ? '开启后可能引起服务短暂中断。' : f.key)}
                </span>
              </FieldLabel>
              <Switch
                id={prefix + f.key}
                checked={!!values[f.key]}
                aria-label={f.label}
                onCheckedChange={(v) => change({ ...values, [f.key]: v })}
              />
            </Field>
          ))}
        </div>
      )}
      {!spec.fields.length && <p className="text-muted-foreground text-sm">这条流水线没有可填写的参数。</p>}
    </FieldGroup>
  );
}
