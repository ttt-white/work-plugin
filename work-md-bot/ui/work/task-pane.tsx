import { CollapsibleTrigger } from "@/components/ui/collapsible";
import { Collapsible } from "@/components/ui/collapsible";
import { botStatus, type BotPane } from '@/work/lib/bot-panes';
import { useTaskFeed } from '@/work/lib/use-bot-feed';
import { useShellActions } from '@/work/runtime';
import { Button } from '@/components/ui/button';
import { MessageItem, MessageList } from '@/components/ui/messages';
import { CircleAlert, CircleCheck, FileDiff, Globe, LoaderCircle, Wrench } from 'lucide-react';
import { useVisibleDispatch } from './use-visible-dispatch';
import { ChatMarkdown } from './shared/markdown';
import { retryableDialog } from './shared/retryable-lazy';
import { TaskControls } from './task-controls';
import type { BotTaskBinding } from '@/contracts';

const Delivery = retryableDialog(
  '交付差异',
  () => import('./delivery'),
  ({ close }) => close(),
);
export default function BotTaskPane({ pane, groupId }: { pane: BotPane; groupId: string }) {
  const actions = useShellActions();
  const setDelivery = (deliveryOpen: boolean) => actions.updateBotPane(groupId, { deliveryOpen });
  return <TaskConversation task={pane.task} deliveryOpen={!!pane.deliveryOpen} setDelivery={setDelivery} />;
}

export function TaskConversation({
  task,
  deliveryOpen,
  setDelivery,
  inMessages = false,
}: {
  task: BotTaskBinding;
  deliveryOpen: boolean;
  setDelivery: (open: boolean) => void;
  inMessages?: boolean;
}) {
  const content = useTaskFeed(task.ref, !!task.completedAt);
  const { host, error, retry } = useVisibleDispatch(task, inMessages);
  const tools = content?.tools ?? [];
  const changes = content?.files.length ? content.files : tools.filter((tool) => tool.added || tool.removed);
  const filenames = new Set(changes.map((file) => file.path).filter(Boolean));
  const scope = task.target ?? task.scope;
  const issue = content?.error || task.error;
  const streaming = task.status === 'running' && !task.completedAt;
  return (
    <div
      ref={host}
      data-bot-pane={task.ref.dispatchId}
      data-task-index={task.index}
      data-task-status={task.status}
      className="bg-background text-foreground @container flex size-full min-h-0 min-w-0 flex-col"
    >
      <div className="text-muted-foreground flex min-w-0 shrink-0 items-center gap-2 px-3 pt-1.5 text-[11px]">
        <span className="truncate" title={task.goal}>
          {task.goal}
        </span>
        {streaming && content?.text && (
          <span role="status" className="ml-auto flex shrink-0 items-center gap-1">
            <LoaderCircle aria-hidden className="size-3 motion-safe:animate-spin" />
            正在输出…
          </span>
        )}
        <span className="ml-auto shrink-0">
          任务 {task.index + 1}/{task.total}
        </span>
      </div>
      <MessageList compact label={task.name + ' 的执行记录'}>
        <MessageItem messageId="task" className="min-w-0 text-xs leading-5">
          <Collapsible className="group/request">
            <CollapsibleTrigger
              className="cursor-pointer truncate group-open/request:wrap-anywhere group-open/request:whitespace-pre-wrap group-open/request:select-text"
              title={task.prompt}
            >
              {task.prompt}
            </CollapsibleTrigger>
            <p className="text-muted-foreground wrap-anywhere">
              {scope.workspacePath} {scope.branch} ·{' '}
              {task.scheduled
                ? '定时只读'
                : task.permission === 'edit'
                  ? '允许编辑'
                  : task.permission === 'ask'
                    ? '逐项审批'
                    : '只读'}
            </p>
            {!!task.dependsOn.length && <p>依赖任务 {task.dependsOn.map((n) => n + 1).join('、')}</p>}
          </Collapsible>
        </MessageItem>
        {content?.note && (
          <MessageItem messageId="progress" className="text-muted-foreground text-xs wrap-anywhere select-text">
            {content.note}
          </MessageItem>
        )}
        {content?.history.map((body, i) => (
          <MessageItem key={'past' + i} messageId={'past' + i}>
            <ChatMarkdown content={body} workspacePath={scope.workspacePath} />
          </MessageItem>
        ))}
        {content?.instructions.map((m, i) => (
          <MessageItem key={'in' + i} messageId={'in' + i} className="text-muted-foreground text-xs wrap-anywhere">
            追加要求 · {m}
          </MessageItem>
        ))}
        {!!tools.length && (
          <MessageItem messageId="tools" className="text-muted-foreground min-w-0 text-xs">
            <Collapsible>
              <CollapsibleTrigger className="flex cursor-pointer items-center gap-1 truncate">
                <Wrench className="size-3 shrink-0" />
                <span className="shrink-0">工具 {tools.length}</span>
                <span className="truncate">{tools.at(-1)?.label}</span>
                {!!changes.length && (
                  <span className="ml-auto shrink-0">
                    +{changes.reduce((n, t) => n + t.added, 0)} −{changes.reduce((n, t) => n + t.removed, 0)}
                  </span>
                )}
              </CollapsibleTrigger>
              <ol className="flex flex-col gap-1 py-2">
                {tools.map((tool, i) => (
                  <li key={tool.id || i} className="flex min-w-0 items-start gap-1.5 wrap-anywhere select-text">
                    {tool.state === 'completed' ? (
                      <CircleCheck className="mt-0.5 size-3 shrink-0" />
                    ) : tool.state === 'failed' ? (
                      <CircleAlert className="text-destructive mt-0.5 size-3 shrink-0" />
                    ) : (
                      <LoaderCircle className="mt-0.5 size-3 shrink-0 motion-safe:animate-spin" />
                    )}
                    {tool.web && <Globe className="size-3 shrink-0" />}
                    <span>
                      {[...new Set([tool.label, tool.path, tool.detail].filter(Boolean))].join(' ')}
                      {tool.added || tool.removed ? ' +' + tool.added + ' −' + tool.removed : ''}
                    </span>
                  </li>
                ))}
              </ol>
            </Collapsible>
          </MessageItem>
        )}
        {!!filenames.size && (
          <MessageItem messageId="changes" className="text-muted-foreground min-w-0 text-xs">
            <Collapsible>
              <CollapsibleTrigger className="cursor-pointer truncate">文件活动 · {filenames.size} 个文件</CollapsibleTrigger>
              <ul className="mt-1 flex flex-col gap-1 wrap-anywhere select-text">
                {[...filenames].map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
              <p className="pt-1">根据工具回执统计，最终以交付快照为准。</p>
            </Collapsible>
          </MessageItem>
        )}
        {content?.toolsTruncated && (
          <MessageItem messageId="toolLimit" className="text-muted-foreground text-xs">
            工具或文件记录超过展示上限，部分活动已省略。
          </MessageItem>
        )}
        {content?.exchanges
          .filter((ex) => ex.answeredAt)
          .map((ex) => (
            <MessageItem key={ex.id} messageId={ex.id} className="text-muted-foreground text-xs wrap-anywhere">
              {ex.question}
              <br />
              {ex.answer}
            </MessageItem>
          ))}
        {content?.text && content.text !== issue && content.history.at(-1) !== content.text && (
          <MessageItem messageId="output" className="max-w-full min-w-0 select-text" aria-busy={streaming} data-task-output="">
            <ChatMarkdown content={content.text} workspacePath={scope.workspacePath} streaming={streaming} />
          </MessageItem>
        )}
        {!content?.text && !issue && !task.completedAt && (
          <MessageItem messageId="pending" className="text-muted-foreground text-xs">
            {botStatus(task)}
            {task.requiresWeb && ' · 来源核对完成后显示正文'}…
          </MessageItem>
        )}
        {(issue || error || content?.warning || content?.truncated) && (
          <MessageItem messageId="warning" className="text-xs wrap-anywhere select-text" role="alert">
            {content?.truncated && <p>输出已截断，以下记录可能不完整。</p>}
            {content?.warning}
            <span className="text-destructive">{issue || error}</span>
            {error && task.ready && (
              <Button variant="outline" size="xs" onClick={retry}>
                重新连接
              </Button>
            )}
          </MessageItem>
        )}
        {!!task.completedAt && (
          <MessageItem messageId="delivery">
            <Button size="xs" variant="outline" onClick={() => setDelivery(true)}>
              <FileDiff />
              交付差异与验证
            </Button>
          </MessageItem>
        )}
      </MessageList>
      <footer className="scrollbar-sleek focus-within:border-ring mx-2 mb-2 flex max-h-[63%] min-h-0 shrink-0 flex-col gap-1 overflow-y-auto rounded-lg border border-(--work-divider) p-1.5">
        <TaskControls task={task} exchange={content?.exchanges.at(-1)} />
        <div className="text-muted-foreground flex min-w-0 items-center gap-2 px-1 text-[10px]">
          <span className="truncate" title={scope.workspacePath}>
            {scope.workspacePath.split(/[\\/]/).at(-1)} {scope.branch}
          </span>
          <span className="ml-auto truncate" title={task.model}>
            {task.agent} · {task.model}
          </span>
        </div>
      </footer>
      {deliveryOpen && <Delivery task={task} close={() => setDelivery(false)} key={task.ref.dispatchId} />}
    </div>
  );
}
