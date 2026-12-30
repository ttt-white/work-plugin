import { useService } from '../service';
import { MDVerification } from '../md-verification';
import { refreshBots, useBotVersion } from '@/work/lib/use-bot-feed';
import { useScopedRead } from '@/work/lib/use-scoped-read';
import { Button } from '@/components/ui/button';
import { type BotTaskBinding } from '@/contracts';
import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { TaskConversation } from './task-pane';

export default function WorkspaceTask({ task, close }: { task: BotTaskBinding; close: () => void }) {
  const BotService = useService();
  const version = useBotVersion();
  const read = useCallback((signal: AbortSignal) => BotService.readTopic.with({ signal })(task.topicId, 0), [task.topicId]);
  const { value: topic, error } = useScopedRead(true, read, version, task.topicId);
  const current = topic?.tasks.find((row) => row.ref.runId === task.ref.runId && row.ref.taskId === task.ref.taskId) ?? task;
  const [deliveryOpen, setDelivery] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const scope = current.target ?? current.scope;
  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    if (current.completedAt) return;
    const timer = window.setInterval(refreshBots, 4000);
    return () => clearInterval(timer);
  }, [current.completedAt]);
  return (
    <section
      aria-label="工作区对话"
      data-bot-workspace-task={current.ref.dispatchId}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="app-right-toolbar h-9! min-h-9! shrink-0 gap-2! border-b border-(--work-divider) pr-[var(--bot-header-end,8px)]! select-none [--app-region:drag] [&_button]:[--app-region:no-drag]">
        <h2 className="shrink-0 text-xs font-medium">工作区对话</h2>
        <span className="min-w-0 flex-1 truncate text-xs" title={current.prompt}>
          {current.name} · {current.prompt}
        </span>
        <Button
          ref={closeButton}
          variant="ghost-muted"
          size="icon-toolbar"
          aria-label="关闭工作区对话"
          tooltip="关闭工作区对话 (Esc)"
          onClick={close}
        >
          <X />
        </Button>
      </header>
      <p
        className="text-muted-foreground shrink-0 truncate border-b border-(--work-divider) px-4 py-2 text-xs"
        title={scope.workspacePath}
      >
        {scope.workspacePath}
        {scope.branch && ' · ' + scope.branch}
      </p>
      {error && (
        <p role="alert" className="text-destructive px-4 py-2 text-xs">
          {error}
        </p>
      )}
      <MDVerification task={current}/>
      <TaskConversation
        key={current.ref.dispatchId}
        task={current}
        deliveryOpen={deliveryOpen}
        setDelivery={setDelivery}
        inMessages
      />
    </section>
  );
}
