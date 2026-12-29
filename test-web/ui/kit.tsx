import { ActionPopover } from '@/components/ui/action-popover';
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock3,
  Copy,
  Ellipsis,
  FileCode2,
  FileText,
  LoaderCircle,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/class-names';
import { active, groupLabel, states, type Mode, type Named } from './model.ts';
import type { Workspace, Snapshot } from './workspace.ts';
export type Props = { d: Workspace; s: Snapshot };
export const icons: Record<Mode, LucideIcon> = { script: FileCode2, ai: Sparkles, yaml: FileText };
export const choices = (list: Named[], placeholder?: string) => [
  ...(placeholder === undefined ? [] : [{ value: '', label: placeholder }]),
  ...list.map((x) => ({ value: x.id, label: x.name })),
];
export const groupChoices = (list: Named[], placeholder: string) =>
  choices(list.map((group) => ({ id: group.id, name: groupLabel(group) })), placeholder);
export const workers = (n: number) => Array.from({ length: n }, (_, i) => ({ value: String(i + 1), label: i + 1 + ' 个并行' }));
export const toggle = <T,>(items: T[], value: T, on: boolean) =>
  on ? [...new Set([...items, value])] : items.filter((x) => x !== value);
export function IconButton({
  icon: Icon,
  label,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children'> & { icon: LucideIcon; label: string }) {
  return (
    <Button
      variant="ghost-muted"
      size="icon-toolbar"
      type="button"
      title={label}
      aria-label={label}
      className={className}
      {...props}
    >
      <Icon data-icon="inline-start" className="size-3.5" />
    </Button>
  );
}
export function Menu({
  label = '更多操作',
  items,
  trigger,
}: {
  label?: string;
  items: (
    { title: string; icon?: LucideIcon; action: () => void; disabled?: boolean; danger?: boolean } | 'divider' | false | undefined
  )[];
  trigger?: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {trigger ?? (
          <Button size="icon-toolbar" variant="ghost-muted" aria-label={label} title={label}>
            <Ellipsis data-icon="inline-end" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8}>
        {items.map((item, i) =>
          !item ? null : item === 'divider' ? (
            <DropdownMenuSeparator key={i} />
          ) : (
            <DropdownMenuItem
              key={item.title}
              variant={item.danger ? 'destructive' : undefined}
              disabled={item.disabled}
              onSelect={item.action}
            >
              {item.icon && <item.icon />}
              {item.title}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
export function Tabs<T extends string>({
  value,
  options,
  change,
  label,
  inline = false,
  className,
}: {
  value: T;
  options: readonly { id: T; label: string; icon?: LucideIcon }[];
  change: (value: T) => void;
  label: string;
  inline?: boolean;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('flex min-w-0 items-center', inline ? 'gap-1' : 'bg-muted gap-0.5 rounded-lg p-0.5', className)}
    >
      {options.map((item) => (
        <Button
          key={item.id}
          size="toolbar"
          variant="ghost"
          aria-pressed={value === item.id}
          onClick={() => change(item.id)}
          className={cn(
            'min-w-0 gap-1.5 px-2',
            !inline && 'flex-1 shrink',
            value === item.id
              ? inline
                ? 'bg-accent text-foreground'
                : 'bg-background text-foreground shadow-xs hover:bg-background'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {item.icon && <item.icon className="size-3.5" data-icon="inline-start" />}
          {item.label}
        </Button>
      ))}
    </div>
  );
}
export function TextField({
  label,
  value,
  change,
  className,
  ...props
}: { label: string; value: string; change: (v: string) => void } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange'>) {
  const id = useId();
  return (
    <Field className="min-w-0 gap-1.5">
      <FieldLabel className="text-xs" htmlFor={id}>
        {label}
      </FieldLabel>
      <Input
        autoComplete="off"
        {...props}
        id={id}
        className={cn('h-8 text-[13px] md:text-[13px]', className)}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </Field>
  );
}
export function Pick({ label, className, ...props }: ComponentProps<typeof SelectField>) {
  const id = useId();
  return (
    <Field className="min-w-0 gap-1.5">
      <FieldLabel className="text-xs" htmlFor={id}>
        {label}
      </FieldLabel>
      <SelectField size="sm" id={id} label={label} className={cn('px-2 text-[13px]', className)} {...props} />
    </Field>
  );
}
export function NumberField({
  value,
  change,
  ...props
}: Omit<ComponentProps<typeof TextField>, 'value' | 'change'> & { value: number; change: (v: number) => void }) {
  return (
    <TextField
      {...props}
      type="number"
      inputMode="numeric"
      value={Number.isFinite(value) ? String(value) : ''}
      change={(v) => change(v === '' ? NaN : Number(v))}
    />
  );
}
export function Tick({
  label,
  checked,
  change,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  change: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 items-start gap-2">
      <Checkbox id={id} disabled={disabled} className="mt-0.5" checked={checked} onCheckedChange={(on) => change(on === true)} />
      <FieldLabel htmlFor={id} className="min-w-0 cursor-pointer text-[13px] leading-5 font-normal wrap-anywhere">
        {label}
      </FieldLabel>
    </div>
  );
}
export function Area({
  label,
  change,
  value,
  className,
  ...props
}: Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange'> & { label: string; value: string; change?: (v: string) => void }) {
  const id = useId();
  return (
    <Field className="min-w-0 gap-1.5">
      <FieldLabel className="text-xs" htmlFor={id}>
        {label}
      </FieldLabel>
      <Textarea
        id={id}
        className={cn('min-h-24 text-[13px] leading-6 md:text-[13px]', className)}
        value={value}
        onChange={(e) => change?.(e.target.value)}
        {...props}
      />
    </Field>
  );
}
export function TextExport({ text, label = '导出内容' }: { text: string; label?: string }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState('');
  async function copy() {
    input.current?.focus();
    input.current?.select();
    try {
      await navigator.clipboard.writeText(text);
      setStatus('已复制');
    } catch {
      setStatus('已选中，请按 ⌘C 或 Ctrl+C 复制');
    }
  }
  return (
    <div className="grid min-w-0 gap-2">
      <Textarea
        variant="code"
        ref={input}
        value={text}
        readOnly
        aria-label={label}
        className="h-[34dvh] min-h-36 text-xs md:text-xs"
      />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="hint" role="status">
          {status}
        </span>
        <Button size="sm" variant="outline" onClick={() => void copy()}>
          {status === '已复制' ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}复制{label}
        </Button>
      </div>
    </div>
  );
}
export function Status({ value, className }: { value: string; className?: string }) {
  const Icon =
    value === 'passed'
      ? CircleCheck
      : value === 'failed'
        ? CircleX
        : value === 'running'
          ? LoaderCircle
          : active(value)
            ? Clock3
            : CircleDashed;
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 text-xs',
        value === 'passed' ? 'text-status-success' : value === 'failed' ? 'text-destructive' : 'text-muted-foreground',
        className,
      )}
    >
      <Icon className={cn('size-3.5', value === 'running' && 'motion-safe:animate-spin')} aria-hidden />
      {states[value] ?? value}
    </span>
  );
}
export function Blank({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Empty className="flex-none gap-3 px-3 py-7">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="text-muted-foreground mb-0">
          <Icon />
        </EmptyMedia>
        <EmptyTitle className="text-[13px]">{title}</EmptyTitle>
        {children && <EmptyDescription className="text-xs leading-5">{children}</EmptyDescription>}
      </EmptyHeader>
      {action}
    </Empty>
  );
}
export function Problem({ message, dismiss, action }: { message: string; dismiss?: () => void; action?: ReactNode }) {
  if (!message) return null;
  return (
    <Alert variant="destructive" className="min-w-0 py-1.5">
      <AlertCircle />
      <AlertDescription className="flex min-w-0 flex-row flex-wrap items-center gap-1 text-xs leading-5">
        <span className="min-w-0 flex-1 wrap-anywhere">{message}</span>
        {action}
        {dismiss && <IconButton label="关闭提示" size="icon-xs" icon={X} onClick={dismiss} />}
      </AlertDescription>
    </Alert>
  );
}
export function Popup({
  d,
  s,
  title,
  description,
  children,
  footer,
  wide = false,
  onClose,
}: Props & {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  onClose?: () => void;
}) {
  const previous = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const element = document.activeElement;
    if (element instanceof HTMLElement && !element.closest('[data-slot=dialog-content]')) previous.current = element;
  }, []);
  if (s.modal && ['group', 'meta', 'move', 'versions', 'sharedPicker', 'unavailable'].includes(s.modal.kind))
    return <ActionPopover title={title} description={description} close={onClose ?? d.close} locked={s.busy}>
      {children}
      {s.error && <Problem message={s.error} dismiss={() => d.patch({ error: '' })} />}
      {footer && <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t pt-3">
        <Button variant="ghost-muted" size="sm" disabled={s.busy} onClick={onClose ?? d.close}>取消</Button>{footer}
      </div>}
    </ActionPopover>;
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) (onClose ?? d.close)();
      }}
    >
      <DialogContent
        showClose={!s.busy}
        onOpenAutoFocus={() => {
          const el = document.activeElement;
          if (el instanceof HTMLElement) previous.current = el;
        }}
        onCloseAutoFocus={(e) => {
          if (previous.current?.isConnected) {
            e.preventDefault();
            previous.current.focus();
          }
        }}
        onPointerDownOutside={(e) => e.preventDefault()}
        className={cn('max-h-[calc(100dvh-1.5rem)] gap-0 overflow-hidden p-0', wide ? 'max-w-3xl' : 'max-w-lg')}
      >
        <DialogHeader className="shrink-0 gap-1 px-4 pt-4 pr-10 pb-3 sm:px-5 sm:pr-10">
          <DialogTitle className="text-[15px] font-semibold">{title}</DialogTitle>
          <DialogDescription className={cn('hint', !description && 'sr-only')}>{description ?? title}</DialogDescription>
        </DialogHeader>
        <div className="scrollbar-sleek flex min-h-0 flex-col gap-4 pointer-fine:gap-3 overflow-y-auto overscroll-contain px-4 py-2 pb-5 sm:px-5 [&>*]:shrink-0">
          {children}
        </div>
        {s.error && (
          <div className="scrollbar-sleek max-h-32 overflow-y-auto px-4 pb-2">
            <Problem message={s.error} dismiss={() => d.patch({ error: '' })} />
          </div>
        )}
        {footer && (
          <DialogFooter className="bg-muted/20 flex-wrap border-t px-4 py-3 sm:px-5">
            <Button variant="ghost-muted" size="sm" disabled={s.busy} onClick={d.close}>
              取消
            </Button>
            {footer}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
export function Primary({ s, children, disabled, ...props }: { s: Snapshot } & ComponentProps<typeof Button>) {
  return (
    <Button size="sm" disabled={disabled || s.busy} {...props}>
      {s.busy && <Spinner data-icon="inline-start" />}
      {children}
    </Button>
  );
}
export function Pager({
  total,
  offset,
  limit,
  go,
}: {
  total: number;
  offset: number;
  limit: number;
  go: (next: number) => void;
}) {
  if (!limit || total <= limit) return null;
  return (
    <div className="flex shrink-0 items-center justify-center gap-1 py-2 text-xs tabular-nums">
      <IconButton icon={ChevronLeft} label="上一页" disabled={offset === 0} onClick={() => go(Math.max(0, offset - limit))} />
      {offset + 1}–{Math.min(total, offset + limit)} / {total}
      <IconButton icon={ChevronRight} label="下一页" disabled={offset + limit >= total} onClick={() => go(offset + limit)} />
    </div>
  );
}
