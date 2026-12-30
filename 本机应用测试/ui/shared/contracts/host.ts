import type { Run, State } from '../../client.ts';
import { verbs, type Action } from '../../plan.ts';

export const hostContract = 'work.testing/host/1';
export const desktopPermission = 'testing:desktop';
export const desktopPage = [
  'testing.desktop.status',
  'testing.desktop.select',
  'testing.desktop.read',
  'testing.desktop.close',
  'testing.runs.preview',
  'testing.runs.start',
  'testing.runs.get',
  'testing.runs.stop',
  'testing.reports.list',
  'testing.replay.list',
  'testing.assets.list',
  'testing.assets.save',
  'testing.assets.delete',
  'testing.desktop.retryRecord',
  'testing.drafts.importSelection',
] as const;
export const desktopPanel = ['testing.runs.get', 'testing.runs.stop'] as const;
export const hostSamples = {
  granted: { platform: 'darwin', version: '27.2', supported: true, authorized: true, granted: true },
  missingPermission: { platform: 'darwin', version: '27.2', supported: true, authorized: false, granted: true },
  unsupported: { platform: 'linux', version: '', supported: false, authorized: false, granted: true },
  preview: { previewId: 'sample-preview-001', expires: 1798462920000, total: 5 },
  approval: {
    review: 'run',
    app: '示例应用',
    window: '工作台专用测试窗口',
    version: 1,
    steps: [
      '1. 填写「测试名称」 · 2 字 · 覆盖原内容',
      '2. 向下滚动「纵向滚动条」',
      '3. 向右滚动「横向滚动条」',
      '4. 点击「提交测试」',
      '5. 检查「操作通过」',
    ],
  },
  approved: { runId: 'sample-run-001' },
  denied: { error: '本机测试未授权，请检查项目权限和辅助功能' },
  cancelled: { error: '已取消执行' },
  expired: { error: '窗口授权或预览已失效，请重新选择并核对' },
  timeout: { error: 'Host timed out', lookup: { requestId: 'sample-request-001' } },
  changed: { error: '插件、项目或窗口已更改，请重新操作' },
  missingEvidence: { items: [], total: 0, error: '无步骤记录' },
};
// Inert samples are consumed only by contract tests and the preview harness.
export function sampleRun(status: State = 'passed', current = 5): Run {
  const actions: Action[] = ['fill', 'down', 'right', 'press', 'check'];
  const started = 1798462800000;
  return {
    runId: 'sample-run-001',
    started,
    duration: 1020,
    current,
    total: 5,
    status,
    rows: actions.map((action, i) => {
      const result: State =
        i + 1 < current ? 'passed' : i + 1 === current ? status : status === 'running' ? 'pending' : 'skipped';
      return {
        rowId: 'sample-row-' + (i + 1),
        seq: i + 1,
        line: i + 1,
        action,
        status: result,
        duration: result === 'passed' ? 204 : 0,
        category:
          result === 'skipped'
            ? 'previous'
            : result === 'unknown'
              ? 'unconfirmed'
              : result === 'stopped'
                ? 'stopped'
                : result === 'failed'
                  ? 'changed'
                  : '',
      };
    }),
  };
}
export function desktopReplay(run: Run) {
  return {
    runId: run.runId,
    rowId: run.runId,
    hasVideo: false,
    total: run.rows.length,
    items: run.rows.map((row) => ({
      seq: row.seq,
      source: 'desktop',
      title: verbs[row.action],
      duration: row.duration,
      status: row.status,
      category: row.category,
    })),
  };
}
export const desktopSamples = {
  passed: desktopReplay(sampleRun()),
  failed: desktopReplay(sampleRun('failed', 3)),
  stopped: desktopReplay(sampleRun('stopped', 2)),
  unconfirmed: desktopReplay(sampleRun('unknown', 4)),
};
