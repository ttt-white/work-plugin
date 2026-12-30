import { useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Clock3, Flag, Search, X, type LucideIcon } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button as Control } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog as DialogRoot, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Panel, PanelContent, PanelTitle, PanelHeader, PanelBody, PanelFooter } from './panel-layout';
import { getPanelAPI } from '../src/sdk';
import { Empty as EmptyState, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { SelectField } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/class-names';
import { dueText, priorityName, useDesk } from './desk';
import type { Task } from '@/service';

const variants = {
  plain: 'ghost',
  muted: 'secondary',
  border: 'outline',
  solid: 'default',
  danger: 'destructive',
} as const;
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon;
  variant?: keyof typeof variants;
  loading?: boolean;
  compact?: boolean;
};
export function Button({
  icon: Icon,
  variant = 'border',
  loading,
  compact,
  className = '',
  children,
  type = 'button',
  ...props
}: BtnProps) {
  return (
    <Control
      type={type}
      variant={variants[variant]}
      size={children ? (compact ? 'toolbar' : 'sm') : 'icon-toolbar'}
      {...props}
      disabled={props.disabled || loading}
      className={cn(
        'btn',
        variant === 'solid' && 'solid',
        variant === 'plain' && 'plain',
        compact && 'compact',
        className,
      )}
    >
      {loading ? <Spinner data-icon="inline-start" /> : Icon && <Icon aria-hidden data-icon="inline-start" />}
      {children}
    </Control>
  );
}
export function IconButton({
  label,
  icon,
  selected,
  ...props
}: BtnProps & { label: string; icon: LucideIcon; selected?: boolean }) {
  return (
    <Button
      variant={selected ? 'muted' : 'plain'}
      icon={icon}
      aria-label={label}
      title={label}
      {...props}
      className={'icon-button ' + (props.className || '')}
    />
  );
}
export function Avatar({ name, id = name, size = 34 }: { name: string; id?: string; size?: number }) {
  let n = 0;
  for (const c of id) n = (n * 31 + (c.codePointAt(0) || 0)) % 997;
  const initials = /\p{Script=Han}/u.test(name) ? Array.from(name).slice(-2).join('') : name.slice(0, 2).toUpperCase();
  return (
    <span
      aria-hidden
      className={'avatar tone-' + (n % 7)}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.355)) }}
    >
      {initials}
    </span>
  );
}
export function Tabs<T extends string>({
  value,
  options,
  change,
  label,
}: {
  value: string;
  options: readonly (readonly [T, string, number?])[];
  change: (s: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="tabs">
      {options.map(([k, name, count]) => (
        <Control variant="plain" key={k} type="button" aria-pressed={k === value} onClick={() => change(k)}>
          {name}
          {count !== undefined && <span>{count}</span>}
        </Control>
      ))}
    </div>
  );
}
export function SearchBox({
  value,
  onChange,
  hint = '搜索',
  label = hint,
}: {
  value: string;
  onChange: (s: string) => void;
  hint?: string;
  label?: string;
}) {
  return (
    <div className="search">
      <Search />
      <Input
        surface="embedded"
        data-search
        type="text"
        aria-label={label}
        placeholder={hint}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onChange('');
            e.currentTarget.blur();
          }
        }}
      />
      {value ? (
        <Control variant="plain" type="button" aria-label="清空搜索" onClick={() => onChange('')}>
          <X />
        </Control>
      ) : (
        <kbd>{/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'}K</kbd>
      )}
    </div>
  );
}
export function Select({
  id,
  value,
  label,
  options,
  change,
  disabled = false,
}: {
  value: string;
  label: string;
  id?: string;
  options: readonly (readonly [string, string])[];
  change: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="select">
      <SelectField
        id={id}
        size="sm"
        value={value}
        label={label}
        disabled={disabled}
        options={options.map(([value, label]) => ({ value, label }))}
        change={change}
      />
    </div>
  );
}
export function Toggle({
  checked,
  change,
  label,
  disabled = false,
}: {
  checked: boolean;
  change: () => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <Switch className="switch" aria-label={label} checked={checked} onCheckedChange={change} disabled={disabled} />
  );
}
export function Empty({
  icon: Icon,
  title,
  detail,
  children,
}: {
  icon: LucideIcon;
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <EmptyState className="empty">
      <Icon className="mb-2 size-8" strokeWidth={1.5} />
      <EmptyTitle>{title}</EmptyTitle>
      {detail && <EmptyDescription>{detail}</EmptyDescription>}
      {children && <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{children}</div>}
    </EmptyState>
  );
}
export function CheckCircle({ task, action }: { task: Task; action: () => void }) {
  const { pendingTasks } = useDesk();
  const pending = pendingTasks.has(task.id) || task.sync === 'pending';
  return (
    <span className="inline-grid shrink-0 place-items-center">
      <Checkbox
        className={cn(
          'task-check grid place-items-center rounded-full shadow-none [grid-area:1/1] data-[state=unchecked]:border-current dark:data-[state=unchecked]:border-current',
          pending && 'opacity-0!',
        )}
        checked={task.done}
        aria-label={(task.done ? '重新打开' : '完成') + ' ' + task.draft.title}
        onCheckedChange={action}
        data-rank={task.draft.priority}
        aria-busy={pending}
        disabled={pending || task.sync === 'uncertain'}
      />
      {pending && (
        <Spinner
          className="task-check pointer-events-none border-0 [grid-area:1/1]"
          data-rank={task.draft.priority}
          aria-label={'正在处理 ' + task.draft.title}
        />
      )}
    </span>
  );
}
export function Priority({ rank }: { rank: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs" data-rank={rank}>
      <Flag className="size-3.5" />
      {priorityName(rank)}
    </span>
  );
}
export function Due({ task }: { task: Task }) {
  const { now } = useDesk();
  return task.draft.due ? (
    <span className={'inline-flex items-center gap-1 ' + (!task.done && task.draft.due < now ? 'text-danger' : '')}>
      <Clock3 className="size-3.5" />
      {dueText(task.draft.due)}
    </span>
  ) : null;
}
export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      <div className="ml-auto flex min-w-0 items-center gap-2">{children}</div>
    </header>
  );
}
export function Dialog({
  title,
  children,
  footer,
  onSave,
  locked,
  error,
  presentation,
}: {
  title: string;
  children: ReactNode;
  footer: (save: () => void) => ReactNode;
  onSave: () => void;
  locked: boolean;
  error?: string;
  presentation?: 'dialog' | 'panel';
}) {
  const { show } = useDesk();
  const side = presentation === 'panel' || getPanelAPI().surface === 'page';
  const Root = side ? Panel : DialogRoot;
  const Content = side ? PanelContent : DialogContent;
  const Title = side ? PanelTitle : DialogTitle;
  const Header = side ? PanelHeader : 'div';
  const Body = side ? PanelBody : 'div';
  const Footer = side ? PanelFooter : 'footer';
  const form = useRef<HTMLFormElement>(null);
  const trigger = useRef(document.activeElement);
  // Work sandboxes panels without allow-forms. Chromium blocks native submission
  // before React receives a submit event, so invoke the action from the button.
  const save = () => {
    if (!locked && form.current?.reportValidity()) onSave();
  };
  return (
    <Root
      open
      onOpenChange={(open) => {
        if (!open && !locked) show(null);
      }}
    >
      <Content
        showClose={false}
        aria-describedby={undefined}
        className={side ? 'desk-rule-panel' : 'desk-dialog gap-0 overflow-hidden p-0'}
        onOpenAutoFocus={(event) => {
          const target = form.current?.querySelector<HTMLElement>('[data-initial]');
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const button = trigger.current;
          if (button instanceof HTMLElement && button.isConnected) button.focus({ preventScroll: true });
        }}
        onEscapeKeyDown={(event) => {
          // The first Escape belongs to the active search or selection, not the form.
          const active = document.activeElement;
          if (
            locked ||
            (active instanceof HTMLInputElement &&
              active.matches('[cmdk-input]') &&
              (active.value || active.getAttribute('aria-expanded') === 'true'))
          )
            event.preventDefault();
        }}
      >
        <form
          ref={form}
          className={side ? 'flex h-full min-h-0 flex-col' : undefined}
          onSubmit={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return;
            const text =
              e.target instanceof HTMLInputElement && e.target.type === 'text' && !e.target.matches('[cmdk-input]');
            if (e.metaKey || e.ctrlKey || text) {
              e.preventDefault();
              save();
            }
          }}
        >
          <Header className={side ? 'flex-row items-center justify-between gap-2 pr-5' : 'flex items-center justify-between px-6 pt-5 pb-3'}>
            <Title className={side ? 'min-w-0' : 'dialog-title text-lg font-semibold'}>{title}</Title>
            <IconButton
              icon={X}
              label={side ? '关闭' + title : '关闭对话框'}
              disabled={locked}
              onClick={() => show(null)}
            />
          </Header>
          <Body className={side ? 'rule-panel-body' : 'dialog-content'}>
            {children}
            {error && (
              <Alert variant="destructive">
                <AlertDescription className="wrap-anywhere">{error}</AlertDescription>
              </Alert>
            )}
          </Body>
          <Footer>{footer(save)}</Footer>
        </form>
      </Content>
    </Root>
  );
}
