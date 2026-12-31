import { PanelBody, PanelFooter, PanelToolbar, PanelHeading } from './panel-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/class-names';
import { getPanelAPI } from '../src/sdk.ts';
import { EditSheet } from './edit.tsx';
import { TimesheetSheet } from './timesheets.tsx';
import { Status } from './status.tsx';
import type { CommentDrafts } from './comment-drafts.ts';
import { Comments, useComments } from './comments.tsx';
import { Blocks } from './images.tsx';
import { taskText } from './task.ts';
import { PageDialog } from './layout.tsx';
import { useHostMethod } from './use-data.ts';
import { BookOpen, Bug, ExternalLink, Link2, UserRound, PencilLine, WandSparkles, Copy, X, Clock3 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { kinds, storyDocId, type Detail, type Item, type Saved } from '../shared/protocol.ts';
import { message, request } from './bridge.ts';
import { Alert, Busy, Header, RefreshButton, StarButton } from './controls.tsx';

export interface Actions {
  starred: boolean;
  disabled: boolean;
  toggle: (latest: Item) => void;
}
export function Priority({ label, wide }: { label: string; wide?: boolean }) {
  if (!label) return null;
  const level = /紧急|最高|P0|严重|致命/i.test(label) ? 4 : /高|P1/i.test(label) ? 3 : /中|P2/i.test(label) ? 2 : 1;
  const color = ['', 'text-muted-foreground', 'text-foreground', 'text-status-warning', 'text-destructive'][level];
  return (
    <span
      className={wide ? 'flex min-w-0 items-center gap-1.5' : 'flex min-w-0 max-w-[38%] items-center gap-1'}
      title={`优先级 · ${label}`}
    >
      <span className={`flex h-2.5 shrink-0 items-end gap-px ${color}`} aria-hidden="true">
        {[1, 2, 3, 4].map((l) => (
          <span
            key={l}
            className={`w-0.5 rounded-[0.5px] ${level >= l ? 'bg-current' : 'bg-muted-foreground/20'}`}
            style={{ height: l * 2 + 2 }}
          />
        ))}
      </span>
      <span className="truncate">{label}</span>
    </span>
  );
}
export function NumberLabel({ item, full = false }: { item: Item; full?: boolean }) {
  const StoryIcon = item.kind === 'story' ? BookOpen : Bug;
  const display =
    !full && item.id.length === 19 && item.id.startsWith('11' + item.workspace)
      ? item.id.slice(-9).replace(/^0+(?=\d)/, '')
      : item.id;
  return (
    <span
      title={item.id}
      className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground tabular-nums"
    >
      <StoryIcon aria-label={kinds[item.kind]} className={cn('size-3.5', item.kind === 'bug' && 'text-destructive')} />
      <span className="truncate">#{display}</span>
    </span>
  );
}
function compactDate(text: string) {
  if (!/^\d{4}-\d\d-\d\d/.test(text)) return text;
  if (text.startsWith(String(new Date().getFullYear()))) return text.slice(5, 10).replace('-', '/');
  return text.slice(0, 10).replaceAll('-', '/');
}
export function ItemRow({
  item,
  open,
  selected,
  starred,
  disabled,
  toggle,
}: { item: Saved; open: (trigger: HTMLButtonElement) => void; selected: boolean } & Actions) {
  return (
    <li className="@container group relative" data-selected={selected || undefined}>
      <Button
        variant="plain"
        className="browse-row grid w-full grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-2.5 py-2.5 pr-9 @min-[660px]:grid-cols-[168px_minmax(0,1fr)_minmax(160px,32%)] @min-[660px]:gap-x-3 @min-[660px]:py-3"
        aria-current={selected || undefined}
        aria-label={'查看' + kinds[item.kind] + ' · ' + item.title}
        onClick={(event) => open(event.currentTarget)}
      >
        <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-2 @min-[660px]:row-span-2">
          <NumberLabel item={item} />
          <Status label={item.status} />
        </span>
        {item.iterationName && (
          <span
            className="col-start-2 row-start-1 min-w-0 truncate text-right text-[11px] text-muted-foreground @min-[660px]:row-start-2 @min-[660px]:text-left"
            title={item.iterationName}
          >
            {item.iterationName}
          </span>
        )}
        <span
          className="col-span-2 row-start-2 line-clamp-2 leading-5 font-medium wrap-anywhere @min-[660px]:col-span-1 @min-[660px]:col-start-2 @min-[660px]:row-start-1"
          title={item.title}
        >
          {item.title}
        </span>
        <span className="col-span-2 row-start-3 flex min-w-0 items-center gap-2.5 text-xs text-muted-foreground @min-[660px]:col-span-1 @min-[660px]:col-start-3 @min-[660px]:row-span-2 @min-[660px]:row-start-1">
          <Priority label={item.priority} />
          <span className="flex min-w-0 flex-1 items-center gap-1" title={item.owner}>
            <UserRound data-icon="inline-start" className="size-3" />
            <span className="truncate">{item.owner || '未分配'}</span>
          </span>
          <time className="shrink-0 text-[11px] tabular-nums" title={item.modified}>
            {compactDate(item.modified)}
          </time>
        </span>
      </Button>
      <div className="absolute top-1.5 right-1 @min-[660px]:top-1/2 @min-[660px]:-translate-y-1/2">
        <StarButton checked={starred} disabled={disabled} onClick={() => toggle(item)} />
      </div>
    </li>
  );
}

export function DetailView({
  item,
  session,
  back,
  navigation,
  canEdit,
  canLogTime,
  drafts,
  commentDisabledReason,
  savedItem,
  keepSelection,
  starred,
  disabled,
  toggle,
}: {
  item: Saved;
  session: string;
  canEdit: boolean;
  canLogTime: boolean;
  drafts: CommentDrafts;
  commentDisabledReason: string;
  savedItem: () => void;
  keepSelection: () => void;
  back: () => void;
  navigation?: ReactNode;
} & Actions) {
  const canOpenDraft = useHostMethod('task.openDraft');
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState('');
  const [openError, setOpenError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [retry, setRetry] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const { kind, workspace, id } = item;
  const [editing, edit] = useState(false);
  const [logging, log] = useState(false);
  const [fallback, copyText] = useState('');
  const [copied, copiedOk] = useState(false);
  const target = { workspace, kind, id, session };
  const thread = useComments(target, drafts);
  async function repair() {
    if (!detail || busy || thread.draft.sending) return;
    keepSelection();
    let input: string;
    try {
      input = taskText(detail);
    } catch (e) {
      setOpenError(message(e));
      return;
    }
    const host = getPanelAPI().host;
    setOpenError('');
    copiedOk(false);
    if (!host.has('task.openDraft')) {
      setOpenError('当前工作区无法直接打开任务。请将下方三行复制到已启用该技能的对话中。');
      copyText(input);
      return;
    }
    setBusy(true);
    try {
      const result = await host.call('task.openDraft', { taskId: storyDocId, input });
      if (!result?.opened) throw new Error('未能打开修复任务，可复制提示词后重试。');
    } catch (e) {
      setOpenError(message(e));
      copyText(input);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (!session) return;
    setError('');
    setRefreshing(true);
    const controller = new AbortController();
    request('tapd.detail', { session, kind, workspace, id, refresh: retry > 0 }, controller.signal)
      .then((d) => {
        if (!controller.signal.aborted) setDetail(d);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setRefreshing(false);
      });
    return () => controller.abort();
  }, [session, kind, workspace, id, retry]);
  async function open() {
    if (!session || !detail) return;
    setBusy(true);
    setOpenError('');
    try {
      await request('tapd.open', { session, kind, workspace, id });
    } catch (e) {
      setOpenError(message(e));
      setShowLink(true);
    } finally {
      setBusy(false);
    }
  }
  const refreshButton = (
    <RefreshButton
      label="刷新工单详情"
      stamp={detail?.updatedAt}
      disabled={!session || busy || thread.draft.sending}
      loading={refreshing}
      refresh={() => setRetry((n) => n + 1)}
    />
  );
  const info = detail ?? item;
  const attributes = [
    ['所属迭代', info.iterationName],
    ['处理人', info.owner || '未分配'],
    ['开发人员', detail?.developer || '未指定'],
    ['优先级', info.priority],
    ['参与人', detail?.participant],
    ['抄送人', detail?.cc],
    ['严重程度', detail?.severity],
    ['创建人', detail?.creator],
    ['创建时间', detail?.created],
    ['截止日期', detail?.due],
    ['最后更新', info.modified],
  ];
  return (
    <>
      {navigation ? (
        <PanelToolbar className="flex-nowrap">
          <PanelHeading as="h2" className="truncate">{kinds[kind]}详情</PanelHeading>
          {refreshButton}
          <StarButton checked={starred} disabled={disabled} onClick={() => toggle(info)} />
          <Separator
            orientation="vertical"
            className="mx-1 data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center"
          />
          {navigation}
        </PanelToolbar>
      ) : (
        <Header title={kinds[kind] + '详情'} back={back}>
          {refreshButton}
          <StarButton checked={starred} disabled={disabled} onClick={() => toggle(info)} />
        </Header>
      )}
      <article className="scroll @container">
        <div className="px-5 pt-5">
          <div className="flex flex-wrap items-center gap-2">
            <NumberLabel item={item} full />
            <Status label={info.status} />
          </div>
          <h2 className="mt-2 mb-4 text-[15px] leading-6 font-semibold wrap-anywhere @lg:text-lg @lg:leading-7">
            {info.title}
          </h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-2 border-y border-border/80 py-3 text-xs leading-5 @min-[540px]:grid-cols-2 @min-[920px]:grid-cols-3">
            {attributes.map(([key, value]) =>
              value ? (
                <div key={key} className="grid min-w-0 grid-cols-[4.5rem_minmax(0,1fr)]">
                  <dt className="text-muted-foreground">{key}</dt>
                  <dd className="min-w-0 wrap-anywhere">{value}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </div>
        {error && detail && <Alert retry={() => setRetry((n) => n + 1)}>保留上次详情。{error}</Alert>}
        {!session ? (
          <Alert>当前连接无法读取此工单，正在显示本机收藏的摘要。</Alert>
        ) : error && !detail ? (
          <Alert retry={() => setRetry((n) => n + 1)}>{error}</Alert>
        ) : !detail ? (
          <Busy>正在读取详情…</Busy>
        ) : (
          <section className="px-5 pt-4 pb-5">
            <h3 className="mb-2 text-xs font-semibold">{kind === 'story' ? '需求描述' : '缺陷描述'}</h3>
            {detail.blocks.length ? (
              <Blocks target={target} data={detail.blocks} />
            ) : (
              <p className="text-xs text-muted-foreground">暂无描述</p>
            )}
            {detail.truncated && (
              <p className="mt-2 text-xs text-muted-foreground">长描述已截断，请在 TAPD 查看完整内容。</p>
            )}
            {!!detail.attachments.length && (
              <>
                <h3 className="mt-5 text-xs font-semibold">图片附件</h3>
                <Blocks target={target} data={detail.attachments} />
              </>
            )}
            {detail.attachmentError && <p className="mt-2 text-xs text-muted-foreground">{detail.attachmentError}</p>}
          </section>
        )}
        {detail && (
          <Comments
            thread={thread}
            target={target}
            disabledReason={commentDisabledReason}
            busy={busy}
            repair={() => void repair()}
          />
        )}
      </article>
      {detail && (
        <PanelFooter className="@container block">
          {openError && !fallback && (
            <p role="alert" className="mb-2 text-xs text-muted-foreground">
              {openError}
            </p>
          )}
          {showLink && (
            <Input
              autoFocus
              readOnly
              value={detail.link}
              aria-label="工单链接"
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.currentTarget.select()}
              className="mb-2"
            />
          )}
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <Button
              variant="ghost-muted"
              size="icon-toolbar"
              aria-label="在 TAPD 打开"
              title="在 TAPD 打开"
              disabled={busy}
              onClick={open}
            >
              <ExternalLink data-icon="inline-start" />
            </Button>
            <Button
              variant="ghost-muted"
              size="icon-toolbar"
              aria-label="链接"
              title="复制链接"
              aria-expanded={showLink}
              onClick={() => setShowLink((v) => !v)}
            >
              <Link2 data-icon="inline-start" />
            </Button>
            <span className="flex-1" />
            <Button variant="outline" size="toolbar" disabled={!canLogTime || busy}
              title={canLogTime ? '填写花费并查看日期工时记录' : '当前 MCP 未提供花费工时查询工具'}
              onClick={() => { keepSelection(); log(true); }}>
              <Clock3 data-icon="inline-start" className="hidden size-3.5 @min-[400px]:block" />
              填写花费
            </Button>
            <Button
              variant="outline"
              size="toolbar"
              disabled={!canEdit || busy}
              title={canEdit ? '编辑工单' : '当前 MCP 未提供更新工具'}
              onClick={() => {
                keepSelection();
                edit(true);
              }}
            >
              <PencilLine data-icon="inline-start" className="hidden size-3.5 @min-[340px]:block" />
              {canEdit ? '编辑' : '只读'}
            </Button>
            <Button
              size="toolbar"
              variant="composer-primary"
              title={canOpenDraft ? '先生成需求文档，确认后再编码' : '查看并复制修复提示词'}
              disabled={busy || thread.draft.sending}
              onClick={() => void repair()}
            >
              <WandSparkles data-icon="inline-start" className="hidden size-3.5 @min-[310px]:block" />
              一键修复
            </Button>
          </div>
        </PanelFooter>
      )}
      {editing && (
        <EditSheet
          target={target}
          close={() => edit(false)}
          complete={() => {
            edit(false);
            setRetry((v) => v + 1);
            thread.refresh();
            savedItem();
          }}
        />
      )}
      {logging && <TimesheetSheet target={target} title={info.title} close={() => log(false)} saved={() => {
        setRetry((v) => v + 1); savedItem();
      }} />}
      {fallback && (
        <PageDialog
          title="修复任务"
          close={() => {
            copyText('');
            setOpenError('');
          }}
        >
          <PanelToolbar>
            <PanelHeading as="h2">修复任务</PanelHeading>
            <Button
              variant="ghost-muted"
              size="icon-toolbar"
              aria-label="关闭任务"
              onClick={() => {
                copyText('');
                setOpenError('');
              }}
            >
              <X data-icon="inline-start" />
            </Button>
          </PanelToolbar>
          <PanelBody>
            <p role="status" className="text-xs leading-5 wrap-anywhere text-muted-foreground">{openError}</p>
            <Textarea
              className="min-h-32 resize-none wrap-anywhere"
              aria-label="修复提示词"
              id="repair-copy"
              readOnly
              value={fallback}
              onFocus={(e) => e.currentTarget.select()}
            />
          </PanelBody>
          <PanelFooter>
            <Button
              size="sm"
              onClick={() => {
                const el = document.getElementById('repair-copy') as HTMLTextAreaElement;
                el.select();
                let ok = false;
                try {
                  ok = document.execCommand('copy');
                } catch {}
                copiedOk(ok);
                if (!ok) setOpenError('已选择全部内容，也可以按 ⌘C 或 Ctrl+C 复制。');
              }}
            >
              <Copy data-icon="inline-start" />
              {copied ? '已复制' : '复制修复提示词'}
            </Button>
          </PanelFooter>
        </PageDialog>
      )}
    </>
  );
}
