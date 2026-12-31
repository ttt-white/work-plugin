import type { ScreenshotPolicy } from '../shared/evidence-policy.tsx';
// The runner's JSON names are case-sensitive. Saved references use ID, IPC handles use Id.
export type Mode = 'ai' | 'script' | 'yaml';
export type Browser = 'headless' | 'headed' | 'ego';
export interface Named {
  id: string;
  name: string;
}
export interface Group extends Named {
  parentID: string;
}
// The original runner and existing local books call the built-in case group
// “默认项目”. Keep the stored name and ID intact, including in exported JSON.
export function groupLabel(group: Named) {
  return group.id === 'default' && group.name === '默认项目' ? '默认分组' : group.name;
}
export interface WebCase extends Named {
  projectID: string;
  mode: Mode;
  url: string;
  steps: string;
  expected: string;
  script: string;
  egoScript: string;
  yaml: string;
  data: string;
  datasetID: string;
  hasLogin: boolean;
  tags: string;
  owner: string;
  priority: string;
}
export type ScriptKey = 'script' | 'egoScript';
export interface Shared extends Named {
  kind: 'ai' | 'script' | 'ego';
  body: string;
}
export interface Dataset extends Named {
  data: string;
}
export interface Mapping {
  from: string;
  to: string;
}
export interface Environment extends Named {
  mappings: Mapping[];
}
export interface Profile {
  engine: 'chromium' | 'firefox' | 'webkit';
  width: number;
  height: number;
  color: 'light' | 'dark';
}
export interface Mock {
  method: string;
  path: string;
  status: number;
  body: string;
  delay: number;
}
export interface Checks {
  evidence?: boolean;
  accessibility?: boolean;
  mocks?: Mock[];
  visual?: {
    masks?: string[];
    pixels: number;
    percent: number;
    tolerance: number;
  };
}
export interface Suite extends Named {
  caseIDs: string[];
  browser: Browser;
  workers: number;
  environmentID: string;
  profiles?: Profile[];
  checks?: Checks;
}
export interface Timed {
  suiteID: string;
  frequency: 'hourly' | 'daily' | 'weekdays';
  at: string;
  paused?: string;
  lastSlot?: string;
}
export interface Revision {
  case: WebCase;
  at: number;
  version: string;
}
export type Video = 'off' | 'all' | 'failed';
export interface Settings {
  video: Video;
  screenshotPolicy: ScreenshotPolicy;
  workers: number;
  monthlyTokens: number;
  replanningLimit?: number;
}
export interface Assets {
  revision: string;
  limit: number;
  projects: Group[];
  cases: WebCase[];
  datasets: Dataset[];
  sharedSteps: Shared[];
  environments: Environment[];
  suites: Suite[];
  timed: Timed[];
  video: Video;
  screenshotPolicy: ScreenshotPolicy;
  monthlyTokens: number;
  replanningLimit?: number;
  providers: (Named & { models: { id: string; family: string }[] })[];
  selected: string;
}
export interface Launch {
  caseIDs?: string[];
  suiteID?: string;
  browser?: Browser;
  workers?: number;
  environmentID?: string;
  keepOrigins?: string[];
  retryID?: string;
}
export interface PreviewRow extends Named {
  baseID?: string;
  mode: Mode;
  source: string;
  url: string;
  profile?: Profile;
  version: string;
  login: boolean;
  usesAI: boolean;
  changed: boolean;
  issue?: string;
}
export interface Preview {
  previewId: string;
  total: number;
  writes: number;
  script: boolean;
  video: Video;
  screenshotPolicy: ScreenshotPolicy;
  plan: {
    screenshotPolicy: ScreenshotPolicy;
    cases: PreviewRow[];
    unmapped: string[];
    suite: string;
    environment: string;
    browser: Browser;
    workers: number;
    model: string;
    modelIssue?: string;
    modelChanged?: boolean;
    previousModel?: string;
    mockCount?: number;
    visual?: boolean;
  };
}
export interface Summary {
  runId: string;
  name: string;
  status: string;
  browser: Browser;
  model: string;
  started: number;
  duration: number;
  parentId?: string;
  total: number;
  counts: Record<string, number>;
  tokens: number;
  last: string;
}
export interface Reports {
  items: Summary[];
  total: number;
  used: number;
  limit: number;
}
export interface Visual {
  state: string;
  message: string;
  currentHash?: string;
  baseHash?: string;
  pixels: number;
  allowed: number;
  total: number;
}
export interface Row {
  rowId: string;
  baseId: string;
  index: number;
  name: string;
  mode: Mode;
  status: string;
  started: number;
  duration: number;
  profile?: Profile;
  category?: string;
  tokens: number;
  replans: number;
  hasVideo: boolean;
  visual?: Visual;
}
export interface Run extends Summary {
  rows: Row[];
  firstFailed: number;
  error?: string;
}
export interface Frame {
  seq: number;
  source: string;
  title: string;
  detail: string;
  status: string;
  duration: number;
  at: number;
  image?: boolean;
  x?: number;
  y?: number;
  tokens?: number;
}
export interface Replay {
  items: Frame[];
  total: number;
  error?: string;
  screenshot: boolean;
  failedStep?: number;
  videoStarted?: number;
  evidence?: {
    console: number;
    exceptions: number;
    network: number;
    mockHits: number;
  };
  capture?: {
    unavailable?: boolean;
    count: number;
    truncated?: boolean;
    calls?: {
      method: string;
      path: string;
      status: number;
      step: number;
      elapsed: number;
    }[];
  };
}
export interface Finding {
  caseId: string;
  change: string;
  failure: string;
  advice: string;
  lastPassedId?: string;
  lastPassedAt?: number;
  previousId?: string;
  delta: number;
  version: string;
  changed?: boolean;
}
export interface Stat {
  name: string;
  passed: number;
  failed: number;
  other: number;
  firstFailed: number;
  recovered: number;
  retries: number;
  streak: number;
  p50: number;
  p95: number;
  samples: number;
  max: number;
  runID?: string;
  caseID?: string;
}
export interface Quality {
  summary: Stat;
  trend: Stat[];
  failures: Stat[];
  rows: Stat[];
  total: number;
  offset: number;
  limit: number;
}
export interface Runtime {
  shared?: boolean;
  components?: {
    id: string;
    name: string;
    minimumVersion: string;
    version: string;
    path: string;
    source: 'local' | 'shared';
    status: string;
  }[];
  tools: boolean;
  node: number;
  nodeVersion?: string;
  playwright: string;
  midscene: string;
  ego: boolean;
  limit: number;
  browsers?: Record<string, boolean>;
}
export interface Install {
  id: string;
  component: string;
  progress: number;
  stage: string;
  status: string;
  error?: string;
}
export interface Job {
  status: 'running' | 'done' | 'cancelled';
  result?: string;
}
export type RowRef = { runId: string; rowId: string };
export const browsers = {
  headless: 'Playwright · 无头',
  headed: 'Playwright · 可视化',
  ego: 'ego lite',
};
export const engines = {
  chromium: 'Chromium',
  firefox: 'Firefox',
  webkit: 'WebKit',
};
export const modes = { script: '脚本', ai: 'AI 操作', yaml: 'YAML' };
export const videos = { off: '不录屏', failed: '只保留失败', all: '全部保留' };
export const frequencies = {
  daily: '每天',
  weekdays: '工作日',
  hourly: '每小时',
};
export const states: Record<string, string> = {
  passed: '通过',
  failed: '失败',
  running: '运行中',
  queued: '排队中',
  pending: '等待中',
  waiting: '等待中',
  stopping: '停止中',
  stopped: '已停止',
  cancelled: '已取消',
  canceled: '已取消',
  interrupted: '中断',
  skipped: '跳过',
  timedOut: '超时',
  error: '异常',
  completed: '已完成',
  success: '已完成',
};
export const active = (status: string) => ['running', 'queued', 'stopping', 'waiting', 'pending'].includes(status);
export const scriptKey = (browser: Browser): ScriptKey => (browser === 'ego' ? 'egoScript' : 'script');
export const scriptLabel = (browser: Browser) => (browser === 'ego' ? 'ego lite' : 'Playwright');
export const duration = (ms: number) =>
  !Number.isFinite(ms) || ms < 0
    ? '—'
    : ms < 1000
      ? ms + ' ms'
      : ms < 60000
        ? (ms / 1000).toFixed(1) + ' s'
        : Math.floor(ms / 60000) + ' 分 ' + Math.floor((ms % 60000) / 1000) + ' 秒';
export const dateText = (ms?: number) =>
  ms
    ? new Date(ms).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '—';
export const profileLabel = (p: Profile) => `${engines[p.engine]} ${p.width}×${p.height} ${p.color === 'dark' ? '深色' : '浅色'}`;
export const errorText = (v: unknown) => (v instanceof Error ? v.message : typeof v === 'string' ? v : '操作未完成，请重试');
export const json = (value: unknown) => JSON.stringify(value, null, 2);
export const bytes = (text: string) => new TextEncoder().encode(text).length;
export const token = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export function blank(projectID = ''): WebCase {
  return {
    id: '',
    name: '',
    projectID,
    mode: 'script',
    url: '',
    steps: '',
    expected: '',
    script: '',
    egoScript: '',
    yaml: '',
    data: '',
    datasetID: '',
    hasLogin: false,
    tags: '',
    owner: '',
    priority: '',
  };
}
export function emptyAssets(): Assets {
  return {
    revision: '',
    limit: 2,
    projects: [{ id: 'default', name: '默认项目', parentID: '' }],
    cases: [],
    datasets: [],
    sharedSteps: [],
    environments: [],
    suites: [],
    timed: [],
    video: 'off',
    screenshotPolicy: 'all',
    monthlyTokens: 0,
    providers: [],
    selected: '',
  };
}
export function normalizeCase(c: Partial<WebCase>): WebCase {
  const result = blank();
  for (const key of Object.keys(result) as (keyof WebCase)[]) {
    if (key === 'mode') {
      if (c.mode && Object.hasOwn(modes, c.mode)) result.mode = c.mode;
    } else if (key === 'hasLogin') result.hasLogin = c.hasLogin === true;
    else if (typeof c[key] === 'string') result[key] = c[key];
  }
  return result;
}
export function normalizeAssets(data: Partial<Assets>): Assets {
  if (!data || typeof data.revision !== 'string' || !data.revision) throw Error('测试库没有返回有效版本，请重新读取');
  return {
    ...emptyAssets(),
    ...data,
    limit: Math.max(1, data.limit || 1),
    projects: data.projects ?? [],
    cases: (data.cases ?? []).filter((c) => Object.hasOwn(modes, c.mode)).map(normalizeCase),
    sharedSteps: data.sharedSteps ?? [],
    datasets: data.datasets ?? [],
    environments: data.environments ?? [],
    suites: (data.suites ?? []).filter((s) => Object.hasOwn(browsers, s.browser)),
    timed: data.timed ?? [],
    providers: data.providers ?? [],
    video: data.video || 'off',
    screenshotPolicy: data.screenshotPolicy === 'failure' ? 'failure' : 'all',
  };
}
export function orderExample(projectID = ''): WebCase {
  return {
    ...blank(projectID),
    name: '订单查询',
    url: 'http://127.0.0.1:4178/orders',
    data: json([{ order: '01' }, { order: '02' }]),
    steps: '在订单号中输入 {{data.order}}\n点击查询',
    expected: '显示订单 {{data.order}} 已完成',
    script: `await page.getByLabel('订单号').fill(data.order)
await page.getByRole('button', { name: '查询' }).click()
await expect(page.getByRole('status')).toHaveText(
  '订单 ' + data.order + ' 已完成'
)`,
    egoScript: `await page.snapshot()
await page.fill('#order', data.order)
await page.click('button')
await page.waitForSelector('output:not(:empty)')
assert.equal(await page.evaluate(() => document.querySelector('output').textContent), '订单 ' + data.order + ' 已完成')`,
    yaml: `tasks:
  - name: 订单查询
    flow:
      - aiAct: "输入订单号 {{data.order}} 后点击查询"
      - aiAssert: "显示订单 {{data.order}} 已完成"`,
  };
}
export function matrixPreset(): Profile[] {
  return (
    [
      [1280, 800],
      [390, 844],
    ] as const
  ).flatMap(([width, height]) =>
    (['light', 'dark'] as const).map((color) => ({
      width,
      height,
      color,
      engine: 'chromium' as const,
    })),
  );
}
