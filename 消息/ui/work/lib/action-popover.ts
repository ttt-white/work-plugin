export type ActionPopoverAnchor = { trigger: HTMLElement | null; rect: DOMRect };

function visible(node: HTMLElement | null | undefined): node is HTMLElement {
  if (!node?.isConnected) return false;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

// Capture before a menu unmounts or an async command starts.
export function actionPopoverAnchor(trigger?: HTMLElement | null): ActionPopoverAnchor {
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const candidate = trigger ?? focused;
  const target =
    (visible(candidate) && candidate !== document.body && !candidate.closest('[role=menu], [data-slot=dialog-content]')
      ? candidate
      : null) ??
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-active-group] [data-tab-group-strip-id] button, [data-tab-group-strip-id] button, [aria-label="新建工作区"]',
      ),
    ).find(visible) ??
    null;
  return { trigger: target, rect: target?.getBoundingClientRect() ?? new DOMRect(16, 72, 0, 0) };
}

export function menuPopoverAnchor(point: {
  trigger?: HTMLElement | null;
  clientX: number;
  clientY: number;
}): ActionPopoverAnchor {
  return {
    trigger: point.trigger ?? null,
    rect: point.trigger?.getBoundingClientRect() ?? new DOMRect(point.clientX, point.clientY, 0, 0),
  };
}

export function panePopoverAnchor(groupId: string): ActionPopoverAnchor {
  const pane = Array.from(document.querySelectorAll<HTMLElement>('[data-tab-group-id]')).find(
    (node) => node.dataset['tabGroupId'] === groupId,
  );
  const trigger =
    pane &&
    Array.from(
      pane.querySelectorAll<HTMLElement>(
        '[data-tab-group-strip-id] button, [data-native-chat-workspace] button, [data-keep-pane-focus]',
      ),
    ).find(visible);
  if (trigger) return actionPopoverAnchor(trigger);
  if (visible(pane)) {
    const rect = pane.getBoundingClientRect();
    return { trigger: null, rect: new DOMRect(rect.left + 8, rect.top + 8, 0, 0) };
  }
  return actionPopoverAnchor();
}
