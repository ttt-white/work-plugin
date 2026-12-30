// Generated from packages/work-ui. Edit the source, then run pnpm ui:sync.
import { useRef, type HTMLAttributes } from 'react';

// Some system WebViews report only keyCode 229 while a candidate window is open.
// Keep those keystrokes in the field while still forwarding its composition events.
export function useImeTextField<T extends HTMLInputElement | HTMLTextAreaElement>({
  onBlur,
  onCompositionStart,
  onCompositionEnd,
  onKeyDown,
}: HTMLAttributes<T>): HTMLAttributes<T> {
  const composing = useRef(false);
  return {
    onCompositionStart(event) {
      composing.current = true;
      onCompositionStart?.(event);
    },
    onCompositionEnd(event) {
      composing.current = false;
      onCompositionEnd?.(event);
    },
    onBlur(event) {
      composing.current = false;
      onBlur?.(event);
    },
    onKeyDown(event) {
      if (
        composing.current ||
        event.nativeEvent.isComposing ||
        event.keyCode === 229 ||
        event.nativeEvent.keyCode === 229 ||
        event.key === 'Process'
      ) {
        event.stopPropagation();
        return;
      }
      onKeyDown?.(event);
    },
  };
}
