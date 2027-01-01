export const sources = {
  auto: '自动查找',
  file: 'TAPD 独立配置',
  codex: 'Codex',
  pi: 'Pi',
  environment: '系统环境变量',
} as const;
export type Source = keyof typeof sources;
export const kinds = { story: '需求', bug: 'Bug' } as const;
export const storyDocId = 'tapd-story-doc';
export type Kind = keyof typeof kinds;
export type Tab = Kind | 'saved';
export const project = { id: '68905005', name: 'CPS项目汇总' } as const;
export const pageSize = 20;
export const defaults: Record<Kind, string[]> = {
  story: ['new', 'in_progress'],
  bug: ['new', 'in_progress', 'reopened'],
};
export const fallbackStatus: Record<Kind, Record<string, string>> = {
  story: {
    new: '需求',
    in_progress: '开发',
    testing: '测试',
    closed: '完成',
    workflow_suspended: '流程挂起',
    workflow_end: '流程终止',
  },
  bug: {
    new: '新',
    in_progress: '接受/处理',
    reopened: '重新打开',
    resolved: '提交测试',
    rejected: '待讨论',
    closed: '已关闭',
    suspended: '挂起',
  },
};
export type Connection = {
  relatedDisabledReason: string;
  projects: { id: string; name: string }[];
  source: Exclude<Source, 'auto'>;
  transport: 'stdio' | 'Streamable HTTP';
  session: string;
  writes: Record<Kind, boolean>;
  commentDisabledReason: string;
  timesheets: boolean;
};
export type Iteration = { id: string; name: string; start: string; end: string; current: boolean };
export type WindowInfo = {
  updatedAt?: number;
  today: string;
  start: string;
  end: string;
  iterations: Iteration[];
  statuses: Record<Kind, Record<string, string>>;
};
export type Counts = Record<string, { done: number; total: number }>;
export type Identity = { workspace: string; kind: Kind; id: string };
export type Item = Identity & {
  title: string;
  status: string;
  priority: string;
  owner: string;
  modified: string;
  iterationId?: string;
  iterationName?: string;
};
export type Saved = Item & { project: string };
export type Block = { type: 'text'; value: string } | { type: 'image'; key: string; alt: string };
export type IssueComment = {
  id: string;
  author: string;
  created: string;
  remark: boolean;
  blocks: Block[];
  truncated: boolean;
};
export const commentLimit = 12000;
export type CommentSubmission = Target & { text: string; submissionId: string; confirm: true };
export type CommentResult =
  { status: 'posted'; comment: IssueComment } | { status: 'failed' | 'unknown'; message: string };
export type CommentPage = { updatedAt?: number; comments: IssueComment[]; hasMore: boolean };
export type Detail = Item & {
  updatedAt?: number;
  description: string;
  blocks: Block[];
  truncated: boolean;
  creator: string;
  created: string;
  due: string;
  severity: string;
  link: string;
  developer: string;
  cc: string;
  participant: string;
  attachments: Block[];
  attachmentError?: string;
};
export type Filters = { query: string; related: boolean; statuses: string[]; iteration: string };
export type Page = { updatedAt?: number; items: Item[]; total: number | null; hasMore: boolean; scanning?: boolean };
export type Session = { session: string; workspace: string };
export type Target = Identity & Session;
export type Timesheet = {
  id: string;
  owner: string;
  date: string;
  duration: string;
  memo: string;
  modified: string;
};
export type TimesheetPage = { records: Timesheet[]; hasMore: boolean; updatedAt: number };
export type TimesheetForm = { members: string[]; defaultOwner: string; create: boolean; update: boolean; disabledReason: string };
export type TimesheetSubmission = Target & {
  owner: string;
  date: string;
  duration: string;
  memo: string;
  record?: { id: string; modified: string };
  submissionId: string;
  confirm: true;
};
export type TimesheetResult =
  | { status: 'saved'; record: Timesheet }
  | { status: 'conflict'; record: Timesheet; message: string }
  | { status: 'failed' | 'unknown'; message: string };
export type ListQuery = Filters & Session & { kind: Kind; page: number; refresh?: boolean };
export type Batch = Session & { kind: Kind; ids: string[] };
export type Option = { value: string; label: string };
export type Field = {
  key: string;
  label: string;
  value: string;
  type: 'text' | 'long' | 'number' | 'integer' | 'date' | 'datetime' | 'select' | 'people' | 'multi' | 'description';
  options?: Option[];
  reason?: string;
  required?: boolean;
  group: 'main' | 'more' | 'custom' | 'system';
};
export const previewTags = [
  'div',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'em',
  'u',
  's',
  'sub',
  'sup',
  'ol',
  'ul',
  'li',
  'blockquote',
  'pre',
  'code',
  'br',
  'hr',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'td',
  'th',
] as const;
export type PreviewNode =
  | string
  | Extract<Block, { type: 'image' }>
  | {
      type: 'element';
      tag: (typeof previewTags)[number];
      children: PreviewNode[];
      colSpan?: number;
      rowSpan?: number;
      start?: number;
    };
export type DescriptionPreview = { nodes: PreviewNode[]; truncated: boolean };
export type Form = {
  token: string;
  fields: Field[];
  members: string[];
  required: Record<string, string[]>;
  markdown: string;
  mediaFingerprint: string;
  preview?: DescriptionPreview;
};
export type Changes = { fields: Record<string, string>; description?: string };
export type Diff = { label: string; before: string; after: string; note?: string };
export type Review = { token: string; changes: Diff[] };
export type ImagePart = { data: string; mime: string; next: number | null };
export interface Requests {
  'tapd.connect': [{ source: Source; reuse?: boolean }, Connection];
  'tapd.iterations': [Session & { refresh?: boolean }, WindowInfo];
  'tapd.progress': [Session & { ids: string[]; refresh?: boolean }, Counts];
  'tapd.list': [ListQuery, Page];
  'tapd.batch': [Batch, Item[]];
  'tapd.detail': [Target & { refresh?: boolean }, Detail];
  'tapd.comments': [Target & { page: number; refresh?: boolean }, CommentPage];
  'tapd.addComment': [CommentSubmission, CommentResult];
  'tapd.timesheets': [Target & { page: number; date?: string; owner?: string }, TimesheetPage];
  'tapd.timesheetForm': [Target, TimesheetForm];
  'tapd.saveTimesheet': [TimesheetSubmission, TimesheetResult];
  'tapd.image': [Target & { key: string; offset: number }, ImagePart];
  'tapd.open': [Target, boolean];
  'tapd.form': [Target, Form];
  'tapd.review': [Target & { token: string; changes: Changes }, Review];
  'tapd.save': [Target & { token: string; confirm: true }, { verified: boolean; unmatched: string[] }];
}
export const itemKey = (item: Identity) => [item.workspace, item.kind, item.id].join('/');
export function shortId(id: string) {
  return id.startsWith('11' + project.id) && id.length === 19 ? id.slice(-9).replace(/^0+(?=\d)/, '') : id;
}
