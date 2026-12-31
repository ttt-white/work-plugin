/** Work runner v1. Wire samples contain no native approval fields and never enter runtime state. */
import type { Launch, Preview, Reports, Run, Runtime } from '../../web/model.ts';
export type { Launch, Preview, PreviewRow, Profile, Row, Run, Runtime, Summary, Reports, Install } from '../../web/model.ts';
export const runContract = 'work.testing/runs/1';
export const protocol = 'work.testing/1';
export type Start = { previewId: string; requestId: string };
export type Lookup = { runId: string; cursor?: number; size?: number } | { requestId: string };
export type Cancel = { runId: string };
export type Capture = { origin: string };
export type CancelJob = { jobId: string };
const profile = { engine: 'chromium', width: 390, height: 844, color: 'dark' } as const;
const runId = 'sample-batch-web-1',
  rowId = 'sample-order~data2@phone-dark';
const request = { suiteID: 'sample-orders' } satisfies Launch;
const preview = {
  previewId: 'sample-preview-1',
  total: 1,
  writes: 0,
  script: true,
  video: 'off',
  screenshotPolicy: 'all',
  plan: {
    screenshotPolicy: 'all',
    cases: [
      {
        id: rowId,
        baseID: 'sample-order',
        name: '订单查询 · 数据 2',
        mode: 'script',
        source: 'http://127.0.0.1:4178',
        url: 'http://127.0.0.1:4178/orders',
        profile,
        version: 'v1',
        login: false,
        usesAI: false,
        changed: false,
      },
    ],
    unmapped: [],
    suite: '小屏回归',
    environment: '',
    browser: 'headless',
    workers: 1,
    model: '',
  },
} satisfies Preview;
const batch = {
  runId,
  status: 'failed',
  name: '小屏回归',
  browser: 'headless',
  model: '',
  started: 1798462800000,
  duration: 1510,
  total: 1,
  counts: { failed: 1 },
  tokens: 0,
  last: '',
} as const;
const detail = {
  ...batch,
  firstFailed: 0,
  rows: [
    {
      rowId,
      baseId: 'sample-order',
      index: 0,
      name: '订单查询 · 数据 2',
      mode: 'script',
      profile,
      status: 'failed',
      category: '断言',
      started: batch.started,
      duration: 1470,
      tokens: 0,
      replans: 0,
      hasVideo: false,
    },
  ],
} satisfies Run;
export const runSamples = {
  preview: { input: { request }, result: preview },
  start: { input: { previewId: preview.previewId, requestId: 'sample-request-1' } satisfies Start, result: { runId } },
  list: { items: [batch], total: 1, used: 0, limit: 2 } satisfies Reports,
  detail,
  retry: { request: { retryID: runId, caseIDs: [rowId] } satisfies Launch },
  stop: { runId } satisfies Cancel,
  denied: { error: '当前项目未授权网页测试' },
  cancelled: { error: '用户已取消' },
  timeout: { error: 'Host timed out', lookup: { requestId: 'sample-request-1' } satisfies Lookup },
  missingEvidence: { items: [], total: 0, screenshot: false, error: '未保存截图' },
  runtime: {
    tools: true,
    node: 24,
    playwright: '1.66.1',
    midscene: '1.21.2',
    ego: false,
    browsers: { chromium: true, firefox: false, webkit: false },
    limit: 2,
  } satisfies Runtime,
  capture: {
    input: { origin: 'http://127.0.0.1:4178/orders' },
    result: { jobId: 'sample-capture-1' },
    cancel: { jobId: 'sample-capture-1' },
  },
  slots: [
    { used: 0, limit: 2 },
    { used: 1, limit: 2 },
    { used: 2, limit: 2 },
    { used: 1, limit: 2 },
  ],
} as const;
