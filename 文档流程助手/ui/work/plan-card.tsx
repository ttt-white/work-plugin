import { CollapsibleTrigger } from "@/components/ui/collapsible";
import { Collapsible } from "@/components/ui/collapsible";
import { useService } from '../service';
import { RestartTask } from './item-reference';
import { refreshTaskHistory } from '@/work/lib/bot-history';
import { botStatus } from '@/work/lib/bot-panes';
import { botError, useControlBot, refreshBots } from '@/work/lib/use-bot-feed';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { type BotPlan, type BotTaskBinding, type BotTaskPage, type BotTopic } from '@/contracts';
import { MessageSquare, CircleCheck, Clock3, Globe, ListChecks, Pencil, RotateCcw } from 'lucide-react';
import { useContext, useState } from 'react';
import { permissions } from './plan';
import { TopicApproval, RetryModel } from './task-controls';
import { OpenMessageTask } from './task-navigation';

export function PlanCard({
  topic,
  plan,
  edit,
  confirmed,
}: {
  topic: BotTopic;
  plan: BotPlan;
  edit: () => void;
  confirmed?: () => void;
}) {
  const BotService = useService();
  const draft = topic.conversation.status === 'draft';
  const scope = topic.conversation.scope;
  const [saving, wait] = useState(false);
  const [problem, fail] = useState('');
  async function decide(accept: boolean) {
    if (saving) return;
    wait(true);
    fail('');
    try {
      if (accept) {
        await BotService.confirmPlan(plan.topicId, plan.revision);
        confirmed?.();
      } else await BotService.declinePlan(plan.topicId, plan.revision);
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
      refreshBots();
    }
  }
  return (
    <section
      className="bg-background flex min-w-0 flex-col gap-3 rounded-xl border border-(--work-divider) p-4"
      data-bot-plan=""
      aria-label="执行计划"
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <ListChecks className="size-4" />
        执行计划<Badge>{plan.steps.length} 项</Badge>
        <span className="text-muted-foreground ml-auto text-xs font-normal">
          {draft ? '未启动' : topic.conversation.status === 'declined' ? '已拒绝' : '已派发'} · v{plan.revision}
        </span>
      </h3>
      <p className="text-sm wrap-anywhere whitespace-pre-wrap select-text">{plan.goal}</p>
      <p className="text-muted-foreground text-xs wrap-anywhere">
        {scope.workspacePath ? scope.workspacePath + ' · ' + (scope.branch || '本机目录') : '尚未选择执行工作区'}
      </p>
      <ol className="flex flex-col gap-3">
        {plan.steps.map((step, i) => (
          <li key={i} className="grid min-w-0 grid-cols-[1.25rem_minmax(0,1fr)] gap-2">
            <span className="bg-muted flex size-5 items-center justify-center rounded-full text-[11px] tabular-nums">
              {i + 1}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <strong>
                  {step.profile.avatar} {step.profile.name}
                </strong>
                <span className="text-muted-foreground truncate">
                  {step.profile.agent} · {step.profile.model}
                </span>
                <Badge>{permissions[step.permission]}</Badge>
                {step.web && (
                  <Badge>
                    <Globe />
                    联网
                  </Badge>
                )}
                {!!step.dependsOn.length && <Badge>依赖 {step.dependsOn.map((n) => n + 1).join('、')}</Badge>}
              </div>
              {step.target && (
                <p className="text-muted-foreground text-xs wrap-anywhere">
                  工作树 {step.target.workspacePath} · {step.target.branch}
                </p>
              )}
              <p className="text-[13px] leading-5 wrap-anywhere whitespace-pre-wrap select-text">{step.prompt}</p>
            </div>
          </li>
        ))}
      </ol>
      {plan.steps.some((step) => step.web && step.profile.agent === 'pi') && (
        <p className="text-muted-foreground text-xs wrap-anywhere">
          Pi 在此模式下禁用扩展和 MCP，默认没有联网工具。请为联网步骤选择已配置搜索能力的助手，缺少成功的检索记录时任务会失败。
        </p>
      )}
      {problem && (
        <p role="alert" className="text-destructive text-xs wrap-anywhere">
          {problem}
        </p>
      )}
      {draft && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button size="sm" disabled={saving} variant="ghost-muted" onClick={() => void decide(false)}>
            拒绝建议
          </Button>
          <Button size="sm" disabled={saving} variant="outline" onClick={edit}>
            <Pencil />
            {scope.workspacePath ? '调整任务' : '选择执行工作区'}
          </Button>
          {scope.workspacePath && (
            <Button size="sm" disabled={saving} onClick={() => void decide(true)}>
              确认并执行
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function TaskRow({ task }: { task: BotTaskBinding }) {
  const BotService = useService();
  const openTask = useContext(OpenMessageTask);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [retryModel, setModel] = useState(task.model);
  async function act(action: string) {
    if (busy) return;
    fail('');
    wait(true);
    try {
      if (action === 'retry' && retryModel !== task.model) {
        try {
          await BotService.controlTask({ ref: task.ref, action, body: '', exchangeId: '', interrupt: false, model: retryModel });
        } finally {
          refreshBots();
        }
      } else if (action === 'claim' || action === 'retry' || action === 'stop') await controlBot(task.ref, action);
      if (action === 'open') {
        openTask?.(task);
        if (task.owner && task.held && task.status === 'blocked') await controlBot(task.ref, 'resume');
      }
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  const controlBot = useControlBot();
  return (
    <li className="flex min-w-0 flex-col gap-1 py-1.5">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {task.status === 'completed' ? (
          <CircleCheck className="size-3.5 shrink-0" />
        ) : (
          <Clock3 className="text-muted-foreground size-3.5 shrink-0" />
        )}
        <span title={task.prompt} className="min-w-0 flex-1 truncate">
          {task.index + 1}. {task.name} · {task.prompt}
        </span>
        <Badge>{botStatus(task)}</Badge>
        {task.unclaimed && !task.completedAt && (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void act('claim')}>
            接管派单
          </Button>
        )}
        {!task.scheduled && task.status === 'failed' && task.ref.dispatchId && (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void act('retry')}>
            <RotateCcw />
            重试
          </Button>
        )}
        {task.ref.dispatchId && openTask && (
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act('open')}>
            {task.completedAt ? '查看记录' : '打开工作区对话'}
            <MessageSquare />
          </Button>
        )}
        {!task.completedAt && task.status !== 'waiting' && (
          <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void act('stop')}>
            停止
          </Button>
        )}
      </div>
      {!task.scheduled && task.status === 'failed' && task.ref.dispatchId && (
        <RetryModel task={task} model={retryModel} select={setModel} busy={busy} />
      )}
      <RestartTask key={task.ref.dispatchId} task={task} />
      {task.status === 'waiting' && <TopicApproval task={task} key={task.ref.dispatchId} />}
      {(error || task.error) && (
        <p className="text-destructive text-xs wrap-anywhere" role="alert">
          {error || task.error}
        </p>
      )}
    </li>
  );
}
export function TaskHistory({ tasks, more }: BotTaskPage) {
  const BotService = useService();
  const [history, setHistory] = useState<BotTaskPage>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const page = history ? refreshTaskHistory(history, { tasks, more }) : { tasks, more };
  async function previous() {
    const cursor = page.tasks.at(-1);
    if (busy || !cursor) return;
    wait(true);
    fail('');
    try {
      const older = await BotService.readTaskHistory(cursor.topicId, cursor.ref.runId);
      setHistory({ tasks: [...page.tasks, ...older.tasks], more: older.more });
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  const runs = new Map<string, BotTaskBinding[]>();
  for (const task of page.tasks) {
    const entries = runs.get(task.ref.runId) ?? [];
    entries.push(task);
    runs.set(task.ref.runId, entries);
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {[...runs].map(([run, items], i) => (
        <Collapsible
          key={run}
          open={i === 0 || items.some((t) => !t.completedAt)}
          className="min-w-0 rounded-xl bg-(--work-field) px-3 py-2.5"
        >
          <CollapsibleTrigger className="cursor-pointer text-xs font-medium">
            {items[0]?.scheduled ? '定时执行' : '执行任务'} · {new Date(items[0]!.createdAt).toLocaleString()} · 已完成{' '}
            {items.filter((t) => t.status === 'completed').length}/{items.length}
          </CollapsibleTrigger>
          <ol className="mt-2 divide-y divide-(--work-divider)">
            {items.map((t) => (
              <TaskRow task={t} key={t.ref.taskId} />
            ))}
          </ol>
        </Collapsible>
      ))}
      {page.more && (
        <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void previous()}>
          {busy ? '正在加载…' : '加载更早的运行记录'}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  );
}
