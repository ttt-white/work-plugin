import { ActionPopover } from '@/components/ui/action-popover';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { itemKey, type Saved } from '../shared/protocol.ts';

import { Button } from '@/components/ui/button';
import { Panel, PanelContent, PanelDescription, PanelTitle } from './panel-layout';

// These dialogs are conditionally mounted and have no Radix DialogTrigger.
// Capture keyboard focus before the portal moves it to the first form field.
export function useDialogReturnFocus() {
  const [trigger] = useState(() => document.activeElement);
  return (event: Event) => {
    if (!(trigger instanceof HTMLElement) || trigger === document.body || !trigger.isConnected) return;
    event.preventDefault();
    trigger.focus({ preventScroll: true });
  };
}

export function PageDialog({ title, close, children, lightweight = false }: { title: string; close: () => void; children: ReactNode; lightweight?: boolean }) {
  const restore = useDialogReturnFocus();
  if (lightweight) return <ActionPopover title={title} close={close} className="w-96 p-3"><div className="flex min-h-0 flex-col">{children}</div></ActionPopover>;
  return (
    <Panel
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <PanelContent
        onCloseAutoFocus={restore}
        showClose={false}
      >
        <PanelTitle className="sr-only">{title}</PanelTitle>
        <PanelDescription className="sr-only">按 Esc 返回工单。</PanelDescription>
        {children}
      </PanelContent>
    </Panel>
  );
}

export function DetailActions({
  rows,
  current,
  show,
  close,
}: {
  rows: Saved[];
  current: Saved;
  show: (row: Saved) => void;
  close: () => void;
}) {
  const index = rows.findIndex((row) => itemKey(row) === itemKey(current));
  const prev = rows[index - 1];
  const next = index >= 0 && rows[index + 1];
  return (
    <>
      <Button
        variant="ghost-muted"
        size="icon-toolbar"
        type="button"
        title="上一条"
        aria-label="上一条"
        disabled={!prev}
        onClick={() => prev && show(prev)}
      >
        <ChevronUp data-icon="inline-start" />
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-toolbar"
        type="button"
        title="下一条"
        aria-label="下一条"
        disabled={!next}
        onClick={() => next && show(next)}
      >
        <ChevronDown data-icon="inline-start" />
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-toolbar"
        type="button"
        title="关闭详情"
        aria-label="关闭详情"
        onClick={close}
      >
        <X data-icon="inline-start" />
      </Button>
    </>
  );
}
