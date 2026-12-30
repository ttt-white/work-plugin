import type { BotTaskBinding, BotTaskRef } from '../../contracts';

export type MessagesLocation = { topic?: string };
// In-memory only. A different retry or a different desktop window never
// inherits text intended for an earlier provider turn.
export const taskDrafts = new Map<string, string>();
export type BotPane = { task: BotTaskBinding; pinned: boolean; draft: boolean; deliveryOpen?: boolean };

// Dispatch changes on retry. Only one live pane follows the logical task.
export const botPaneId = (ref: BotTaskRef) => 'plugin-task:' + ref.runId + ':' + ref.taskId;
export const botTaskState: Record<string, string> = {
  verifying: '执行结束 · 等待验收',
  verification_failed: '验收失败',
  starting: '启动中',
  pausing: '正在暂停',
  draft: '待确认',
  declined: '已拒绝',
  asking: '等你回复',
  active: '进行中',
  pending: '等待依赖',
  queued: '排队中',
  blocked: '等待条件',
  ready: '等待窗格',
  running: '执行中',
  waiting: '待处理',
  paused: '已暂停',
  completed: '已完成',
  failed: '失败',
  skipped: '已跳过',
  cancelled: '已停止',
  unconfirmed: '待核实',
  stopping: '停止中',
  partial: '部分完成',
};
export function botStatus(task: BotTaskBinding) {
  if (task.saving) return '保存中';
  if (task.held && !task.completedAt) return task.status === 'running' || task.status === 'pausing' ? '正在暂停' : '已暂停';
  if (task.ready) return '等待窗格';
  if (task.unclaimed && task.status === 'queued') return '等待接管';
  return botTaskState[task.status] ?? task.status;
}
