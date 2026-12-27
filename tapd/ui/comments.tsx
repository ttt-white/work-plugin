import { MessageSquare, LoaderCircle, Send, WandSparkles } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { commentLimit, type IssueComment, type Target } from '../shared/protocol.ts';
import { message, request } from './bridge.ts';
import { Alert, Busy, RefreshButton } from './controls.tsx';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';
import type { CommentDrafts } from './comment-drafts.ts';
import { Blocks } from './images.tsx';

type Thread = { updatedAt?: number; comments: IssueComment[]; loading: boolean; error: string };
const initial: Thread = { comments: [], loading: true, error: '' };

// The MCP does not return a total. Count unique comments across pages,
// independently of detail and attachment requests.
export function useComments(target: Target, drafts: CommentDrafts) {
  const { session, kind, id, workspace } = target;
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.get(target));
  // Each detail view is keyed by connection and issue. On reopening it, the
  // Worker may already hold the thread that includes our last submission.
  const [receiptAtOpen] = useState(draft.lastId);
  const [posted, acknowledge] = useState(draft.lastId);
  const [state, setState] = useState<Thread>(initial);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    const { signal } = controller;
    const force = attempt > 0 || draft.lastId !== receiptAtOpen;
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    async function load() {
      const collected = new Map<string, IssueComment>();
      for (let page = 1; ; page++) {
        const batch = await request(
          'tapd.comments',
          { session, kind, id, workspace, page, ...(force && page === 1 && { refresh: true }) },
          signal,
        );
        if (signal.aborted) return;
        const before = collected.size;
        for (const comment of batch.comments) collected.set(comment.id, comment);
        if (batch.hasMore && before === collected.size) throw new Error('评论分页重复，请刷新后重试。');
        setState({ updatedAt: batch.updatedAt, comments: [...collected.values()], loading: batch.hasMore, error: '' });
        if (!batch.hasMore) {
          drafts.reconcile({ session, kind, id, workspace }, collected);
          return;
        }
      }
    }
    void load()
      .catch((e) => {
        if (!signal.aborted) setState((s) => ({ ...s, loading: false, error: message(e) }));
      })
      .finally(() => {
        if (!signal.aborted) acknowledge(draft.lastId);
      });
    return () => controller.abort();
  }, [session, kind, id, workspace, attempt, draft.lastId, drafts, receiptAtOpen]);
  const comments = [...draft.receipts.filter((c) => !state.comments.some((row) => row.id === c.id)), ...state.comments];
  const count = comments.length;
  const display = state.loading
    ? count
      ? count + '+'
      : '…'
    : state.error
      ? count
        ? count + '+'
        : '—'
      : String(count);
  return {
    ...state,
    comments,
    display,
    loading: state.loading || posted !== draft.lastId,
    draft,
    change: (text: string) => drafts.change(target, text),
    send: () => drafts.submit(target),
    checked: () => drafts.checked(target),
    refresh: () => retry((n) => n + 1),
  };
}

export function Comments({
  thread,
  target,
  disabledReason,
  repair,
  busy,
}: {
  thread: ReturnType<typeof useComments>;
  target: Target;
  disabledReason: string;
  repair: (comment: IssueComment) => void;
  busy: boolean;
}) {
  const [shown, show] = useState(20);
  const { comments, display, loading, error, refresh, draft } = thread;
  const { text, sending, uncertain } = draft;
  const overflow = text.length > commentLimit;
  return (
    <section
      aria-label="工单评论"
      className="mx-3.5 scroll-mt-2 border-t border-border/80 pt-4 pb-6 outline-none @lg:mx-5"
    >
      <div className="flex items-center gap-2">
        <MessageSquare className="size-3.5 text-muted-foreground" />
        <h3 className="text-xs font-semibold">评论</h3>
        <Badge
          variant="secondary"
          role="status"
          aria-label={'评论数量 ' + display}
          aria-live="polite"
          className="tabular-nums"
        >
          {display}
        </Badge>
        <span className="flex-1" />
        {comments.length > 1 && <span className="text-[11px] text-muted-foreground">最新在前</span>}
        <RefreshButton
          label="刷新评论"
          stamp={thread.updatedAt}
          loading={loading}
          disabled={busy || sending}
          refresh={refresh}
        />
      </div>
      {disabledReason ? (
        <p className="my-2 text-xs leading-5 text-muted-foreground">{disabledReason}</p>
      ) : (
        <FieldGroup className="mt-2 mb-1 gap-2">
          <Field className="gap-1.5" data-invalid={overflow || undefined}>
            <Textarea
              rows={3}
              aria-label="评论内容"
              aria-invalid={overflow}
              placeholder="写下评论…"
              className="max-h-52 resize-y overflow-auto"
              autoComplete="off"
              readOnly={sending}
              value={text}
              onChange={(event) => thread.change(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                  event.stopPropagation();
                  event.currentTarget.blur();
                }
              }}
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="mr-auto text-xs text-muted-foreground" aria-live="polite">
                {overflow
                  ? '内容过长，请缩短评论'
                  : text
                    ? text.length + ' / ' + commentLimit
                    : draft.lastId
                      ? '评论已提交'
                      : 'Enter 换行'}
              </span>
              <Button
                variant="composer-primary"
                size="toolbar"
                type="button"
                disabled={busy || sending || !text.trim() || overflow || uncertain}
                onClick={() => void thread.send()}
              >
                {sending ? (
                  <LoaderCircle className="motion-safe:animate-spin" data-icon="inline-start" />
                ) : (
                  <Send data-icon="inline-start" />
                )}
                {sending ? '提交中…' : '提交评论'}
              </Button>
            </div>
          </Field>
          {draft.error && (
            <Alert>
              {draft.error} 草稿已保留。
              {uncertain && (
                <Button variant="link" size="xs" onClick={thread.checked}>
                  已核对，允许重试
                </Button>
              )}
            </Alert>
          )}
          {!!draft.receipts.length && !loading && (
            <p className="text-xs leading-5 text-muted-foreground">新评论已提交，列表尚未同步。可稍后刷新评论。</p>
          )}
        </FieldGroup>
      )}
      {!!comments.length && (
        <ol className="divide-y divide-border/60">
          {comments.slice(0, shown).map((comment, i) => (
            <li key={comment.id} className="flex min-w-0 gap-2.5 py-3.5">
              <span
                aria-hidden="true"
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-medium text-secondary-foreground"
              >
                {[...comment.author][0] || '评'}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="max-w-full font-medium wrap-anywhere">{comment.author || '未署名'}</span>
                  {comment.remark && <Badge variant="secondary">流转备注</Badge>}
                  <time title={comment.created} className="text-[11px] text-muted-foreground tabular-nums">
                    {comment.created.slice(0, 16)}
                  </time>
                </div>
                <div className="my-1.5">
                  {comment.blocks.length ? (
                    <Blocks data={comment.blocks} target={target} />
                  ) : (
                    <p className="text-xs text-muted-foreground">暂无可显示的内容</p>
                  )}
                </div>
                {comment.truncated && (
                  <p className="mb-1.5 text-xs text-muted-foreground">评论已截断，请在 TAPD 查看全文。</p>
                )}
                {!!comment.blocks.length && (
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    aria-label={'根据第 ' + (i + 1) + ' 条评论一键修复'}
                    title="使用这条评论和工单描述创建任务草稿"
                    disabled={busy}
                    onClick={() => repair(comment)}
                  >
                    <WandSparkles data-icon="inline-start" className="size-3.5" />
                    一键修复
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {shown < comments.length && (
        <Button variant="outline" size="sm" className="w-full" onClick={() => show((n) => n + 20)}>
          查看更多评论（剩余 {comments.length - shown} 条）
        </Button>
      )}
      {loading && <Busy>正在读取评论…</Busy>}
      {error ? (
        <Alert retry={refresh}>
          {comments.length ? '部分评论未能加载。' : '无法读取评论。'}
          {error} 一键修复只会使用已加载的资料。
        </Alert>
      ) : (
        !loading && !comments.length && <p className="py-5 text-center text-xs text-muted-foreground">暂无评论</p>
      )}
    </section>
  );
}
