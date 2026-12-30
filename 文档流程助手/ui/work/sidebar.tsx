import { shortcutAction } from '@/work/lib/keyboard-bindings';
import { useSidebarPreferences } from '@/work/lib/use-sidebar-preferences';
import { shortcutCovered } from '@/work/lib/workbench-shortcuts';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/class-names';
import type { BotProfile, BotConversation } from '@/contracts';
import { Inbox, Settings } from 'lucide-react';
import {
  Activity,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { retryableLazy } from './shared/retryable-lazy';
import { SidebarResizeHandle } from './shared/sidebar-resize-handle';
import { SidebarToggleGlyph } from './shared/sidebar-toggle-glyph';
import type { PanelControls } from './panel';
import { useShellActions } from '@/work/runtime';
import BotSettingsView from './preferences';

const BotInboxPanel = memo(retryableLazy('收件箱', () => import('./inbox')));
const BotSettings = memo(BotSettingsView);
const tools = [
  ['inbox', '收件箱', Inbox],
  ['settings', 'Work Bot 设置', Settings],
] as const;
type Tool = (typeof tools)[number][0];
const initialWidth = 440;
const minWidth = 344;
function readWidth(value: unknown) {
  const width = value && typeof value === 'object' && 'width' in value && value.width;
  return { width: typeof width === 'number' && Number.isFinite(width) ? Math.max(minWidth, Math.round(width)) : initialWidth };
}

// The messages page owns its sidebar. It must never select a workspace tool,
// resize the Git panel or send a shortcut to the hidden workbench.
export function MessagesLayout({
  profiles,
  conversations,
  go,
  searchBox,
  escape,
  renderPanel,
  closePanel,
  closeConversation,
  conversation,
  children,
}: {
  profiles: BotProfile[];
  conversations: BotConversation[];
  go: (id: string, seq: number, summary?: string, reply?: boolean) => void;
  searchBox: RefObject<HTMLInputElement | null>;
  escape: () => void;
  renderPanel?: ((controls: PanelControls) => ReactNode) | undefined;
  closePanel: () => void;
  closeConversation?: (() => void) | undefined;
  conversation?: ReactNode;
  children: (docked: boolean) => ReactNode;
}) {
  const actions = useShellActions();
  const host = useRef<HTMLElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  const contentId = useId();
  const [active, setActive] = useState<Tool>('inbox');
  const [toolShown, show] = useState(false);
  const [visited, visit] = useState({ inbox: false, settings: false });
  const [expanded, expand] = useState(false);
  const [settingsTab, setSettingsTab] = useState('local');
  const [{ width: preferred }, saveSize] = useSidebarPreferences('work:messages-sidebar', readWidth);
  const [available, resize] = useState(0);
  useLayoutEffect(() => {
    const el = host.current!;
    const observer = new ResizeObserver(() => resize(el.clientWidth));
    resize(el.clientWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const single = available < 720;
  const shown = (toolShown || !!renderPanel) && !(closeConversation && single);
  const maxWidth = Math.max(minWidth, available - (available >= minWidth + 640 ? 640 : 360));
  const width = Math.min(preferred, maxWidth);
  const setWidth = useCallback(
    (size: number) => saveSize({ width: Math.max(minWidth, Math.min(maxWidth, size)) }),
    [maxWidth, saveSize],
  );
  const wide = shown && !closeConversation && (expanded || single);
  const reveal = useCallback(
    (next: Tool) => {
      closePanel();
      visit((prev) => ({ ...prev, [next]: true }));
      setActive(next);
      show(true);
    },
    [closePanel],
  );
  const inboxSettings = useCallback(() => {
    setSettingsTab('inbox');
    reveal('settings');
  }, [reveal]);
  function toggle(next: Tool) {
    if (shown && !renderPanel && active === next) show(false);
    else reveal(next);
  }
  const dismiss = useCallback(() => {
    closePanel();
    show(false);
    expand(false);
    visit((prev) => ({ ...prev, [active]: false }));
    if (active === 'settings') setSettingsTab('local');
  }, [closePanel, active]);
  const close = useCallback(
    (focus = true) => {
      dismiss();
      if (focus) toggleButton.current?.focus({ preventScroll: true });
    },
    [dismiss],
  );
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const tree = host.current?.getRootNode();
      const local = tree instanceof ShadowRoot ? tree : document;
      if (event.key === 'Escape' && local.querySelector('[data-bot-mentions]')) return;
      const shortcut = shortcutAction(event);
      if (shortcut === 'zoom-in' || shortcut === 'zoom-out' || shortcut === 'zoom-reset') {
        const target = event.target instanceof Element ? event.target : null;
        if (shortcutCovered() || target?.closest('.monaco-editor,.xterm,[role=dialog]')) return;
        event.preventDefault();
        actions.setChatFontSize(shortcut === 'zoom-reset' ? 'reset' : shortcut === 'zoom-in' ? 'increase' : 'decrease');
        return;
      }
      const toggleRight = shortcut === 'toggle-right';
      if (
        (event.key !== 'Escape' && !toggleRight && shortcut !== 'palette') ||
        shortcutCovered() ||
        (document.querySelector('[data-slot=popover-content],[role=listbox][data-state=open]') || local.querySelector('[data-slot=popover-content],[role=listbox][data-state=open]'))
      )
        return;
      if (shortcut === 'palette') {
        const field = searchBox.current;
        if (!field?.getClientRects().length) return;
        event.preventDefault();
        field.focus();
        field.select();
      } else if (toggleRight) {
        event.preventDefault();
        toggle(active);
        toggleButton.current?.focus({ preventScroll: true });
      } else if (closeConversation) {
        event.preventDefault();
        closeConversation();
      } else if (shown) {
        event.preventDefault();
        close();
      } else escape();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const toggleSize = useCallback(() => expand((v) => !v), []);
  const controls = useMemo(() => ({ expanded, toggleSize, close: dismiss }), [expanded, toggleSize, dismiss]);
  const open = useCallback(
    (id: string, seq: number, summary?: string, reply?: boolean) => {
      close(false);
      go(id, seq, summary, reply);
    },
    [close, go],
  );
  return (
    <main
      aria-label="消息"
      ref={host}
      data-rail-page=""
      data-docked={shown && !wide}
      className="group/messages @container/bot-page relative flex min-h-0 min-w-0 flex-1"
    >
      <div
        className={cn(
          '@container/messages flex min-h-0 min-w-0 flex-1 flex-col',
          shown ? '[--bot-header-end:8px]' : '[--bot-header-end:calc(124px+var(--mygo-titlebar-inset-right,0px))]',
          wide && 'hidden',
        )}
      >
        {conversation}
        <Activity mode={conversation ? 'hidden' : 'visible'}>{children(shown && !wide)}</Activity>
      </div>
      <aside
        data-bot-sidebar=""
        data-open={shown}
        aria-label="消息右侧栏"
        className={cn(
          'flex min-h-0 min-w-0 shrink-0',
          shown ? 'relative' : 'absolute top-0 right-0 z-10 h-(--app-header-height)',
          wide && 'w-full',
        )}
        style={shown && !wide ? { width } : undefined}
      >
        {shown && !wide && (
          <SidebarResizeHandle
            side="right"
            controls={contentId}
            minWidth={minWidth}
            width={width}
            maxWidth={maxWidth}
            defaultWidth={initialWidth}
            setWidth={setWidth}
          />
        )}
        <div className={cn(shown ? 'app-right-column' : 'flex flex-col')}>
          <div className={cn('app-right-header', !shown && 'border-b-0!')}>
            <div
              className={cn('app-right-activity-strip max-[380px]:pl-0!', wide && 'justify-end', !shown && 'flex-none!')}
              role="group"
              aria-label="消息面板工具"
            >
              {tools.map(([id, title, Icon]) => {
                const current = shown && !renderPanel && active === id;
                return (
                  <Button
                    type="button"
                    key={id}
                    variant="plain"
                    aria-label={title}
                    tooltip
                    tooltipSide="bottom"
                    aria-controls={contentId}
                    data-active={current}
                    aria-expanded={current}
                    className="app-right-activity-btn group w-9! select-none max-[380px]:w-6!"
                    onClick={() => toggle(id)}
                  >
                    <span className="app-right-activity-icon group-focus-visible:ring-ring size-7! group-focus-visible:ring-1 max-[380px]:size-6!">
                      <Icon />
                    </span>
                  </Button>
                );
              })}
            </div>
            <div className="app-right-header-actions">
              <Button
                ref={toggleButton}
                type="button"
                variant="plain"
                className="sidebar-toggle mr-1 max-[380px]:mr-0 max-[380px]:w-6! max-[380px]:px-1!"
                aria-label="切换消息右侧栏"
                tooltip={shown ? '折叠右侧栏' : '展开右侧栏'}
                shortcut="toggle-right"
                tooltipSide="bottom"
                aria-controls={contentId}
                aria-expanded={shown}
                onClick={() => (renderPanel ? close() : toggle(active))}
              >
                <SidebarToggleGlyph side="right" />
              </Button>
            </div>
          </div>
          <div
            id={contentId}
            data-bot-panel={shown ? (renderPanel ? 'detail' : active) : undefined}
            className={cn('app-right-panel-card @container/panel min-w-0', !shown && 'hidden')}
          >
            {renderPanel?.(controls)}
            {visited.inbox && (
              <Activity mode={shown && !renderPanel && active === 'inbox' ? 'visible' : 'hidden'}>
                <BotInboxPanel
                  profiles={profiles}
                  conversations={conversations}
                  controls={controls}
                  open={open}
                  settings={inboxSettings}
                  loadingFallback={
                    <p role="status" className="text-muted-foreground m-auto text-sm">
                      正在打开收件箱…
                    </p>
                  }
                  onLoadErrorClose={controls.close}
                />
              </Activity>
            )}
            {visited.settings && (
              <Activity mode={shown && !renderPanel && active === 'settings' ? 'visible' : 'hidden'}>
                <BotSettings profiles={profiles} controls={controls} go={open} tab={settingsTab} choose={setSettingsTab} />
              </Activity>
            )}
          </div>
        </div>
      </aside>
    </main>
  );
}
