import { ActionPopover } from '@/components/ui/action-popover';
import { createRoot } from 'react-dom/client';
import { useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { AlertCircle, Check, ChevronRight, CircleAlert, RefreshCw, Square, X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Panel, PanelContent, PanelHeader, PanelTitle, PanelDescription, PanelBody, PanelFooter } from './panel-layout';
import { getPanelAPI, type PanelAPI } from '../src/sdk.ts';
import trialIcon from '../src/test-trial.svg?inline';
import { TrialSession, type TrialState } from './core/session.ts';
import { cn } from '@/lib/class-names';
import './theme.css';
import './plugin.css';

export type ScreenProps = { session: TrialSession; state: TrialState };
export type Overlay =
  | 'environment'
  | 'review'
  | 'import'
  | 'save'
  | 'export'
  | 'cases'
  | 'history'
  | 'new'
  | 'summary'
  | 'detach'
  | 'compare';
export type Open = (name: Overlay) => void;
export function TrialIcon({ compact = false }: { compact?: boolean }) {
  return <img src={trialIcon} alt="" aria-hidden className={cn('shrink-0', compact ? 'size-4' : 'size-5')} />;
}

export function mount(Screen: ComponentType<ScreenProps>, surface: 'panel' | 'page') {
  let work: PanelAPI;
  try {
    work = getPanelAPI();
  } catch {
    // A raw HTML preview can edit text but it must never simulate a grant or a run.
    const subscribe = () => ({ dispose() {} });
    work = {
      surface,
      api: { major: 1, minor: 0 },
      host: { has: () => false },
      on: subscribe,
      storage: { onDidChange: subscribe },
    } as unknown as PanelAPI;
  }
  function Root() {
    const [session] = useState(() => new TrialSession(work));
    const state = useSyncExternalStore(session.subscribe, session.snapshot);
    useEffect(() => session.mount(), [session]);
    return (
      <TooltipProvider delayDuration={350}>
        {state.loading ? (
          <div className="grid min-h-56 place-items-center text-muted-foreground" role="status">
            <Spinner />
            <span className="sr-only">正在读取项目草稿</span>
          </div>
        ) : (
          <Screen session={session} state={state} key={state.workspace} />
        )}
      </TooltipProvider>
    );
  }
  createRoot(document.getElementById('root')!).render(<Root />);
}
export const timeLabel = (t: number) =>
  t
    ? new Date(t).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '时间未知';
export function Modal({
  title,
  description,
  children,
  footer,
  close,
  wide = false,
  locked = false,
  lightweight = false,
}: {
  title: string;
  description: string;
  children?: ReactNode;
  footer?: ReactNode;
  close: () => void;
  wide?: boolean;
  lightweight?: boolean;
  locked?: boolean;
}) {
  const [previous] = useState(() => document.activeElement);
  if (lightweight) return <ActionPopover title={title} description={description} close={close} locked={locked}>
    {children}
    {footer && <div className="flex flex-wrap justify-end gap-2 border-t pt-3">{footer}</div>}
  </ActionPopover>;
  return (
    <Panel
      open
      onOpenChange={(v) => {
        if (!v && !locked) close();
      }}
    >
      <PanelContent
        wide={wide}
        showClose={!locked}
        onCloseAutoFocus={(e) => {
          if (previous instanceof HTMLElement && previous.isConnected) {
            e.preventDefault();
            previous.focus({ preventScroll: true });
          }
        }}
      >
        <PanelHeader>
          <PanelTitle>{title}</PanelTitle>
          <PanelDescription>{description}</PanelDescription>
        </PanelHeader>
        <PanelBody>{children}</PanelBody>
        {footer && <PanelFooter>{footer}</PanelFooter>}
      </PanelContent>
    </Panel>
  );
}
export function AlertText({ children, danger = false }: { children: ReactNode; danger?: boolean }) {
  return (
    <Alert variant={danger ? 'destructive' : 'default'} className="items-start">
      <CircleAlert />
      <AlertDescription className="min-w-0 text-xs leading-5 [overflow-wrap:anywhere]">{children}</AlertDescription>
    </Alert>
  );
}
export function Messages({ session, state, open }: ScreenProps & { open?: Open }) {
  const { error, notice, syncError, draftError, conflict } = state;
  if (!error && !notice && !syncError && !draftError && !conflict) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {(error || notice) && (
        <Alert
          variant={error ? 'destructive' : 'default'}
          role={error ? 'alert' : 'status'}
          className="flex items-start gap-2 py-1.5 pr-1"
        >
          {error ? <AlertCircle className="shrink-0" /> : <Check className="shrink-0 text-status-success" />}
          <AlertDescription className="min-w-0 flex-1 text-xs leading-5 [overflow-wrap:anywhere]">
            {error || notice}
          </AlertDescription>
          <Button size="icon-xs" variant="ghost-muted" aria-label="关闭提示" onClick={session.dismiss}>
            <X data-icon="inline-start" />
          </Button>
        </Alert>
      )}
      {(draftError || conflict) && (
        <AlertText>
          {draftError || '另一页面更新了项目草稿，请选择保留哪一份。'}
          <span className="mt-1 flex flex-wrap gap-1">
            <Button size="xs" variant="outline" disabled={!!state.busy} onClick={() => void session.refresh(true)}>
              <RefreshCw data-icon="inline-start" />
              {conflict && state.workspace && state.dirty ? '读取项目版本' : '重新读取'}
            </Button>
            {state.workspace && state.dirty && conflict && (
              <Button size="xs" variant="outline" onClick={() => void session.flush(true).catch(session.report)}>
                保留本页修改
              </Button>
            )}
          </span>
        </AlertText>
      )}
      {syncError && (
        <AlertText>
          {syncError}
          <span className="mt-1 flex flex-wrap gap-1">
            <Button size="xs" variant="outline" onClick={() => void session.sync()}>
              重新查询
            </Button>
            {state.needsLookup && open && (
              <Button size="xs" variant="ghost" onClick={() => open('detach')}>
                核对原请求
                <ChevronRight data-icon="inline-end" />
              </Button>
            )}
          </span>
        </AlertText>
      )}
    </div>
  );
}
export function Stop({ session, state }: ScreenProps) {
  const ticket = state.project.ticket;
  if (!ticket) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      className="text-destructive"
      disabled={!ticket.runId || ticket.stopping || !!state.busy || state.project.latest?.status === 'stopping'}
      onClick={() => void session.stop()}
    >
      {ticket.stopping || !ticket.runId || state.busy === 'stop' ? (
        <Spinner data-icon="inline-start" />
      ) : (
        <Square className="size-3 fill-current" data-icon="inline-start" />
      )}
      {ticket.stopping ? '停止中' : !ticket.runId ? '等待批次号' : '停止'}
    </Button>
  );
}
export function SaveStatus({ state }: { state: TrialState }) {
  const text =
    state.conflict || !state.workspace
      ? '仅在本页'
      : state.draftError
        ? '未保存'
        : state.dirty
          ? '保存中…'
          : '草稿已保存';
  return (
    <span role="status" className="flex items-center gap-1 text-xs text-muted-foreground">
      {text === '草稿已保存' && <Check className="size-3.5" aria-hidden />}
      {text}
    </span>
  );
}
export function Summary({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="flex min-w-0 flex-col gap-2.5 rounded-lg border bg-muted/25 p-3.5 text-[13px] leading-5">
      {items.map(([label, content]) => (
        <div className="grid min-w-0 grid-cols-[4.25rem_minmax(0,1fr)] gap-2" key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{content}</dd>
        </div>
      ))}
    </dl>
  );
}
