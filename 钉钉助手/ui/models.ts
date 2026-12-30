// JSON records exchanged with worker/desk. Times are Unix milliseconds.
export type Account = {
  id: string;
  name: string;
  org: string;
  status: string;
  current: boolean;
};

/**
 * Details belong to the source message. They are never
 * duplicated in the task or sent to the personal todo API as metadata.
 */
export type Detail = {
  label: string;
  value: string;
};

export type Draft = {
  title: string;
  due: number;
  priority: number;
  note: string;
};

export type Matches = {
  messages: Message[];
  more: boolean;
};

export type Message = {
  id: string;
  time: number;
  sender: string;
  person: string;
  chat: string;
  origin: string;
  rule: string;
  body: string;
  details: Detail[];
  reason: string;
  read: boolean;
  test: boolean;
};

export type Preferences = {
  days: number;
  autoSync: boolean;
  notify: boolean;
};

export type PullResult = {
  count: number;
  complete: boolean;
  skipped: number;
};

export type Results = {
  items: Target[];
  more: boolean;
  nextCursor?: string;
  warning?: string;
  skipped?: boolean;
};

export type Rule = {
  id: string;
  name: string;
  kind: string;
  target: string;
  label: string;
  groups?: Target[];
  keywords: string;
  mode: string;
  enabled: boolean;
};

export type SheetFile = {
  content?: string;
  id: string;
  name: string;
  origin: string;
  time: number;
  sheets: number;
  closed: number;
  others: number;
  problem: string;
  issues: SheetIssue[];
};

export type SheetIssue = {
  id: string;
  source: SheetSource;
  draft: Draft;
  mine: boolean;
  reason: string;
  taskId: string;
  deleted: boolean;
};

export type SheetOptions = {
  aliases: string;
  auto: boolean;
};

export type SheetProgress = {
  busy: boolean;
  phase: string;
  processed: number;
  total: number;
  error: string;
  revision: string;
};

export type SheetReport = {
  id: string;
  start: number;
  end: number;
  files: SheetFile[];
  warnings: string[];
  created: number;
  options: SheetOptions;
};

export type SheetSource = {
  current?: string;
  proposed?: string;
  fileId: string;
  file: string;
  sheet: string;
  row: number;
  reference: string;
  assignee: string;
  status: string;
};

export type Snapshot = {
  sheetProgress: SheetProgress;
  streamLimit: number;
  profile: string;
  accounts: Account[];
  cli: string;
  warning: string;
  prefs: Preferences;
  rules: Rule[];
  messages: Message[];
  tasks: Task[];
  streams: Stream[];
  running: boolean;
  stopping: boolean;
  more: boolean;
  total: number;
  unread: number;
};

export type Stream = {
  scope: string;
  state: string;
  problem: string;
  received: number;
  last: number;
  skipped: number;
};

export type Target = {
  id: string;
  name: string;
  detail: string;
};

export type Task = {
  spreadsheet?: SheetSource;
  id: string;
  source: string;
  created: number;
  revision: number;
  draft: Draft;
  done: boolean;
  test: boolean;
  remote: string;
  sync: string;
  problem: string;
};
