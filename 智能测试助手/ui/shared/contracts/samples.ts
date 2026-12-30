import type { IndexedFrame, Replay } from './replay.ts';
import { fromIndex } from '../replay/timeline.ts';

// Pure fixtures for consumers. Deliberately no successful run IDs or executable drafts.
export const todo: Replay = {
  runId: 'demo',
  rowId: 'todo',
  items: [
    {
      seq: 1,
      title: '打开待办页',
      detail: '进入本地示例页面',
      status: 'passed',
      source: 'playwright',
      at: 1000,
      duration: 420,
      image: true,
    },
    {
      seq: 2,
      title: '输入「准备周报」',
      detail: '填写新增待办输入框',
      status: 'passed',
      source: 'midscene',
      at: 2200,
      duration: 960,
      image: true,
      x: 64,
      y: 36,
      tokens: 648,
    },
    {
      seq: 3,
      title: '按回车提交',
      detail: '新增一条待办事项',
      status: 'passed',
      source: 'midscene',
      at: 3600,
      duration: 530,
      image: true,
      tokens: 302,
    },
    {
      seq: 4,
      title: '验证列表中出现「准备周报」',
      detail: '列表已显示新增的待办事项',
      status: 'passed',
      source: 'midscene',
      at: 4850,
      duration: 820,
      image: true,
      tokens: 415,
    },
  ],
};
export const desktop: Replay = {
  runId: 'demo',
  rowId: 'desktop',
  items: [
    { seq: 1, title: '选择窗口', source: 'desktop', status: 'passed', detail: '已选定测试窗口', duration: 56 },
    { seq: 2, title: '点击「保存」', source: 'desktop', status: 'passed', duration: 320 },
    { seq: 3, title: '检查保存提示', source: 'desktop', status: 'failed', detail: '等待后未找到预期提示', duration: 1500 },
  ],
};
export const http: Replay = {
  runId: 'demo',
  rowId: 'http',
  items: [
    { seq: 1, title: '读取请求摘要', detail: '已保存的网页采集记录', source: 'capture', status: 'passed' },
    { seq: 2, title: 'GET /orders', detail: 'HTTP 200', source: 'http', status: 'passed', duration: 210 },
    { seq: 3, title: '检查订单条数', detail: '实际结果为空列表', source: 'http', status: 'failed', duration: 2 },
    { seq: 4, title: '读取订单明细', detail: '没有可用的订单编号', source: 'http', status: 'skipped' },
  ],
};
export const mixedIndex: IndexedFrame[] = [
  { index: 1, seq: 1, title: '分析页面', status: 'passed', at: 100, executionId: 'e', taskId: 't' },
  { index: 1, seq: 1, title: '分析页面', status: 'passed', at: 100, duration: 630, executionId: 'e', taskId: 't' },
  {
    index: 1,
    seq: 2,
    title: '点击提交',
    instruction: '完成订单',
    status: 'passed',
    at: 880,
    duration: 104,
    executionId: 'e',
    taskId: 'u',
  },
];
export const mixed = [
  fromIndex({ runId: 'demo', rowId: 'web' }, 0, mixedIndex, [
    { text: '打开订单列表', status: 'passed', duration: 153 },
    { text: '确认表格可见', status: 'passed', duration: 87 },
  ]),
  fromIndex({ runId: 'demo', rowId: 'ai' }, 1, mixedIndex, [{ text: '完成订单', status: 'passed' }]),
];
export const damagedIndex = [null, { index: 0, title: 12 }, ...mixedIndex, { index: 'missing' }];
export const broken = fromIndex({ runId: 'demo', rowId: 'damaged' }, 0, damagedIndex, [
  { text: '读取订单', status: 'failed', error: '此行报告不完整，已恢复执行步骤。' },
]);
export const samples = { todo, desktop, http, web: mixed[0]!, ai: mixed[1]!, broken };
