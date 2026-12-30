import { useService } from '../service';
import { botError, refreshBots } from '@/work/lib/use-bot-feed';
import { useShellFields } from '@/work/runtime';
import { type BotTaskBinding } from '@/contracts';
import { useLayoutEffect, useRef, useState } from 'react';

const starting = new Set<string>();
// Require an actual paint. Hidden React Activity pages clean up effects, but
// CSS maximization, a minimized window and modal overlays need their own guard.
export function useVisibleDispatch(task: BotTaskBinding, inMessages = false) {
  const BotService = useService();
  const host = useRef<HTMLDivElement>(null);
  const { shell } = useShellFields('expandedGroupId', 'botClose', 'orchestration', 'workspaceBusy');
  const [error, fail] = useState('');
  const [retry, again] = useState(0);
  const allowed =
    task.ready &&
    task.owner &&
    !task.scheduled &&
    (inMessages || !shell.expandedGroupId) &&
    !shell.botClose &&
    !shell.orchestration &&
    !shell.workspaceBusy;
  const { runId, taskId, dispatchId } = task.ref;
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !allowed || !dispatchId) return;
    let active = true,
      frame = 0,
      timer = 0;
    let request: AbortController | undefined;
    // A native preflight can outlive the paint that requested it. Only cancel
    // the pending acknowledgement, never a worker the scheduler has started.
    const cancel = () => request?.abort();
    const visibility = () => {
      if (document.hidden) cancel();
    };
    const isActive = () => active;
    const visible = () => {
      if (
        !active ||
        !el.isConnected ||
        document.hidden ||
        el.closest('[hidden],[inert],[aria-hidden=true]') ||
        !el.getClientRects().length
      )
        return false;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      const tree = el.getRootNode();
      const hit = (tree instanceof ShadowRoot ? tree : document).elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return hit !== null && el.contains(hit);
    };
    const acknowledge = async () => {
      if (!active) return;
      if (!visible() || starting.has(dispatchId)) {
        timer = window.setTimeout(check, 350);
        return;
      }
      starting.add(dispatchId);
      request = new AbortController();
      const { signal } = request;
      try {
        const started = await BotService.confirmPaneReady.with({ signal })({ runId, taskId, dispatchId });
        if (isActive() && !started) timer = window.setTimeout(check, 500);
      } catch (e) {
        if (!isActive()) return;
        if (signal.aborted) check();
        else fail(botError(e));
      } finally {
        request = undefined;
        starting.delete(dispatchId);
        refreshBots();
      }
    };
    function check() {
      if (!active) return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => void acknowledge());
      });
    }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', cancel);
    check();
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', cancel);
      cancel();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [allowed, runId, taskId, dispatchId, retry]);
  return {
    host,
    error,
    retry: () => {
      fail('');
      again((v) => v + 1);
    },
  };
}
