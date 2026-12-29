import { ActionPopover } from '@/components/ui/action-popover';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { itemKey, type Saved } from '../shared/protocol.ts';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        onCloseAutoFocus={restore}
        showClose={false}
        className="h-[min(650px,86dvh)] w-[min(480px,92vw)] gap-0 overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">按 Esc 返回工单。</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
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
