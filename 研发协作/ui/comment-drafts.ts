import { commentLimit, itemKey, type IssueComment, type Target } from '../shared/protocol.ts';
import { message, request } from './bridge.ts';

type Draft = {
  text: string;
  sending: boolean;
  error: string;
  uncertain: boolean;
  lastId: string;
  receipts: IssueComment[];
};
const empty: Draft = { text: '', sending: false, error: '', uncertain: false, lastId: '', receipts: [] };

// One in-memory store per connection. A response can only update its original
// issue, even if the user navigates while posting or closes the detail view.
export class CommentDrafts {
  private readonly values = new Map<string, Draft>();
  private readonly listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  pendingIssue() {
    for (const [key, draft] of this.values) {
      if (draft.text || draft.sending || draft.uncertain) return key.split('/').at(-1);
    }
  }
  get(target: Target) {
    return this.values.get(itemKey(target)) ?? empty;
  }
  private set(target: Target, patch: Partial<Draft>) {
    this.values.set(itemKey(target), { ...this.get(target), ...patch });
    for (const notify of this.listeners) notify();
  }
  change(target: Target, text: string) {
    const prev = this.get(target);
    if (!prev.sending) this.set(target, { text, error: prev.uncertain ? prev.error : '' });
  }
  checked(target: Target) {
    this.set(target, { uncertain: false, error: '' });
  }
  reconcile(target: Target, received: Map<string, IssueComment>) {
    const { receipts } = this.get(target);
    if (receipts.some((c) => received.has(c.id)))
      this.set(target, { receipts: receipts.filter((c) => !received.has(c.id)) });
  }
  async submit(target: Target) {
    const prev = this.get(target);
    const text = prev.text.trim();
    if (prev.sending || prev.uncertain || !text || prev.text.length > commentLimit) return;
    this.set(target, { sending: true, error: '' });
    try {
      // getRandomValues is available in an opaque-origin plugin frame too.
      const submissionId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('');
      const result = await request('tapd.addComment', { ...target, confirm: true, text, submissionId });
      if (result.status === 'posted') {
        this.set(target, {
          text: '',
          sending: false,
          lastId: result.comment.id,
          receipts: [result.comment, ...this.get(target).receipts],
        });
      } else this.set(target, { sending: false, error: result.message, uncertain: result.status === 'unknown' });
    } catch (error) {
      this.set(target, { sending: false, uncertain: true, error: message(error) + ' 请先核对评论，避免重复提交。' });
    }
  }
}
