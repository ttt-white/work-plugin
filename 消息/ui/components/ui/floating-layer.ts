// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { createContext, useCallback, useContext, useRef, type Ref, type RefObject } from 'react';
import { useComposedRefs } from 'radix-ui/internal';

export const FloatingLayerContext = createContext<RefObject<HTMLElement | null> | null>(null);

const floatingSurface =
  '[data-slot=popover-content], [data-slot=select-content], [role=dialog], [role=alertdialog], [role=menu], .work-dialog';

// Radix portals share document.body, so DOM inheritance cannot order nested
// surfaces. React context retains their owner across the portal boundary.
export function useFloatingLayer(forwardedRef?: Ref<HTMLDivElement>) {
  const owner = useContext(FloatingLayerContext);
  const element = useRef<HTMLDivElement>(null);
  const position = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;
      let active = node.ownerDocument.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      // Direct Radix dialogs outside our wrappers can still own a picker.
      let parent: Element | null = owner?.current ?? active?.closest(floatingSurface) ?? null;
      if (!parent || parent === node || node.contains(parent)) return;
      let parentZ = 0;
      while (parent && parent !== node.ownerDocument.body) {
        parentZ = Math.max(parentZ, Number.parseInt(getComputedStyle(parent).zIndex, 10) || 0);
        parent = parent.parentElement;
      }
      const ownZ = Number.parseInt(getComputedStyle(node).zIndex, 10) || 0;
      // Set during ref attachment, before Radix copies this value onto its
      // positioning wrapper. A later effect would leave that wrapper behind.
      if (parentZ >= ownZ) node.style.zIndex = String(parentZ + 1);
    },
    [owner],
  );
  return { ref: useComposedRefs(element, forwardedRef, position), owner: element };
}
