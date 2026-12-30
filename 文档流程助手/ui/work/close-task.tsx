import { botError, useControlBot } from '@/work/lib/use-bot-feed';
import { useShellActions } from '@/work/runtime';
import { Button } from '@/components/ui/button';
import { Panel, PanelContent, PanelDescription, PanelFooter, PanelTitle, PanelHeader, PanelBody } from '../panel-layout';
import type { BotTaskBinding } from '@/contracts';
import { useState } from 'react';

export function CloseTask({ task }: { task: BotTaskBinding }) {
  const actions = useShellActions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const queued = task.owner && !task.scheduled && task.status === 'queued';
  const close = (hide: boolean) => actions.resolveBotClose(task, hide);
  async function dismiss(stop: boolean) {
    setBusy(true);
    try {
      if (stop || queued) await controlBot(task.ref, stop ? 'stop' : 'defer');
      close(true);
    } catch (e) {
      setError(botError(e));
      setBusy(false);
    }
  }
  const controlBot = useControlBot();
  return (
    <Panel
      open
      onOpenChange={(open) => {
        if (!open && !busy) close(false);
      }}
    >
      <PanelContent showClose={false} >
        <PanelHeader>
          <PanelTitle>关闭 {task.name} 的任务窗格？</PanelTitle>
          <PanelDescription>
            {queued ? '任务还在排队，收起后需要从消息话题恢复窗格才能启动。' : '收起后任务会继续执行，可从消息话题恢复。'}
            停止任务会影响依赖它的后续任务。
          </PanelDescription>
        </PanelHeader>
        <PanelBody>
          {error && (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          )}
        </PanelBody>
        <PanelFooter className="flex-wrap">
          <Button size="sm" disabled={busy} onClick={() => void dismiss(false)}>
            {queued ? '收起并等待' : '收起并继续'}
          </Button>
          <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => void dismiss(true)}>
            停止任务
          </Button>
          <Button size="sm" variant="ghost-muted" disabled={busy} onClick={() => close(false)}>
            取消
          </Button>
        </PanelFooter>
      </PanelContent>
    </Panel>
  );
}
