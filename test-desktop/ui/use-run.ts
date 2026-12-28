import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PanelAPI } from '../src/sdk.ts';
import { isActive, message, type Client, type Run } from './client.ts';

export function usePanelState(work: PanelAPI) {
  const [visible, show] = useState(work.visible !== false && !document.hidden);
  const [generation, change] = useState(0);
  useEffect(() => {
    let active = work.visible !== false;
    const state = () => show(active && !document.hidden);
    const visibility = work.on('visibility.changed', ({ visible }) => {
      active = visible;
      state();
    });
    const methods = work.on('host.methodsChanged', () => change((x) => x + 1));
    document.addEventListener('visibilitychange', state);
    state();
    return () => {
      visibility.dispose();
      methods.dispose();
      document.removeEventListener('visibilitychange', state);
    };
  }, [work]);
  return { visible, generation };
}

// Read-only recovery. Timeouts never trigger a second start or control action.
export function useRun(work: PanelAPI, client: Client, visible: boolean, generation: number) {
  const [run, setRun] = useState<Run | null>(null);
  const [error, fail] = useState('');
  const [pending, setPending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [tick, bump] = useState(0);
  const target = useRef<{ runId?: string; requestId?: string; current?: boolean }>({ current: true });
  const seq = useRef(0);
  // Retain only the opaque lookup key across a visibility or permission change.
  // A late reply cannot put the previous grant's data back on the screen.
  useLayoutEffect(() => {
    ++seq.current;
    setRun(null);
    setPending(false);
    setStopping(false);
    fail('');
  }, [visible, generation]);
  const refresh = useCallback(() => {
    ++seq.current;
    bump((n) => n + 1);
  }, []);
  const follow = useCallback(
    (next: { runId: string } | { requestId: string }) => {
      target.current = next;
      setPending(true);
      setRun(null);
      refresh();
    },
    [refresh],
  );
  useEffect(() => {
    if (!visible || !client.has('testing.runs.get')) return;
    let disposed = false,
      reading = false,
      again = false;
    let timer: number | undefined;
    async function read() {
      if (disposed) return;
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      window.clearTimeout(timer);
      const version = ++seq.current;
      try {
        const value = await client.get(target.current);
        if (disposed || version !== seq.current) return;
        if (!value && !target.current.current) throw Error('结果待核对，请刷新记录。系统不会重复发送操作。');
        setRun(value);
        setPending(false);
        fail('');
        if (value && isActive(value)) {
          target.current = { runId: value.runId };
          timer = window.setTimeout(read, 450);
        } else if (work.surface === 'panel') {
          target.current = { current: true };
          timer = window.setTimeout(read, 3000);
        }
      } catch (cause) {
        if (!disposed && version === seq.current) {
          // An unconfirmed lookup must not trap the user in a locked editor.
          // Keep the original request for manual refresh, never call start.
          setPending(false);
          if (/权限|授权|已变化|已更改|失效/.test(message(cause))) setRun(null);
          fail(target.current.requestId ? '结果待核对，请按原请求刷新。未重复发送。' : message(cause));
        }
      } finally {
        reading = false;
        if (again && !disposed) {
          again = false;
          void read();
        }
      }
    }
    const listener = work.on('testing.runs.changed', () => void read());
    void read();
    return () => {
      disposed = true;
      listener.dispose();
      window.clearTimeout(timer);
    };
  }, [work, client, visible, generation, tick]);
  async function stop() {
    if (!run || !isActive(run) || stopping) return;
    setStopping(true);
    try {
      await client.stop(run.runId);
      refresh();
    } catch (e) {
      fail(message(e));
    } finally {
      setStopping(false);
    }
  }
  return { run, error, pending, stopping, stop, refresh, follow, busy: isActive(run) || pending };
}
