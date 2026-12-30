package messages

import (
	"sync"
)

type OrchestrationTask struct {
	ID             string `json:"id"`
	Status         string `json:"status"`
	DispatchID     string `json:"dispatchId"`
	Result         string `json:"result"`
	TargetIdentity string `json:"targetIdentity"`
	Branch         string `json:"branch"`
	Manual         bool   `json:"manual"`
	Held           bool   `json:"held,omitempty"`
}

type WorkerDispatch struct {
	BotFiles          []BotFile `json:"executionFiles,omitempty"`
	BotWebSuccess     bool      `json:"executionWebSuccess,omitempty"`
	BotToolsTruncated bool      `json:"executionToolsTruncated,omitempty"`
	BotTools          []BotTool `json:"executionTools,omitempty"`
	BotTranscript     []string  `json:"executionTranscript,omitempty"`
	ForQuestion       string    `json:"forQuestion,omitempty"`
	TerminalOutput    string    `json:"terminalOutput,omitempty"`
	ID                string    `json:"id"`
	TaskID            string    `json:"taskId"`
	WorkerID          string    `json:"workerId"`
	Agent             string    `json:"agent"`
	Surface           string    `json:"surface"`
	Status            string    `json:"status"`
	Attempt           int       `json:"attempt"`
	StartedAt         int64     `json:"startedAt"`
	CompletedAt       int64     `json:"completedAt"`
	Result            string    `json:"result"`
	Error             string    `json:"error"`
	StopReason        string    `json:"stopReason"`
	TerminalID        string    `json:"terminalId"`
	SessionID         string    `json:"sessionId"`
}

type WorkerMessage struct {
	BotWants      string `json:"executionWants,omitempty"`
	CreatedMicros int64  `json:"createdMicros,omitempty"`
	ID            string `json:"id"`
	From          string `json:"from"`
	To            string `json:"to"`
	Type          string `json:"type"`
	Subject       string `json:"subject"`
	Body          string `json:"body"`
	ReplyTo       string `json:"replyTo"`
	ThreadID      string `json:"threadId"`
	Priority      string `json:"priority"`
	Payload       string `json:"payload"`
	Outcome       string `json:"outcome"`
	CreatedAt     int64  `json:"createdAt"`
	ReadAt        int64  `json:"readAt"`
	DeliveryID    string `json:"deliveryId"`
}

// A grant is bound to the confirmed checkout, independently of task order.

type WorkerGrant struct {
	Spec           WorkerTask `json:"spec"`
	TargetIdentity string     `json:"targetIdentity"`
	Branch         string     `json:"branch"`
}

type WorkerGate struct {
	SetupCommand string             `json:"setupCommand,omitempty"`
	Previous     *WorkerTask        `json:"previous,omitempty"`
	PreviousTask *OrchestrationTask `json:"previousTask,omitempty"`
	ID           string             `json:"id"`
	TaskID       string             `json:"taskId"`
	Question     string             `json:"question"`
	Options      []string           `json:"options"`
	Kind         string             `json:"kind"`
	Proposal     *WorkerTask        `json:"proposal"`
	Resolution   string             `json:"resolution"`
	CreatedAt    int64              `json:"createdAt"`
	ResolvedAt   int64              `json:"resolvedAt"`
}

type WorkerTask struct {
	RecoveryOf     []int             `json:"recoveryOf,omitempty"`
	Verification   *TaskVerification `json:"verification,omitempty"`
	When           string            `json:"when,omitempty"`
	NativeApproval bool              `json:"nativeApproval,omitempty"`
	Comment        string            `json:"comment,omitempty"`
	Title          string            `json:"title,omitempty"`
	Surface        string            `json:"surface,omitempty"`
	ProjectPath    string            `json:"projectPath,omitempty"`
	WorkspacePath  string            `json:"workspacePath,omitempty"`
	NewWorktree    bool              `json:"newWorktree,omitempty"`
	ChildWorktree  bool              `json:"childWorktree,omitempty"`
	BaseBranch     string            `json:"baseBranch,omitempty"`
	SetupHash      string            `json:"setupHash,omitempty"`
	WorktreeName   string            `json:"worktreeName,omitempty"`
	ParentID       string            `json:"parentId,omitempty"`
	Prompt         string            `json:"prompt"`
	Agent          string            `json:"agent"`
	Model          string            `json:"model"`
	Effort         string            `json:"effort"`
	Fast           bool              `json:"fast"`
	AllowEdits     bool              `json:"allowEdits"`
	ReviewEdits    bool              `json:"reviewEdits"`
	DependsOn      []int             `json:"dependsOn"`
}

type OrchestrationRequest struct {
	PreviewID      string       `json:"previewId,omitempty"`
	SourceMessage  string       `json:"sourceMessage,omitempty"`
	SourceThread   *CodexResume `json:"sourceThread,omitempty"`
	SourceTab      string       `json:"sourceTab,omitempty"`
	Autonomous     bool         `json:"autonomous,omitempty"`
	Concurrency    int          `json:"concurrency,omitempty"`
	SetupHash      string       `json:"setupHash,omitempty"`
	RequestID      string       `json:"requestId"`
	Goal           string       `json:"goal"`
	Context        string       `json:"context"`
	Mode           string       `json:"mode"`
	ProjectPath    string       `json:"projectPath"`
	WorkspacePath  string       `json:"workspacePath"`
	BaseBranch     string       `json:"baseBranch"`
	Coordinator    WorkerTask   `json:"coordinator"`
	Tasks          []WorkerTask `json:"tasks"`
	ParentRunID    string       `json:"parentRunId"`
	ParentWorkerID string       `json:"parentWorkerId"`
	FollowUp       bool         `json:"followUp"`
	Summarize      bool         `json:"summarize"`
}

// Planning suggestions are intentionally narrower than WorkerTask. A preview
// can select a provider and model but cannot grant access or pick a checkout.

type OrchestrationAssignment struct {
	Agent  string `json:"agent,omitempty"`
	Model  string `json:"model,omitempty"`
	Effort string `json:"effort,omitempty"`
}

type OrchestrationPlan struct {
	Assignments  []OrchestrationAssignment `json:"assignments,omitempty"`
	Dependencies [][]int                   `json:"dependencies,omitempty"`
	Mode         string                    `json:"mode"`
	Prompts      []string                  `json:"prompts"`
}

type WorkerExchange struct {
	BotQuestion *BotCardSpec `json:"executionQuestion,omitempty"`
	ID          string       `json:"id"`
	Kind        string       `json:"kind"`
	Question    string       `json:"question"`
	Answer      string       `json:"answer"`
	Decision    string       `json:"decision"`
	By          string       `json:"by"`
	CreatedAt   int64        `json:"createdAt"`
	AnsweredAt  int64        `json:"answeredAt"`
}

type OrchestrationWorker struct {
	BotWants       string           `json:"executionWants,omitempty"`
	EditGranted    bool             `json:"editGranted,omitempty"`
	Attached       bool             `json:"attached,omitempty"`
	Inject         bool             `json:"inject,omitempty"`
	TaskID         string           `json:"taskId,omitempty"`
	DispatchID     string           `json:"dispatchId,omitempty"`
	Attempt        int              `json:"attempt,omitempty"`
	Failures       int              `json:"failures,omitempty"`
	Outcome        string           `json:"outcome,omitempty"`
	StopReason     string           `json:"stopReason,omitempty"`
	Note           string           `json:"note,omitempty"`
	SessionID      string           `json:"sessionId,omitempty"`
	Thread         *CodexResume     `json:"thread,omitempty"`
	SessionMode    string           `json:"sessionMode,omitempty"`
	TerminalID     string           `json:"terminalId,omitempty"`
	Owned          bool             `json:"owned,omitempty"`
	TakenOver      bool             `json:"takenOver,omitempty"`
	ResourceState  string           `json:"resourceState,omitempty"`
	Setup          *AutomationCheck `json:"setup,omitempty"`
	ID             string           `json:"id"`
	Status         string           `json:"status"`
	WorkspacePath  string           `json:"workspacePath"`
	WorktreeID     string           `json:"worktreeId"`
	WorktreeParent string           `json:"worktreeParent,omitempty"`
	Branch         string           `json:"branch"`
	Identity       string           `json:"identity"`
	StartedAt      int64            `json:"startedAt"`
	CompletedAt    int64            `json:"completedAt"`
	ReleaseAt      int64            `json:"releaseAt"`
	ClosedAt       int64            `json:"closedAt"`
	KeepOpen       bool             `json:"keepOpen"`
	Output         string           `json:"output"`
	Error          string           `json:"error"`
	Warning        string           `json:"warning"`
	Tokens         int              `json:"tokens"`
	Truncated      bool             `json:"truncated"`
	Exchanges      []WorkerExchange `json:"exchanges"`
}

// Resetting tasks preserves compact provenance but no prompts or transcripts.

type RemovedWorkerRecord struct {
	Sequence  int    `json:"seq"`
	Kind      string `json:"kind"`
	ID        string `json:"id"`
	TaskID    string `json:"taskId,omitempty"`
	Status    string `json:"status"`
	RemovedAt string `json:"removedAt"`
}

// OrchestrationCommand records a committed CLI action, without arguments,
// provider credentials, message content or raw terminal identifiers.

type OrchestrationCommand struct {
	At         int64  `json:"at"`
	Role       string `json:"role"`
	Name       string `json:"name"`
	TaskID     string `json:"taskId,omitempty"`
	DispatchID string `json:"dispatchId,omitempty"`
	Blocked    bool   `json:"blocked,omitempty"`
}

type OrchestrationRun struct {
	// Set only by the desktop Bot service or its confirmed workflow.
	Bot *BotRunSource `json:"execution,omitempty"`
	// The coordinator's display stream can contain progress messages. Only
	// this separately captured final answer may be copied to the journal.
	journalSummary     string
	CommandLog         []OrchestrationCommand `json:"commandLog,omitempty"`
	CoordinatorSession string                 `json:"coordinatorSession,omitempty"`
	CoordinatorThread  *CodexResume           `json:"coordinatorThread,omitempty"`
	Removed            []RemovedWorkerRecord  `json:"removed,omitempty"`
	Tasks              []OrchestrationTask    `json:"tasks,omitempty"`
	Dispatches         []WorkerDispatch       `json:"dispatches,omitempty"`
	Messages           []WorkerMessage        `json:"messages,omitempty"`
	Gates              []WorkerGate           `json:"gates,omitempty"`
	Grants             []WorkerGrant          `json:"grants,omitempty"`
	Revision           int                    `json:"revision,omitempty"`
	OriginalRequest    string                 `json:"originalRequest,omitempty"`
	CoordinatorRounds  int                    `json:"coordinatorRounds,omitempty"`
	Manual             bool                   `json:"manual,omitempty"`
	Legacy             bool                   `json:"legacy,omitempty"`
	TargetIdentity     string                 `json:"targetIdentity,omitempty"`
	Branch             string                 `json:"branch,omitempty"`
	ID                 string                 `json:"id"`
	Status             string                 `json:"status"`
	CreatedAt          int64                  `json:"createdAt"`
	CompletedAt        int64                  `json:"completedAt"`
	Depth              int                    `json:"depth"`
	Config             OrchestrationRequest   `json:"config"`
	Workers            []OrchestrationWorker  `json:"workers"`
	Summary            string                 `json:"summary"`
	Error              string                 `json:"error"`
	Warning            string                 `json:"warning"`
}

type WorkerTree struct {
	Comment  string `json:"comment,omitempty"`
	ID       string `json:"id"`
	ParentID string `json:"parentId,omitempty"`
	BaseRef  string `json:"baseRef"`
}

type OrchestrationSummary struct {
	Coordinated    bool         `json:"coordinated,omitempty"`
	ParentWorkerID string       `json:"parentWorkerId,omitempty"`
	Trees          []WorkerTree `json:"trees,omitempty"`
	Active         int          `json:"active"`
	SourceTab      string       `json:"sourceTab,omitempty"`
	Revision       int          `json:"revision,omitempty"`
	ParentRunID    string       `json:"parentRunId,omitempty"`
	ID             string       `json:"id"`
	Status         string       `json:"status"`
	Goal           string       `json:"goal"`
	Mode           string       `json:"mode"`
	ProjectPath    string       `json:"projectPath"`
	CreatedAt      int64        `json:"createdAt"`
	CompletedAt    int64        `json:"completedAt"`
	WorkerCount    int          `json:"workerCount"`
	Finished       int          `json:"finished"`
	Open           int          `json:"open"`
	Waiting        int          `json:"waiting"`
}

type WorkerActivity struct {
	DispatchID string `json:"dispatchId"`
	Label      string `json:"label"`
	Detail     string `json:"detail"`
	State      string `json:"state"`
	StartedAt  int64  `json:"startedAt"`
}

func (t WorkerTask) needsExclusiveAccess() bool {
	return t.AllowEdits || t.ReviewEdits || t.NativeApproval || t.Agent == "antigravity" && t.Surface == "terminal"
}

type CodexResume struct {
	ThreadID string `json:"threadId"`
	FilePath string `json:"filePath"`
}

// A Vault row is a hint. Match the selected log's own session header to the
// active directory before asking the CLI to open an existing writer.
type SessionMessagePreview struct {
	Role string `json:"role"`
	Text string `json:"text"`
}
type Model struct {
	Agent           string   `json:"agent"`
	Value           string   `json:"value"`
	Label           string   `json:"label"`
	Default         bool     `json:"default"`
	Efforts         []string `json:"efforts"`
	DefaultEffort   string   `json:"defaultEffort"`
	Fast            bool     `json:"fast"`
	FastTier        string   `json:"fastTier,omitempty"`
	DefaultFastMode bool     `json:"defaultFastMode,omitempty"`
	TextOnly        bool     `json:"textOnly,omitempty"`
	ContextWindow   int      `json:"contextWindow"`
}
type ModelCatalog struct {
	mu     sync.RWMutex
	Models []Model
}

// Finder launches do not normally inherit the interactive shell's PATH.
type AutomationConfig struct {
	PluginPlan             string `json:"pluginPlan,omitempty"`
	BuildPlan              string `json:"buildPlan,omitempty"`
	Workflow               string `json:"workflow,omitempty"`
	Retries                int    `json:"retries,omitempty"`
	PluginAction           string `json:"pluginAction,omitempty"`
	PluginHash             string `json:"pluginHash,omitempty"`
	Name                   string `json:"name"`
	Prompt                 string `json:"prompt"`
	Enabled                bool   `json:"enabled"`
	ProjectPath            string `json:"projectPath"`
	WorkspaceMode          string `json:"workspaceMode"`
	WorkspacePath          string `json:"workspacePath"`
	BaseBranch             string `json:"baseBranch"`
	SetupHash              string `json:"setupHash"`
	Agent                  string `json:"agent"`
	Surface                string `json:"surface"`
	Model                  string `json:"model"`
	Effort                 string `json:"effort"`
	Fast                   bool   `json:"fast"`
	AllowEdits             bool   `json:"allowEdits"`
	ExtraAgentArgs         string `json:"extraAgentArgs"`
	ReuseSession           bool   `json:"reuseSession"`
	Rule                   string `json:"rule"`
	Timezone               string `json:"timezone"`
	MissedRunGraceMinutes  int    `json:"missedRunGraceMinutes"`
	Precheck               string `json:"precheck"`
	PrecheckTimeoutSeconds int    `json:"precheckTimeoutSeconds"`
}

type Automation struct {
	Bot            *BotRunSource    `json:"botSource,omitempty"`
	ID             string           `json:"id"`
	Revision       int              `json:"revision"`
	Config         AutomationConfig `json:"config"`
	TargetIdentity string           `json:"targetIdentity"`
	CreatedAt      int64            `json:"createdAt"`
	UpdatedAt      int64            `json:"updatedAt"`
	NextRunAt      int64            `json:"nextRunAt"`
	LastRunAt      int64            `json:"lastRunAt"`
	RunCount       int              `json:"runCount"`
}

type AutomationRun struct {
	BotTopic      string `json:"botTopic,omitempty"`
	Retry         int    `json:"retry,omitempty"`
	PluginResult  string `json:"pluginResult,omitempty"`
	ID            string `json:"id"`
	AutomationID  string `json:"automationId"`
	Number        int    `json:"number"`
	Name          string `json:"name"`
	Agent         string `json:"agent"`
	Model         string `json:"model"`
	Surface       string `json:"surface"`
	ProjectPath   string `json:"projectPath"`
	WorkspacePath string `json:"workspacePath"`
	WorktreeID    string `json:"worktreeId"`
	Branch        string `json:"branch"`
	Trigger       string `json:"trigger"`
	Status        string `json:"status"`
	RerunOf       string `json:"rerunOf"`
	ReusedFrom    string `json:"reusedFrom"`
	ScheduledFor  int64  `json:"scheduledFor"`
	CreatedAt     int64  `json:"createdAt"`
	StartedAt     int64  `json:"startedAt"`
	CompletedAt   int64  `json:"completedAt"`
	Error         string `json:"error"`
	Tokens        int    `json:"tokens"`
}

type AutomationCheck struct {
	Command    string `json:"command"`
	ExitCode   int    `json:"exitCode"`
	TimedOut   bool   `json:"timedOut"`
	DurationMs int64  `json:"durationMs"`
	Stdout     string `json:"stdout"`
	Stderr     string `json:"stderr"`
	Truncated  bool   `json:"truncated"`
	Error      string `json:"error"`
}

type AutomationRunDetail struct {
	Run        AutomationRun    `json:"run"`
	Config     AutomationConfig `json:"config"`
	Output     string           `json:"output"`
	Truncated  bool             `json:"truncated"`
	Precheck   *AutomationCheck `json:"precheck,omitempty"`
	Setup      *AutomationCheck `json:"setup,omitempty"`
	Warning    string           `json:"warning"`
	Thread     *CodexResume     `json:"thread,omitempty"`
	TerminalID string           `json:"terminalId,omitempty"`
}

type AutomationList struct {
	Automations []Automation    `json:"automations"`
	Runs        []AutomationRun `json:"runs"`
	Warning     string          `json:"warning"`
}

type AutomationSetup struct {
	Hash    string `json:"hash"`
	Command string `json:"command"`
}

// One scheduler owns the app profile, independent of the selected project and
// of how many windows or automation pages are mounted.
func (r AutomationRun) active() bool {
	return r.Status == "pending" || r.Status == "dispatching" || r.Status == "dispatched"
}

const workerLimit = 16
