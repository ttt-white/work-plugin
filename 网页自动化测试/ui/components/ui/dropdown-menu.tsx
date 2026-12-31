// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import * as React from 'react';
import { flushSync } from 'react-dom';
import { CheckIcon, ChevronRightIcon, CircleIcon } from 'lucide-react';
import * as DropdownMenuPrimitive from 'radix-ui/dropdown-menu';

import { cn } from './class-names';
import { FloatingLayerContext, useFloatingLayer } from './floating-layer';

const MENU_SURFACE_CLASS = 'work-menu';

const ROW_BASE =
  'relative flex min-h-7 min-w-0 cursor-default items-center gap-2 rounded-md px-2.5 py-1.5 text-form leading-4 font-normal wrap-anywhere outline-hidden select-none [&_svg]:pointer-events-none [&_svg]:shrink-0';
const ROW_FOCUS = 'focus:bg-accent focus:text-accent-foreground';
const ROW_DISABLED = 'data-[disabled]:pointer-events-none data-[disabled]:opacity-40';
const ROW_ICON =
  "[&_svg:not([class*='size-'])]:size-[15px] [&_svg:not([class*='text-'])]:text-muted-foreground [&_svg]:stroke-[1.5]";

const DropdownMenuCloseContext = React.createContext<() => void>(() => {});
const DropdownMenuSubContext = React.createContext<{ open: boolean; change: (open: boolean) => void } | null>(null);

function DropdownMenu({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen ?? false);
  const open = controlledOpen ?? uncontrolled;
  const setOpen = React.useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) {
        setUncontrolled(next);
      }
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );
  const close = React.useCallback(() => setOpen(false), [setOpen]);
  return (
    <DropdownMenuCloseContext value={close}>
      <DropdownMenuPrimitive.Root data-slot="dropdown-menu" modal={false} {...props} open={open} onOpenChange={setOpen} />
    </DropdownMenuCloseContext>
  );
}

function useDropdownMenuClose(): () => void {
  return React.useContext(DropdownMenuCloseContext);
}

function DropdownMenuTrigger(props: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

function DropdownMenuContent({
  ref,
  className,
  sideOffset = 4,
  collisionPadding = 8,
  children,
  onCloseAutoFocus,
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content> & {
  // Forwarded by Radix Menu to the opening FocusScope.
  onOpenAutoFocus?: (event: Event) => void;
}) {
  const layer = useFloatingLayer(ref);
  return (
    <FloatingLayerContext value={layer.owner}>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          ref={layer.ref}
          data-slot="dropdown-menu-content"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          sideOffset={sideOffset}
          collisionPadding={collisionPadding}
          className={cn(
            'scrollbar-sleek z-[70] max-h-(--radix-dropdown-menu-content-available-height) max-w-(--radix-dropdown-menu-content-available-width) min-w-[min(11rem,var(--radix-dropdown-menu-content-available-width))] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto overscroll-contain',
            MENU_SURFACE_CLASS,
            className,
          )}
          {...props}
          onEscapeKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) event.preventDefault();
            else onEscapeKeyDown?.(event);
          }}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event);
            // Radix restores focus after the exit animation. A newer picker or
            // editor may already own it by then. Keep the normal Esc fallback.
            const menu = event.currentTarget;
            if (event.defaultPrevented || !(menu instanceof HTMLElement)) return;
            const doc = menu.ownerDocument;
            const focused = doc.activeElement;
            if (focused && focused !== doc.body && focused !== doc.documentElement && !menu.contains(focused))
              event.preventDefault();
          }}
        >
          {children}
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </FloatingLayerContext>
  );
}

function DropdownMenuItem({
  className,
  variant,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & { variant?: 'destructive' | 'default' }) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-variant={variant}
      className={cn(
        ROW_BASE,
        ROW_FOCUS,
        ROW_DISABLED,
        ROW_ICON,
        'dark:data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 dark:data-[variant=destructive]:focus:bg-destructive/20 data-[variant=destructive]:text-[color-mix(in_srgb,var(--destructive)_78%,black)] data-[variant=destructive]:*:[svg]:text-current!',
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(ROW_BASE, ROW_FOCUS, ROW_DISABLED, 'pl-8', className)}
      {...props}
    >
      <span className="pointer-events-none absolute left-2.5 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-3.5" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  );
}

function DropdownMenuRadioGroup(props: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return <DropdownMenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}

function DropdownMenuRadioItem({
  className,
  children,
  indicator = 'dot',
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem> & {
  indicator?: 'dot' | 'check';
}) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(
        ROW_BASE,
        ROW_FOCUS,
        ROW_DISABLED,
        "[&_svg:not([class*='size-'])]:size-3.5",
        'py-[5px] pr-2.5 pl-8',
        className,
      )}
      {...props}
    >
      <span className="pointer-events-none absolute left-2.5 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          {indicator === 'check' ? <CheckIcon className="size-3.5" /> : <CircleIcon className="size-2 fill-current" />}
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  );
}

function DropdownMenuLabel({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      className={cn('text-2xs text-muted-foreground px-2.5 pt-[5px] pb-[3px] font-semibold', className)}
      {...props}
    />
  );
}

function DropdownMenuSeparator({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn('work-menu-separator', className)}
      {...props}
    />
  );
}

function DropdownMenuSub({
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen);
  const open = controlledOpen ?? uncontrolled;
  const change = React.useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setUncontrolled(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );
  return (
    <DropdownMenuSubContext value={{ open, change }}>
      <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} open={open} onOpenChange={change} />
    </DropdownMenuSubContext>
  );
}

function DropdownMenuSubTrigger({
  className,
  children,
  onPointerEnter,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger>) {
  const submenu = React.useContext(DropdownMenuSubContext);
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      className={cn(
        ROW_BASE,
        ROW_FOCUS,
        ROW_DISABLED,
        ROW_ICON,
        'data-[state=open]:bg-accent data-[state=open]:text-accent-foreground',
        className,
      )}
      {...props}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        if (event.defaultPrevented || props.disabled || event.pointerType !== 'mouse' || !submenu || submenu.open) return;
        event.currentTarget.focus({ preventScroll: true });
        // Commit before Radix's pointermove handler: no hover timer, while its
        // focus navigation, sibling switching and pointer grace area stay intact.
        flushSync(() => submenu.change(true));
      }}
    >
      {children}
      <ChevronRightIcon className="ml-auto size-3.5 opacity-70" />
    </DropdownMenuPrimitive.SubTrigger>
  );
}

function DropdownMenuSubContent({
  ref,
  className,
  collisionPadding = 8,
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  const layer = useFloatingLayer(ref);
  return (
    <FloatingLayerContext value={layer.owner}>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.SubContent
          ref={layer.ref}
          data-slot="dropdown-menu-sub-content"
          collisionPadding={collisionPadding}
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className={cn(
            'scrollbar-sleek z-[70] max-h-(--radix-dropdown-menu-content-available-height) max-w-(--radix-dropdown-menu-content-available-width) min-w-[min(11rem,var(--radix-dropdown-menu-content-available-width))] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto overscroll-contain',
            MENU_SURFACE_CLASS,
            className,
          )}
          {...props}
          onEscapeKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) event.preventDefault();
            else onEscapeKeyDown?.(event);
          }}
        />
      </DropdownMenuPrimitive.Portal>
    </FloatingLayerContext>
  );
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn('text-muted-foreground ml-auto pl-4 text-xs tracking-wider tabular-nums', className)}
      {...props}
    />
  );
}

function DropdownMenuGroup(props: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}
export {
  DropdownMenu,
  DropdownMenuGroup,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  useDropdownMenuClose,
};
