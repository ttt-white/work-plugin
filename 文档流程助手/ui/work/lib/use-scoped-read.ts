import { useEffect, useMemo, useState } from 'react';

// A result belongs to the request that produced it, even on the render before
// the replacement effect runs. Only keep a successful same-scope result
// visible during a refresh. Old results must never leak across.
export function useScopedRead<T>(enabled: boolean, load: (signal: AbortSignal) => Promise<T>, version: unknown, scope?: string) {
  const request = useMemo(() => ({ enabled, load, version, scope }), [enabled, load, version, scope]);
  const [result, setResult] = useState<{ request: typeof request; value?: T; error?: string }>();
  useEffect(() => {
    if (!request.enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    void request.load(signal).then(
      (value) => {
        if (!signal.aborted) setResult({ request, value });
      },
      (error) => {
        if (!signal.aborted) setResult({ request, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => controller.abort();
  }, [request]);
  const current = result?.request === request;
  return {
    value: current || (scope !== undefined && result?.request.scope === scope) ? result?.value : undefined,
    error: current ? result?.error : undefined,
    loading: enabled && !current,
  };
}
