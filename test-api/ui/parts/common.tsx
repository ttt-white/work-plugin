import { ActionPopover } from '@/components/ui/action-popover';
import { type ComponentProps, type ReactNode, useId, useRef } from 'react'
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Info,
  Search,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Field, FieldLabel } from '@/components/ui/field'
import { SelectField } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Spinner } from '@/components/ui/spinner'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/class-names'
import { active, statuses } from '../domain/model.ts'
import apiIcon from '../../src/test-api.svg?inline'

export function APIIcon() {
  return <img src={apiIcon} alt="" aria-hidden data-brand="test-api" width={18} height={18} className="size-[18px] shrink-0" />
}

export function IconButton({ icon: Icon, label, ...props }: { icon: LucideIcon; label: string } & ComponentProps<typeof Button>) {
  return (
    <Button variant="ghost-muted" size="icon-toolbar" title={label} aria-label={label} {...props}>
      <Icon aria-hidden data-icon="inline-start" />
    </Button>
  )
}
export function Section({
  icon: Icon,
  title,
  children,
  subtitle,
}: {
  icon?: LucideIcon
  title: string
  children?: ReactNode
  subtitle?: string
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          {Icon && <Icon className="size-5" aria-hidden />}
          {title}
        </h2>
        {subtitle && <p className="text-muted-foreground mt-1 text-xs leading-5">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </header>
  )
}
export function Blank({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon: LucideIcon
  title: string
  children?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <Empty className={cn('gap-3 py-8', className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon" className="text-muted-foreground">
          <Icon aria-hidden />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {children && <EmptyDescription className="text-xs leading-5">{children}</EmptyDescription>}
      </EmptyHeader>
      {action}
    </Empty>
  )
}
export function Notice({
  error,
  warning,
  children,
  dismiss,
  retry,
}: {
  error?: string
  warning?: boolean
  children?: ReactNode
  dismiss?: () => void
  retry?: () => void
}) {
  if (!error && !children) return null
  const Icon = error ? AlertCircle : warning ? TriangleAlert : Info
  return (
    <Alert
      role={error ? 'alert' : 'status'}
      variant={error ? 'destructive' : 'default'}
      className={cn('min-w-0 rounded-lg', warning && 'text-status-warning-text border-status-warning/30 bg-status-warning/5')}
    >
      <Icon aria-hidden />
      <AlertDescription className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-current">
        <div className="min-w-0 flex-1 wrap-anywhere">{error || children}</div>
        {retry && (
          <Button size="xs" variant="outline" onClick={retry}>
            重新加载
          </Button>
        )}
        {dismiss && <IconButton size="icon-xs" label="关闭提示" icon={X} onClick={dismiss} />}
      </AlertDescription>
    </Alert>
  )
}
export function Status({ value }: { value: string }) {
  const bad = ['error', 'failed', 'timeout'].includes(value),
    good = value === 'passed' || value === 'completed'
  const Icon = good ? Check : bad ? X : active(value) ? Spinner : CircleDashed
  return (
    <Badge
      variant={bad ? 'destructive' : 'secondary'}
      className={cn('gap-1 rounded-md px-1.5', good && 'bg-status-success/10 text-status-success')}
    >
      <Icon data-icon="inline-start" aria-hidden />
      {statuses[value] ?? (value || '未知')}
    </Badge>
  )
}
export function Verb({ method }: { method: string }) {
  return (
    <span
      className={cn(
        'shrink-0 font-mono text-[11px] font-semibold tracking-tight',
        method === 'GET'
          ? 'text-status-success'
          : method === 'DELETE'
            ? 'text-destructive'
            : method === 'POST'
              ? 'text-status-warning-text'
              : 'text-muted-foreground',
      )}
    >
      {method}
    </span>
  )
}
export function Modal({
  title,
  description,
  onClose,
  children,
  footer,
  wide,
  busy = false,
  lightweight = false,
}: {
  title: string
  description: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  lightweight?: boolean
  busy?: boolean
}) {
  // Programmatic dialogs can be invoked from multiple toolbars. Restore the actual origin on close.
  const origin = useRef(document.activeElement)
  if (lightweight) return <ActionPopover title={title} description={description} close={onClose} locked={busy}>
    {children}
    {footer && <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t pt-3">{footer}</div>}
  </ActionPopover>;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) onClose()
      }}
    >
      <DialogContent
        showClose={!busy}
        onCloseAutoFocus={(e) => {
          if (origin.current instanceof HTMLElement && origin.current.isConnected) {
            e.preventDefault()
            origin.current.focus()
          }
        }}
        className={cn('gap-4 pointer-fine:gap-3 overflow-hidden p-4 sm:p-5', wide && 'max-w-3xl')}
      >
        <DialogHeader className="pr-5">
          <DialogTitle className="text-base font-semibold wrap-anywhere">{title}</DialogTitle>
          <DialogDescription className="text-muted-foreground text-xs leading-5">{description}</DialogDescription>
        </DialogHeader>
        <div className="scrollbar-sleek -mx-1 flex min-h-0 flex-col gap-3 overflow-y-auto px-1 py-1 [&>*]:shrink-0">
          {children}
        </div>
        {footer && <DialogFooter className="flex-wrap">{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  )
}
export function TextField({
  label,
  value,
  change,
  wrap,
  ...props
}: { label: string; value: string; change: (s: string) => void; wrap?: string } & Omit<
  ComponentProps<typeof Input>,
  'onChange' | 'value'
>) {
  const id = useId()
  return (
    <Field className={cn('min-w-0 gap-1.5', wrap)}>
      <FieldLabel className="text-xs" htmlFor={id}>
        {label}
      </FieldLabel>
      <Input id={id} value={value} onChange={(e) => change(e.target.value)} {...props} />
    </Field>
  )
}
export function CodeField({
  label,
  value,
  change,
  ...props
}: { label: string; value: string; change: (s: string) => void } & Omit<ComponentProps<typeof Textarea>, 'onChange' | 'value'>) {
  const id = useId()
  return (
    <Field className="min-w-0 gap-1.5">
      <FieldLabel className="text-xs" htmlFor={id}>
        {label}
      </FieldLabel>
      <Textarea
        variant="code"
        className="min-h-32 resize-y text-xs leading-5 md:text-xs"
        spellCheck={false}
        id={id}
        value={value}
        onChange={(e) => change(e.target.value)}
        {...props}
      />
    </Field>
  )
}
export function Choice({ label, ...props }: ComponentProps<typeof SelectField>) {
  const id = useId()
  return (
    <Field className="min-w-0 gap-1.5">
      <FieldLabel className="text-xs" htmlFor={id}>
        {label}
      </FieldLabel>
      <SelectField id={id} label={label} {...props} />
    </Field>
  )
}
export function Toggle({
  label,
  checked,
  change,
  disabled,
  children,
}: {
  label: string
  checked: boolean
  change: (v: boolean) => void
  disabled?: boolean
  children?: ReactNode
}) {
  const id = useId()
  return (
    <FieldLabel htmlFor={id} className="flex min-w-0 cursor-pointer items-center gap-2 text-xs font-normal">
      <Checkbox id={id} aria-label={label} disabled={disabled} checked={checked} onCheckedChange={(v) => change(v === true)} />
      <span className="min-w-0 wrap-anywhere">{children ?? label}</span>
    </FieldLabel>
  )
}
export function SearchBox({ label, value, change }: { label: string; value: string; change: (s: string) => void }) {
  return (
    <div className="relative min-w-0">
      <Search
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
      />
      <Input
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
        variant="sidebarSearch"
        inset="leadingIcon"
        className="h-8 pr-8 shadow-none"
      />
      {value && (
        <IconButton label="清空搜索" icon={X} size="icon-xs" className="absolute top-1 right-1" onClick={() => change('')} />
      )}
    </div>
  )
}
export function Tabs<T extends string>({
  label,
  value,
  items,
  change,
  compact = false,
}: {
  label: string
  value: T
  items: readonly (readonly [T, string, number?])[]
  change: (s: T) => void
  compact?: boolean
}) {
  return (
    <nav aria-label={label} className={cn('flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5', compact ? '' : 'border-b')}>
      {items.map(([id, name, n]) => (
        <Button
          key={id}
          size="toolbar"
          aria-pressed={value === id}
          variant={compact ? (id === value ? 'secondary' : 'ghost-muted') : 'plain'}
          className={cn(
            'gap-1 sm:gap-1.5',
            !compact &&
              'text-muted-foreground hover:text-foreground h-9 rounded-none border-b-2 border-transparent px-1.5 text-xs sm:px-2.5 sm:text-[13px] focus-visible:ring-inset',
            !compact && value === id && 'border-foreground text-foreground',
          )}
          onClick={() => change(id)}
        >
          {name}
          {!!n && (
            <span className="bg-muted text-muted-foreground rounded px-1 text-[11px] sm:px-1.5 font-medium tabular-nums">
              {n}
            </span>
          )}
        </Button>
      ))}
    </nav>
  )
}
export function Pager({
  total,
  start,
  size,
  change,
}: {
  total: number
  start: number
  size: number
  change: (i: number) => void
}) {
  if (total <= size && !start) return null
  return (
    <div className="text-muted-foreground flex flex-wrap items-center justify-end gap-2 text-xs tabular-nums">
      <span>
        {Math.min(total, start + 1)}–{Math.min(total, start + size)} / {total}
      </span>
      <IconButton icon={ChevronLeft} disabled={!start} label="上一页" onClick={() => change(Math.max(0, start - size))} />
      <IconButton icon={ChevronRight} disabled={start + size >= total} label="下一页" onClick={() => change(start + size)} />
    </div>
  )
}
export function Block({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <pre
      tabIndex={0}
      className={cn(
        'bg-muted/45 scrollbar-sleek max-h-80 min-w-0 overflow-auto rounded-lg border p-3 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-inset',
        className,
      )}
    >
      {children}
    </pre>
  )
}
export function Confirm({
  title,
  description,
  onClose,
  onAccept,
  action = '放弃更改',
}: {
  title: string
  description: string
  onClose: () => void
  onAccept: () => void
  action?: string
}) {
  return (
    <Modal
      title={title}
      description={description}
      onClose={onClose}
      footer={
        <>
          <Button size="sm" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button size="sm" variant="destructive" onClick={onAccept}>
            {action}
          </Button>
        </>
      }
    >
      {null}
    </Modal>
  )
}
