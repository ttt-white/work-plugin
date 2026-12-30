import { setTimeout as delay } from 'node:timers/promises';
import { RateLimitError, requestError } from './errors.ts';
import type { Tool } from './mcp.ts';

// Space request starts, cap concurrency and stop the queue on a 429. A write is
// never retried. New work requires another action after the cooldown expires.
export function limitCalls(call: Tool, spacing = 300, cooldown = 60_000): Tool {
  let active = 0,
    next = 0,
    paused = 0;
  const waiting: Array<() => void> = [];
  const check = () => {
    if (paused > Date.now()) throw new RateLimitError(Math.ceil((paused - Date.now()) / 1000));
  };
  return async (name, args, signal) => {
    signal.throwIfAborted();
    check();
    if (active >= 2)
      await new Promise<void>((resolve, reject) => {
        const resume = () => {
          signal.removeEventListener('abort', cancel);
          resolve();
        };
        const cancel = () => {
          const i = waiting.indexOf(resume);
          if (i >= 0) waiting.splice(i, 1);
          reject(signal.reason);
        };
        waiting.push(resume);
        signal.addEventListener('abort', cancel, { once: true });
      });
    else active++;
    try {
      check();
      const wait = Math.max(0, next - Date.now());
      next = Date.now() + wait + spacing;
      if (wait) await delay(wait, undefined, { signal });
      signal.throwIfAborted();
      check();
      try {
        return await call(name, args, signal);
      } catch (error) {
        const failure = requestError(error, signal);
        if (failure instanceof RateLimitError) paused = Date.now() + cooldown;
        throw failure;
      }
    } finally {
      const resume = waiting.shift();
      if (resume) resume();
      else active--;
    }
  };
}
