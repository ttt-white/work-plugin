// Work testing/1 uses the Test HTTP wire types. No native bindings or credentials in the panel.
export interface APIAssertion {
  kind: string
  path: string
  value: string
  disabled?: boolean
}

export interface APICatalog {
  name: string
  projectID: string
  routes: APIRoute[]
}

export interface APICheck {
  text: string
  passed: boolean
  error: string
}

export interface APIDebugInput {
  dataRow?: number
  flow?: APIFlowLink
  id: string
  case: TestCase
  environmentID: string
  previewKey: string
}

export interface APIDocument {
  title: string
  version: string
  baseURL: string
  operations: APIOperation[]
}

export interface APIExtraction {
  name: string
  path: string
}

export interface APIFlow {
  suggestions?: FlowSuggestion[]
  ref: APIFlowRef
  version: string
  steps: APIFlowStep[]
}

export interface APIFlowCapture {
  unavailable?: boolean
  version: string
  count: number
  truncated: boolean
  calls?: ObservedCall[]
}

export interface APIFlowLink {
  sourceStatus?: string
  ref: APIFlowRef
  position: number
}

export interface APIFlowRef {
  caseID: string
  rowID: string
  runID: string
}

export interface APIFlowSites {
  caseID: string
  projectID: string
  origin: string
  sites: string[]
}

export interface APIFlowSource {
  browser?: string
  environmentID?: string
  resultID?: string
  unavailable?: boolean
  ref: APIFlowRef
  name: string
  origin: string
  started: number
  environment: string
  status: string
  count: number
  truncated: boolean
  changed: boolean
}

export interface APIFlowStep {
  action?: string
  call: ObservedCall
  request: APIRequest
  disabled: boolean
}

export interface APIFormField {
  name: string
  value: string
  required?: boolean
  disabled?: boolean
  file?: boolean
  upload?: APIUpload
}

export interface APIImport {
  catalog?: APICatalog
  updateContracts?: boolean
  projectID: string
  baseURL: string
  operations: APIOperation[]
}

export interface APIImportResult {
  updated?: number
  added: number
  skipped: number
  pending: number
  firstID: string
}

export interface APIOperation {
  contractIssue?: string
  name: string
  tag: string
  path: string
  baseURL?: string
  request: APIRequest
  issue?: string
  pending?: string
}

export interface APIParam {
  in: string
  name: string
  value: string
  required?: boolean
  disabled?: boolean
}

export interface APIRequest {
  bodyKind?: string
  form?: APIFormField[]
  contract?: string
  checkContract?: boolean
  document?: string
  dataDriven?: boolean
  extracts?: APIExtraction[]
  method: string
  params: APIParam[]
  body: string
  bodyRequired?: boolean
  requiredFields?: string[]
  auth: string
  authHeader: string
  timeoutMs: number
  assertions: APIAssertion[]
}

export interface APIResponse {
  stats: APIStats
  checks: APICheck[]
  headers: string
  body: string
  error: string
  failureKind: string
}

export interface APIRoute {
  method: string
  url: string
}

export interface APISecretRef {
  projectID: string
  origin: string
  auth: string
  authHeader: string
}

export interface APIStats {
  method: string
  url: string
  status: number
  elapsed: number
  bytes: number
}

export interface APITarget {
  url: string
  method: string
  write: boolean
  previewKey: string
}

export interface APIUpload {
  id: string
  name: string
  bytes: number
}

export interface CaseRevision {
  at: number
  version: string
  case: TestCase
}

export interface CoverageItem {
  method: string
  url: string
  document?: string
  projectID?: string
  observed: boolean
  cases: number
  business: boolean
  contract: boolean
  last: string
  runID?: string
  caseID?: string
}

export interface Dataset {
  id: string
  name: string
  data: string
}

export interface FlowSuggestion {
  index: number
  previous: number
  request: APIRequest
  disabled: boolean
}

export interface LaunchRequest {
  flows?: APIFlowRef[]
  suiteID?: string
  caseIDs?: string[]
  browser?: string
  workers?: number
  /** Empty uses the suite default. "original" explicitly opts out of mapping. */
  environmentID?: string
  keepOrigins?: string[]
  retryID?: string
  previewKey?: string
}

export interface ObservedCall {
  origin?: string
  method: string
  path: string
  query: string[]
  body: boolean
  at: number
  step: number
  status: number
  elapsed: number
  failed: boolean
}

export interface PreviewCase {
  uploads?: string[]
  profile?: RunProfile
  flow?: APIFlowLink
  unknownOrigin?: boolean
  method?: string
  write?: boolean
  baseID?: string
  id: string
  name: string
  mode: string
  url: string
  source: string
  version: string
  login: boolean
  usesAI: boolean
  changed: boolean
  issue?: string
}

export interface Project {
  id: string
  name: string
  parentID: string
}

export interface RunPreview {
  replanningLimit?: number
  budgetUnavailable?: boolean
  mockCount?: number
  visual?: boolean
  modelIssue?: string
  modelKey?: string
  modelChanged?: boolean
  cases: PreviewCase[]
  unmapped: string[]
  suite: string
  environment: string
  browser: string
  workers: number
  model: string
  previousModel: string
  previewKey: string
}

export interface RunProfile {
  engine: string
  width: number
  height: number
  color: string
}

export interface SharedStep {
  id: string
  name: string
  kind: string
  body: string
}

export interface SiteEnvironment {
  id: string
  name: string
  mappings: SiteMapping[]
}

export interface SiteMapping {
  from: string
  to: string
}

export interface Suite {
  profiles?: RunProfile[]
  flow?: boolean
  id: string
  name: string
  caseIDs: string[]
  browser: string
  workers: number
  environmentID: string
}

export interface TestCase {
  datasetID?: string
  tags?: string
  owner?: string
  priority?: string
  api?: APIRequest
  data?: string
  id: string
  name: string
  url: string
  steps: string
  expected: string
  mode: string
  script: string
  egoScript: string
  yaml: string
  hasLogin?: boolean
  projectID?: string
}

export type Library = {
  catalogs?: APICatalog[]
  revision: string
  projects: Project[]
  cases: TestCase[]
  datasets: Dataset[]
  environments: SiteEnvironment[]
  suites: Suite[]
  sharedSteps: SharedStep[]
  flowSites: APIFlowSites[]
  selected?: string
  providers?: { id: string; name: string; models: { id: string }[] }[]
  limit: number
}
export type RequestCase = TestCase & { mode: 'api'; api: APIRequest }
export type RunSummary = {
  runId: string
  status: string
  name: string
  browser: string
  started: number
  duration: number
  total: number
  counts: Record<string, number>
  parentId?: string
  environmentID?: string
  environmentName?: string
}
export type Reports = { items: RunSummary[]; total: number; used: number; limit: number }
export type RunRow = {
  rowId: string
  index: number
  name: string
  baseId: string
  mode: string
  status: string
  started: number
  duration: number
  category: string
  flow?: APIFlowLink
}
export type Run = RunSummary & { rows: RunRow[]; firstFailed: number; error?: string }
export type Event = {
  seq: number
  source: string
  status: string
  title: string
  detail?: string
  duration?: number
  at?: number
  image?: boolean
}
export type Replay = { items: Event[]; total: number; api?: APIStats; error?: string; failedStep?: number; screenshot?: boolean }
export type Preview = { previewId: string; plan: RunPreview; total: number; writes: number; script: boolean; video: string }
export type RuntimeInfo = {
  tools: boolean
  browsers?: Record<string, boolean>
  node: number
  playwright: string
  midscene: string
}
export type RuntimeInstall = { id: string; status: string; message?: string; error?: string; stage?: string; progress?: number }
export type Page = { cursor?: number; size?: number }
export type Write = { revision: string }
export type TestingOperations = {
  'assets.list': [undefined, Library]
  'assets.versions': [{ id: string }, CaseRevision[]]
  'assets.group': [Write & { project: Project }, Project]
  'assets.save': [Write & { case: TestCase }, TestCase]
  'assets.environment': [Write & { environment: SiteEnvironment }, SiteEnvironment]
  'assets.dataset': [Write & { dataset: Dataset }, Dataset]
  'assets.suite': [Write & { suite: Suite }, Suite]
  'assets.shared': [Write & { shared: SharedStep }, SharedStep]
  'assets.delete': [Write & { id: string; kind: 'case' | 'group' | 'dataset' | 'environment' | 'suite' | 'shared' }, boolean]
  'assets.import': [Write & { text: string; ids?: string[]; action?: string }, unknown]
  'assets.login': [Write & { id: string; action: 'save' | 'delete' }, TestCase]
  'api.document': [{ source?: string; text?: string }, APIDocument]
  'api.import': [Write & { apiImport: APIImport }, APIImportResult]
  'api.secret': [{ action: 'status' | 'delete' | 'save'; secret: APISecretRef }, boolean]
  'api.export': [{ kind: 'assets' | 'request' | 'report'; text: string }, { saved: boolean }]
  'api.file': [{ origin: string }, APIUpload]
  'api.debug': [{ debug: APIDebugInput }, { jobId: string }]
  'api.coverage': [{ id: string }, CoverageItem[]]
  'api.sources': [undefined, APIFlowSource[]]
  'api.flow': [{ flow: { ref: APIFlowRef } }, APIFlow]
  'api.saveFlow': [Write & { flow: APIFlow }, APIFlow]
  'api.sites': [Write & { sites: APIFlowSites }, boolean]
  'runs.preview': [{ request: LaunchRequest }, Preview]
  'runs.start': [{ previewId: string; requestId: string }, { runId: string }]
  'runs.get': [Page & ({ runId: string } | { requestId: string }), Run]
  'runs.stop': [{ runId: string }, boolean]
  'reports.list': [Page, Reports]
  'reports.diagnose': [
    { runId: string },
    {
      caseId: string
      lastPassedId: string
      lastPassedAt: number
      failure: string
      advice: string
      changed: boolean
      change: string
    }[],
  ]
  'reports.recordings': [
    { action: 'preview' | 'remove'; key?: string; id?: string },
    { before: string; usage: { files: number; eligible: number; reclaimable: number; previewKey: string } },
  ]
  'replay.list': [Page & { runId: string; rowId: string }, Replay]
  'replay.image': [{ runId: string; rowId: string; seq: number }, string]
  'jobs.get': [{ jobId: string }, { status: 'running' | 'cancelled' | 'done'; result?: APIResponse }]
  'jobs.cancel': [{ jobId: string }, { status: string }]
  'runtime.status': [undefined, RuntimeInfo]
  'runtime.ensure': [{ component: string }, RuntimeInfo | RuntimeInstall]
  'runtime.progress': [{ id: string }, RuntimeInstall]
  'runtime.cancel': [{ id: string }, boolean]
  'models.select': [Write & { id: string }, boolean]
}
