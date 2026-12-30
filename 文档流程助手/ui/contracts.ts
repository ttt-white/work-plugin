// Plugin-owned wire contract. No import from the host application.
export interface BotActivity {
  notes: BotNote[];
  notices: BotInboxEntry[];
}

export interface BotAnswer {
  person: string;
  proxy?: boolean;
  selected?: string[];
  text?: string;
  values?: string[];
  at: number;
}

export interface BotCard {
  revision: number;
  spec: BotCardSpec;
  state: string;
  answers?: BotAnswer[];
  group?: string;
}

export interface BotCardRequest {
  topicId: string;
  seq: number;
  revision: number;
  action: string;
  requestId: string;
  answer: BotAnswer;
  complete?: boolean;
  group?: string;
  title?: string;
  people?: string[];
  scope?: BotScope;
}

export interface BotCardSpec {
  kind: string;
  title: string;
  options?: string[];
  multiple?: boolean;
  allowText?: boolean;
  skippable?: boolean;
  people?: string[];
  fields?: string[];
  allowEdit?: boolean;
  anonymous?: boolean;
  deadline?: number;
}

export interface BotControl {
  model?: string;
  answer?: BotAnswer;
  skip?: boolean;
  verified?: boolean;
  ref: BotTaskRef;
  action: string;
  body: string;
  exchangeId: string;
  interrupt: boolean;
}

export interface BotConversation {
  id: string;
  kind: string;
  profileId: string;
  title: string;
  scope: BotScope;
  preview: string;
  status: string;
  updatedAt: number;
  unread: number;
}

export interface BotFile {
  id: string;
  path: string;
  kind: string;
  added: number;
  removed: number;
}

export interface BotFollowRun {
  id: string;
  runId?: string;
  createdAt: number;
  status: string;
  error?: string;
  posted?: boolean;
  messageSeq?: number;
}

export interface BotFollowUp {
  schedule: BotSchedule;
  requestId: string;
  prompt: string;
  profileId: string;
  profileRevision: number;
  agent: string;
  model: string;
  onceAt?: number;
  runs?: BotFollowRun[];
}

export interface BotInbox {
  reviewPlans?: boolean;
  profiles: BotProfile[];
  conversations: BotConversation[];
}

export interface BotInboxEntry {
  pending?: boolean;
  snoozedUntil?: number;
  deadline?: number;
  canReply?: boolean;
  link?: string;
  ref?: BotTaskRef;
  exchangeId?: string;
  wants?: string;
  topicId: string;
  seq: number;
  title: string;
  profileId: string;
  kind: string;
  status: string;
  body: string;
  createdAt: number;
  card?: BotCard;
  archived: boolean;
  summary?: string;
}

export interface BotInboxPage {
  entries: BotInboxEntry[];
  more: boolean;
  preferences: BotPreferences;
  used: number;
}

export interface BotMention {
  kind: string;
  id: string;
  label: string;
  start: number;
}

export interface BotMessage {
  context?: BotMessageContext;
  card?: BotCard;
  seq: number;
  role: string;
  body: string;
  link: string;
  createdAt: number;
  mentions?: BotMention[];
  quote?: BotQuote;
  activity?: BotReplyActivity;
}

export interface BotMessageContext {
  plugin?: BotPluginResult;
  retry?: BotMessageRetry;
  status?: string;
  ref?: BotTaskRef;
  exchangeId?: string;
  profileId?: string;
  name?: string;
  avatar?: string;
  runId?: string;
  parent?: number;
  wants?: string;
  answered?: boolean;
  target?: BotScope;
}

export interface BotMessageRetry {
  agent: string;
  model: string;
  attempt: number;
  used?: boolean;
}

export interface BotMessageState {
  seq: number;
  card?: BotCard;
  context?: BotMessageContext;
}

export interface BotNote {
  id: string;
  kind: string;
  body: string;
  createdAt: number;
}

export interface BotPlan {
  topicId: string;
  revision: number;
  goal: string;
  steps: BotStep[];
  coordinator: BotProfile;
  scheduleRequested: boolean;
}

export interface BotPluginItem {
  id: string;
  title: string;
  status: string;
  owner: string;
  priority: string;
  iterationName: string;
}

export interface BotPluginResult {
  source: string;
  scope: string;
  partial: boolean;
  items: BotPluginItem[];
}

export interface BotPost {
  replyTo?: number;
  scope: BotScope;
  profileId: string;
  topicId: string;
  body: string;
  requestId: string;
  mentions?: BotMention[];
  sessions?: BotSessionExcerpt[];
}

export interface BotPreferences {
  needsReset?: boolean;
  revision: number;
  reviewPlans: boolean;
  rules: string;
  openIn: string;
  proactive: boolean;
  brief: boolean;
  briefTime: string;
  weekdays: boolean;
  stallMinutes: number;
  stallMode: string;
  resumeSince?: number;
  quiet: boolean;
  quietStart: string;
  quietEnd: string;
  ai: boolean;
  backgroundProfile: string;
  dailyLimit: number;
  guidance: string;
  autoExpand: boolean;
}

export interface BotProfile {
  limitCalls?: boolean;
  delegates?: string[];
  id: string;
  name: string;
  avatar: string;
  role: string;
  agent: string;
  model: string;
  effort: string;
  disabled: boolean;
  revision: number;
}

export interface BotQuote {
  author?: string;
  seq: number;
  body: string;
  createdAt: number;
  mentions?: BotMention[];
}

export interface BotReplyActivity {
  quoteSeq: number;
  steps: string[];
  total: number;
  commands: number;
  searches: number;
  elapsedMs: number;
}

export interface BotRunSource {
  originSeq?: number;
  members?: string[];
  followId?: string;
  onceAt?: number;
  targets?: BotScope[];
  topicId: string;
  scope: BotScope;
  revision: number;
  scheduled: boolean;
  web: boolean[];
}

export interface BotSchedule {
  previewId?: string;
  name?: string;
  updatedAt?: number;
  topicId: string;
  id: string;
  revision: number;
  rule: string;
  timezone: string;
  nextRunAt: number;
  enabled: boolean;
}

export interface BotScope {
  projectPath: string;
  workspacePath: string;
  branch: string;
  identity: string;
}

export interface BotSessionExcerpt {
  projectPath: string;
  id: string;
  agent: string;
  title: string;
  messages: SessionMessagePreview[];
}

export interface BotStep {
  target?: BotScope;
  profileId: string;
  prompt: string;
  dependsOn: number[];
  permission: string;
  profile: BotProfile;
  web: boolean;
}

export interface BotSubmission {
  topicId: string;
  runId: string;
  problem?: string;
}

export interface BotTaskBinding {
  verification?: import("../src/sdk").VerificationRecord;
  profileId: string;
  originSeq?: number;
  requiresWeb?: boolean;
  target?: BotScope;
  saving?: boolean;
  ref: BotTaskRef;
  createdAt: number;
  completedAt: number;
  topicId: string;
  goal: string;
  scope: BotScope;
  scheduled: boolean;
  owner: boolean;
  unclaimed: boolean;
  ready: boolean;
  held: boolean;
  pauseable: boolean;
  status: string;
  index: number;
  total: number;
  name: string;
  agent: string;
  model: string;
  prompt: string;
  dependsOn: number[];
  permission: string;
  error: string;
  revision: number;
}

export interface BotTaskContent {
  files: BotFile[];
  note: string;
  toolsTruncated: boolean;
  ref: BotTaskRef;
  text: string;
  tools: BotTool[];
  history: string[];
  exchanges: WorkerExchange[];
  instructions: string[];
  error: string;
  warning: string;
  truncated: boolean;
}

export interface BotTaskFeed {
  cursor: number;
  rows: BotTaskContent[];
}

export interface BotTaskPage {
  tasks: BotTaskBinding[];
  more: boolean;
}

export interface BotTaskRef {
  runId: string;
  taskId: string;
  dispatchId: string;
}

export interface BotTodoRow {
  title: string;
  due: number;
  unknown: boolean;
}

export interface BotTodoView {
  checkedAt: number;
  partial: boolean;
  items: BotTodoRow[];
}

export interface BotTool {
  id: string;
  label: string;
  state: string;
  detail: string;
  path: string;
  added: number;
  removed: number;
  at: number;
  web: boolean;
}

export interface BotTopic {
  scheduleDismissed?: boolean;
  followUps?: BotFollowUp[];
  conversation: BotConversation;
  messages: BotMessage[];
  plan?: BotPlan;
  tasks: BotTaskBinding[];
  moreTasks?: boolean;
  schedule?: BotSchedule;
  replying?: BotReplyActivity;
  more: boolean;
}

export interface SessionMessagePreview {
  role: string;
  text: string;
}

export interface WorkerExchange {
  executionQuestion?: BotCardSpec;
  id: string;
  kind: string;
  question: string;
  answer: string;
  decision: string;
  by: string;
  createdAt: number;
  answeredAt: number;
}

export interface SessionRecord {
  id: string;
  agent: string;
  title: string;
  firstPrompt: string;
  preview: string;
  previewRole: string;
  messages: SessionMessagePreview[];
  messageCount: number;
  model: string;
  effort?: string;
  projectPath: string;
  projectName: string;
  filePath: string;
  createdAt: number;
  updatedAt: number;
}

export interface MessageDelivery {
  delivery: {
    files: {
      path: string;
      added: number;
      removed: number;
      binary: boolean;
      existing: boolean;
    }[];
    patch: string;
    truncated: boolean;
  };
  record: {
    warning: string;
    attempts: {
      revision: number;
      startedAt: number;
      commands: string[];
      status: string;
      reason: string;
    }[];
  };
}
