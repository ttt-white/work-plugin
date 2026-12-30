import { useService } from '../service';
import { botStatus, botTaskState } from '@/work/lib/bot-panes';
import { botError, useControlBot, useBotVersion } from '@/work/lib/use-bot-feed';
import { useScopedRead } from '@/work/lib/use-scoped-read';
import { Button } from '@/components/ui/button';
import { type BotTaskBinding, type BotTodoView } from '@/contracts';
import { useCallback, useState } from 'react';
import { permissions } from './plan';

export function DingTalkTodos() {
  const BotService = useService();
  const [view, setView] = useState<BotTodoView>();
  const [busy, wait] = useState(false);
  const [problem, fail] = useState('');
  async function read() {
    if (busy) return;
    wait(true);
    fail('');
    setView(undefined);
    try {
      setView(await BotService.readDingTalkTodos());
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  const today = new Date(view?.checkedAt ?? 0).toDateString();
  return (
    <section aria-label="钉钉待办查询" className="my-2 space-y-2 text-xs">
      <p className="text-muted-foreground">只读查询当前钉钉账号创建、执行或参与的未完成待办。结果仅在此展示，不发送给模型。</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" disabled={busy} onClick={() => void read()}>
          {busy ? '读取中…' : view ? '刷新钉钉待办' : '读取钉钉待办'}
        </Button>
        {view && (
          <Button size="xs" variant="ghost-muted" onClick={() => setView(undefined)}>
            清除结果
          </Button>
        )}
      </div>
      {problem && (
        <p className="text-destructive" role="alert">
          {problem}
        </p>
      )}
      {view && (
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg bg-(--work-field) p-3" aria-live="polite">
          <p>
            {new Date(view.checkedAt).toLocaleString()} ·{' '}
            {view.partial ? '结果不完整，仅显示已核实的条目' : '未完成 ' + view.items.length + ' 项'}
          </p>
          {(['已逾期', '今天到期', '其他未完成'] as const).map((label, i) => {
            const rows = view.items.filter(
              (row) =>
                (row.due && row.due < view.checkedAt ? 0 : row.due && new Date(row.due).toDateString() === today ? 1 : 2) === i,
            );
            if (!rows.length) return null;
            return (
              <section key={label}>
                <h4 className="py-1 font-medium">
                  {label} · {rows.length}
                </h4>
                <ul>
                  {rows.map((row, index) => (
                    <li key={index} className="flex flex-wrap justify-between gap-x-2 py-1">
                      <span className="min-w-0 wrap-anywhere">{row.title}</span>
                      <span className="text-muted-foreground">
                        {row.unknown ? '截止时间未知' : row.due ? new Date(row.due).toLocaleString() : '未设截止时间'}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function RestartTask({ task }: { task: BotTaskBinding }) {
  const [confirm, ask] = useState(false);
  const [busy, wait] = useState(false);
  const [problem, fail] = useState('');
  async function retry() {
    if (busy) return;
    wait(true);
    fail('');
    try {
      await controlBot(task.ref, 'retry');
      ask(false);
    } catch (e) {
      fail(botError(e));
    } finally {
      wait(false);
    }
  }
  if (task.scheduled || !task.completedAt || !task.ref.dispatchId || task.saving || task.status !== 'cancelled') return null;
  const controlBot = useControlBot();
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
      {confirm ? (
        <>
          <p className="w-full wrap-anywhere">
            由「{task.name}」按原权限重新执行，可能继续后续步骤。
            <br />
            {task.prompt}
            <br />
            {(task.target ?? task.scope).workspacePath} · {permissions[task.permission]}
          </p>
          <Button size="xs" disabled={busy} onClick={() => void retry()}>
            {busy ? '提交中…' : '确认重新执行'}
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => {
              ask(false);
              fail('');
            }}
          >
            取消
          </Button>
        </>
      ) : (
        <Button size="xs" variant="outline" onClick={() => ask(true)}>
          重新执行
        </Button>
      )}
      {problem && (
        <p className="text-destructive" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

export function ItemReference({ id, open }: { id: string; open: (id: string) => void }) {
  const BotService = useService();
  const read = useCallback((signal: AbortSignal) => BotService.readTopic.with({ signal })(id, 0), [id]);
  const { value, error } = useScopedRead(true, read, useBotVersion(), id);
  if (!value) return <p role="status">{error || '正在读取事项…'}</p>;
  const { conversation, tasks, plan } = value;
  const manual = tasks.find((t) => !t.scheduled);
  const rows = tasks.filter((t) => t.ref.runId === manual?.ref.runId);
  const ding = /钉钉.*待办|dws todo/i.test([plan?.goal, ...rows.map((t) => t.prompt)].join(' '));
  return (
    <section aria-label="事项状态" className="max-w-full space-y-2 text-sm">
      <div className="font-medium wrap-anywhere">
        {conversation.title} · {botTaskState[conversation.status] ?? conversation.status}
      </div>
      {rows.map((task) => (
        <div className="space-y-1.5" key={task.ref.taskId}>
          <div className="text-muted-foreground text-xs wrap-anywhere">
            {task.name} · {botStatus(task)}
            {task.completedAt > 0 && ' · ' + new Date(task.completedAt).toLocaleString()}
          </div>
          {task.error && (
            <p className="wrap-anywhere">{task.error === '工作者已取消' ? '任务已取消，历史记录未注明取消来源。' : task.error}</p>
          )}
          {ding && task.agent === 'pi' && task.status === 'cancelled' && (
            <p className="text-muted-foreground text-xs">原 Pi 任务没有命令行工具，重新执行仍受此限制。可直接读取钉钉待办。</p>
          )}
          {task.status === 'cancelled' && !task.ref.dispatchId && !task.scheduled && (
            <p className="text-muted-foreground text-xs">任务未派发，请新建计划重新执行。</p>
          )}
          <RestartTask task={task} key={task.ref.dispatchId} />
        </div>
      ))}
      {ding && <DingTalkTodos />}
      <Button size="xs" variant="outline" onClick={() => open(id)}>
        查看原话题
      </Button>
    </section>
  );
}
