// Share one observer across resized labels, including virtualized rows and cells.
const labels = new WeakMap<Element, string>();
let observer: ResizeObserver | undefined;

export function titleOnOverflow(text: string | undefined) {
  if (!text) return undefined;
  return (element: HTMLElement | null) => {
    if (!element) return;
    observer ??= new ResizeObserver((entries) => {
      for (const { target, contentRect } of entries) {
        // Reading scrollWidth in a hidden Suspense tree forces another layout
        // during WebKit's notification. It will notify again once visible.
        if (!contentRect.width && !contentRect.height) continue;
        const label = labels.get(target);
        if (!label) continue;
        if (target.scrollWidth > target.clientWidth || target.scrollHeight > target.clientHeight) {
          target.setAttribute('title', label);
        } else {
          target.removeAttribute('title');
        }
      }
    });
    labels.set(element, text);
    observer.observe(element);
    return () => {
      observer?.unobserve(element);
      labels.delete(element);
      element.removeAttribute('title');
    };
  };
}
