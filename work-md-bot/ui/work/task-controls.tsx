import { useRuntime } from './runtime';
import type { JSONValue } from '../../src/sdk';
import { useService } from '../service';
import { botPaneId, taskDrafts } from '@/work/lib/bot-panes';
import { botError, useControlBot, refreshBots, useTaskFeed } from '@/work/lib/use-bot-feed';
import { useShellActions, useShellFields } from '@/work/runtime';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { type BotAnswer, type BotMessageRetry, type BotTaskBinding, type WorkerExchange } from '@/contracts';
import { SelectField } from '@/components/ui/select';
import { workerAgents } from '@/work/lib/orchestration';
import { AnswerFields } from './cards';
import { Pause, Play, RotateCcw, Send, ShieldQuestion, Square } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';

// Keep drafts through Activity unmounts and explicit hides, scoped to this
// window and this specific dispatch. Never send a draft to a later retry.
const listeners = new Set<() => void>();
function subscribeDrafts(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function TaskControls({ task, exchange }: { task: BotTaskBinding; exchange?: WorkerExchange | undefined }) {
  const BotService = useService();
  const controlBot = useControlBot();
  const actions = useShellActions();
  const id = task.ref.dispatchId;
  const {work}=useRuntime();
  useState(()=>{const saved=(work.pageState?.get() as {taskDrafts?:Record<string,string>}|null)?.taskDrafts?.[id];if(saved&&!taskDrafts.has(id))taskDrafts.set(id,saved);});
  const text = useSyncExternalStore(subscribeDrafts, () => taskDrafts.get(id) ?? '');
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const [verified, verify] = useState(false);
  const [retryModel, setModel] = useState(task.model);
  const pending = task.status === 'waiting' && exchange && !exchange.answeredAt ? exchange : undefined;
  const approval = pending && pending.kind !== 'ask';
  function edit(value: string) {
    if (value) taskDrafts.set(id, value);
    else taskDrafts.delete(id);
    if (Boolean(value) !== Boolean(text)) actions.updateBotPane(botPaneId(task.ref), { draft: !!value });
    const memory=work.pageState?.get() as Record<string,JSONValue>|null;
    work.pageState?.set({...memory,taskDrafts:{...memory?.taskDrafts as Record<string,JSONValue>,[id]:value}});
    listeners.forEach((listener) => listener());
  }
  async function apply(action: string) {
    if (busy) return;
    setBusy(true);
    fail('');
    const sending = action === 'send' || action === 'reply';
    try {
      if (action === 'retry' && retryModel !== task.model) {
        try {
          await BotService.controlTask({ ref: task.ref, action, body: '', exchangeId: '', interrupt: false, model: retryModel });
        } finally {
          refreshBots();
        }
      } else await controlBot(task.ref, action, sending ? text : '', pending?.id, verified);
      if (sending) edit('');
    } catch (e) {
      fail(botError(e));
    } finally {
      setBusy(false);
    }
  }
  async function answer(value: BotAnswer, skip: boolean) {
    if (!pending || busy) return;
    setBusy(true);
    fail('');
    try {
      await BotService.controlTask({
        ref: task.ref,
        action: 'reply',
        body: '',
        answer: value,
        skip,
        exchangeId: pending.id,
        interrupt: false,
      });
    } catch (e) {
      fail(botError(e));
    } finally {
      setBusy(false);
      refreshBots();
    }
  }
  const canType =
    !task.scheduled &&
    !pending?.executionQuestion &&
    !task.completedAt &&
    !approval &&
    (task.status === 'running' || task.status === 'paused' || pending?.kind === 'ask');
  const reply = () => {
    if (canType && text.trim()) void apply(pending ? 'reply' : 'send');
  };
  const retry =
    !task.topicId.startsWith('md_') && !task.scheduled && !!id && !!task.completedAt && ['failed', 'cancelled', 'unconfirmed', 'paused'].includes(task.status);
  if (task.status==='verifying' || task.status==='verification_failed') return null;
  if (!retry && !text && task.completedAt) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {pending && (
        <div
          className="scrollbar-sleek bg-muted flex max-h-32 flex-col gap-1 overflow-y-auto rounded-md px-2 py-1.5 text-xs"
          role="status"
        >
          <strong className="flex items-center gap-1 font-medium">
            <ShieldQuestion className="size-3.5" />
            {approval ? '工具审批' : '助手提问'}
          </strong>
          <p className="wrap-anywhere whitespace-pre-wrap select-text">{pending.question}</p>
          {pending.kind === 'edit' && <p>当前授权不允许编辑，可拒绝后重新派单。</p>}
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs wrap-anywhere">
          {error}
        </p>
      )}
      {pending?.executionQuestion && !task.scheduled && (
        <AnswerFields key={pending.id} spec={pending.executionQuestion} busy={busy} respond={(a, skip) => void answer(a, skip)} />
      )}
      {retry && task.status === 'failed' && <RetryModel task={task} model={retryModel} select={setModel} busy={busy} />}
      {(canType || !!text) && (
        <Textarea
          disabled={busy}
          aria-label={pending ? '答复助手' : '追加要求'}
          variant="plain"
          rows={1}
          placeholder={pending ? '答复助手…' : task.completedAt ? '未发送的草稿' : '追加要求…'}
          className="scrollbar-sleek placeholder:text-muted-foreground max-h-24 min-h-6 w-full min-w-0 resize-none bg-transparent px-1 py-1 text-xs"
          value={text}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              reply();
            }
          }}
        />
      )}
      <div className="flex flex-wrap items-center gap-1">
        {retry &&
          (task.status === 'unconfirmed' && !verified ? (
            <Button size="xs" variant="outline" onClick={() => verify(true)}>
              我已核实上次执行状态
            </Button>
          ) : (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void apply('retry')}>
              <RotateCcw />
              重试
            </Button>
          ))}
        {task.completedAt > 0 && !!text && (
          <Button size="xs" variant="ghost-muted" onClick={() => edit('')}>
            清除未发送草稿
          </Button>
        )}
        {!task.completedAt && (
          <>
            {(task.pauseable || task.held) && (
              <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void apply(task.held ? 'resume' : 'pause')}>
                {task.held ? (
                  <>
                    <Play />
                    恢复
                  </>
                ) : (
                  <>
                    <Pause />
                    暂停
                  </>
                )}
              </Button>
            )}
            <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void apply('stop')}>
              <Square />
              停止
            </Button>
            {approval && !task.scheduled && (
              <>
                <Button size="xs" variant="outline" className="ml-auto" disabled={busy} onClick={() => void apply('deny')}>
                  拒绝
                </Button>
                {task.permission !== 'read' && pending.kind === 'tool' && (
                  <Button size="xs" disabled={busy} onClick={() => void apply('allow')}>
                    允许本次
                  </Button>
                )}
              </>
            )}
            {canType && (
              <Button size="xs" className="ml-auto" disabled={busy || !text.trim()} onClick={reply}>
                <Send />
                {pending ? '答复' : '发送'}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
export function RetryModel({
  task,
  model,
  select,
  busy,
}: {
  task: Pick<BotTaskBinding, 'agent' | 'model'>;
  model: string;
  select: (value: string) => void;
  busy: boolean;
}) {
  const { shell } = useShellFields('catalog');
  const agent = workerAgents.find((item) => item === task.agent);
  if (!agent) return null;
  const models = (shell.catalog[agent] ?? []);
  if (!models.some((m) => m.value !== task.model)) return null;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs">
      <span className="text-muted-foreground shrink-0">重试模型</span>
      <SelectField
        size="sm"
        className="max-w-56 min-w-0"
        disabled={busy}
        label="重试模型"
        value={model}
        options={models.map((m) => ({ value: m.value, label: m.label || m.value }))}
        change={select}
      />
    </div>
  );
}
export function TopicApproval({ task, exchangeId }: { task: BotTaskBinding; exchangeId?: string }) {
  const feed = useTaskFeed(task.ref, false);
  const exchange = feed?.exchanges.at(-1);
  if (exchangeId && (exchange?.id !== exchangeId || exchange.answeredAt)) return null;
  return <TaskControls task={task} exchange={exchange} />;
}

export function RetryMessage({ retry, topic, seq }: { retry: BotMessageRetry; topic: string; seq: number }) {
  const BotService = useService();
  const [model, choose] = useState(retry.model);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  async function submit() {
    if (busy) return;
    wait(true);
    fail('');
    try {
      await BotService.retryMessage(topic, seq, model, crypto.randomUUID());
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
      refreshBots();
    }
  }
  return (
    <div className="flex max-w-full flex-col gap-1.5 text-xs" data-bot-message-retry="">
      <div className="flex flex-wrap items-center gap-1.5">
        <RetryModel task={retry} model={model} select={choose} busy={busy} />
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void submit()}>
          <RotateCcw />
          {busy ? '正在重试…' : '重试消息'}
        </Button>
        <span className="text-muted-foreground">已尝试 {retry.attempt} 次</span>
      </div>
      {model !== retry.model && <p className="text-muted-foreground">切换仅用于本次问答与规划，执行任务仍使用助手原配置。</p>}
      {!!error && (
        <p role="alert" className="text-destructive wrap-anywhere">
          {error}
        </p>
      )}
    </div>
  );
}
