export type Values = Record<string, string>;
export type Review = { ticket: string; title: string; detail: string; form: '' | 'model' | 'login' };
export class Reviews {
  private value?: Review;
  private finish?: (fields?: Values) => void;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.value;
  answer = (fields?: Values) => {
    const finish = this.finish;
    this.value = undefined;
    this.finish = undefined;
    this.listeners.forEach((listener) => listener());
    finish?.(fields);
  };
  ask(review: Review, signal?: AbortSignal): Promise<Values | undefined> {
    signal?.throwIfAborted();
    this.answer();
    this.value = review;
    return new Promise((resolve) => {
      const cancel = () => this.answer();
      this.finish = (fields) => { signal?.removeEventListener('abort', cancel); resolve(fields); };
      signal?.addEventListener('abort', cancel, { once: true });
      this.listeners.forEach((listener) => listener());
    });
  }
}
