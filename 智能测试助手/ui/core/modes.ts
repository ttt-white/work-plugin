import type { JSONValue, PanelAPI } from '../../src/sdk.ts';

export type Mode = 'trial' | 'web';
type Visibility = (value: { visible: boolean }) => void;
type Memory = { version: 1; mode: Mode; trial?: JSONValue; web?: JSONValue };

// Editors share a host connection and keep separate visibility and draft caches.
// Project-switch guards include unsaved edits from both editors.
export function createModes(work: PanelAPI) {
  const read = (): Memory => {
    try {
      const raw = work.pageState?.get();
      if (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.version === 1)
        return raw as unknown as Memory;
    } catch {
      // Opening an editor still works when the host cache is unavailable.
    }
    return { version: 1, mode: 'trial' };
  };
  let mode: Mode = read().mode === 'web' ? 'web' : 'trial';
  let visible = work.visible ?? true;
  const listeners = { trial: new Set<Visibility>(), web: new Set<Visibility>() };
  const blocked = { trial: false, web: false };
  const save = (memory: Memory) => work.pageState?.set(memory as unknown as JSONValue);
  const notify = () => {
    for (const key of ['trial', 'web'] as const)
      listeners[key].forEach((fn) => fn({ visible: visible && key === mode }));
  };
  const guard = async (options?: unknown) => {
    if (visible && work.host.has('work.setProjectSwitchBlocked'))
      return Reflect.apply(work.host.call, work.host, ['work.setProjectSwitchBlocked', {
        blocked: blocked.trial || blocked.web,
      }, options]);
  };
  const scope = (key: Mode): PanelAPI => new Proxy({} as PanelAPI, {
    get(_target, property) {
      const target = work;
      if (property === 'visible') return visible && mode === key;
      if (property === 'pageState') return work.pageState && {
        get: () => read()[key] ?? null,
        set: (value: JSONValue) => save({ ...read(), mode, [key]: value }),
      };
      if (property === 'host') return new Proxy({} as PanelAPI['host'], {
        get(_host, method) {
          const host = target.host;
          if (method === 'call') return (name: string, params?: unknown, options?: unknown) => {
            if (name === 'work.setProjectSwitchBlocked') {
              blocked[key] = !!(params as { blocked?: boolean })?.blocked;
              return guard(options);
            }
            return Reflect.apply(host.call, host, [name, params, options]);
          };
          const value = Reflect.get(host, method);
          return typeof value === 'function' ? value.bind(host) : value;
        },
      });
      if (property === 'on') return ((event: string, listener: Visibility) => {
        if (event !== 'visibility.changed') return Reflect.apply(target.on, target, [event, listener]);
        listeners[key].add(listener);
        return { dispose: () => listeners[key].delete(listener) };
      }) as PanelAPI['on'];
      const value = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return {
    initial: mode,
    trial: scope('trial'),
    web: scope('web'),
    select(next: Mode) {
      if (next === mode) return;
      mode = next;
      try { save({ ...read(), mode }); } catch {
        // Cache limits must not prevent switching between the two editors.
      }
      notify();
    },
    mount() {
      const subscription = work.on('visibility.changed', (value) => {
        visible = value.visible;
        notify();
        if (visible) void guard().catch(() => {});
      });
      const methods = work.on('host.methodsChanged', () => { void guard().catch(() => {}); });
      return () => { subscription.dispose(); methods.dispose(); };
    },
  };
}
