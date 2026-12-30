// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
/** Keep the initiating button even in Safari, where pointer clicks do not focus it. */
let latest: { element: WeakRef<HTMLElement>; rect: DOMRect } | undefined;

export function rememberActionTrigger(element: HTMLElement) {
  latest = { element: new WeakRef(element), rect: element.getBoundingClientRect() };
}

export function actionTrigger() {
  const element = latest?.element.deref();
  if (element?.isConnected) return { element, rect: element.getBoundingClientRect() };
  const focused =
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  return { element: focused, rect: focused?.getBoundingClientRect() ?? latest?.rect ?? new DOMRect(16, 16, 1, 1) };
}
