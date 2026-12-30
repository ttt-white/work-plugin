package messages

import (
	"context"
	"errors"
)

type BotTaskRef struct {
	RunID      string `json:"runId"`
	TaskID     string `json:"taskId"`
	DispatchID string `json:"dispatchId"`
}

type BotTaskBinding struct {
	Verification *VerificationRecord `json:"verification,omitempty"`
	ProfileID    string              `json:"profileId"`
	OriginSeq    int64               `json:"originSeq,omitempty"`
	RequiresWeb  bool                `json:"requiresWeb,omitempty"`
	Target       *BotScope           `json:"target,omitempty"`
	Saving       bool                `json:"saving,omitempty"`
	Ref          BotTaskRef          `json:"ref"`
	CreatedAt    int64               `json:"createdAt"`
	CompletedAt  int64               `json:"completedAt"`
	TopicID      string              `json:"topicId"`
	Goal         string              `json:"goal"`
	Scope        BotScope            `json:"scope"`
	Scheduled    bool                `json:"scheduled"`
	Owner        bool                `json:"owner"`
	Unclaimed    bool                `json:"unclaimed"`
	Ready        bool                `json:"ready"`
	Held         bool                `json:"held"`
	Pauseable    bool                `json:"pauseable"`
	Status       string              `json:"status"`
	Index        int                 `json:"index"`
	Total        int                 `json:"total"`
	Name         string              `json:"name"`
	Agent        string              `json:"agent"`
	Model        string              `json:"model"`
	Prompt       string              `json:"prompt"`
	DependsOn    []int               `json:"dependsOn"`
	Permission   string              `json:"permission"`
	Error        string              `json:"error"`
	Revision     int                 `json:"revision"`
}

type BotTool struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	State   string `json:"state"`
	Detail  string `json:"detail"`
	Path    string `json:"path"`
	Added   int    `json:"added"`
	Removed int    `json:"removed"`
	At      int64  `json:"at"`
	Web     bool   `json:"web"`
}

type BotFile struct {
	ID      string `json:"id"`
	Path    string `json:"path"`
	Kind    string `json:"kind"`
	Added   int    `json:"added"`
	Removed int    `json:"removed"`
}

// Keep only paths and activity totals. The authoritative patch comes from
// the existing before/after Git acceptance snapshot, never from the model.

type BotTaskContent struct {
	Files          []BotFile        `json:"files"`
	Note           string           `json:"note"`
	ToolsTruncated bool             `json:"toolsTruncated"`
	Ref            BotTaskRef       `json:"ref"`
	Text           string           `json:"text"`
	Tools          []BotTool        `json:"tools"`
	History        []string         `json:"history"`
	Exchanges      []WorkerExchange `json:"exchanges"`
	Instructions   []string         `json:"instructions"`
	Error          string           `json:"error"`
	Warning        string           `json:"warning"`
	Truncated      bool             `json:"truncated"`
}

type BotTaskFeed struct {
	Cursor int64            `json:"cursor"`
	Rows   []BotTaskContent `json:"rows"`
}

type BotTaskPage struct {
	Tasks []BotTaskBinding `json:"tasks"`
	More  bool             `json:"more"`
}

const botHistoryPageSize = 8

// The cursor is the last complete run on a page. A new scheduled occurrence
// cannot shift the boundary or split a dependency graph across two pages.

type BotControl struct {
	Model      string     `json:"model,omitempty"`
	Answer     *BotAnswer `json:"answer,omitempty"`
	Skip       bool       `json:"skip,omitempty"`
	Verified   bool       `json:"verified,omitempty"`
	Ref        BotTaskRef `json:"ref"`
	Action     string     `json:"action"`
	Body       string     `json:"body"`
	ExchangeID string     `json:"exchangeId"`
	Interrupt  bool       `json:"interrupt"`
}

func (b *BotService) ListReadyTasks(ctx context.Context, tracked []string) ([]BotTaskBinding, error) {
	var out []BotTaskBinding
	e := b.app.host.Call(ctx, "execution.tasks", map[string]any{"tracked": tracked}, &out)
	return out, e
}

func (b *BotService) ReadTaskHistory(ctx context.Context, topic, beforeRun string) (BotTaskPage, error) {
	var out BotTaskPage
	e := b.app.host.Call(ctx, "execution.history", map[string]any{"topic": topic, "beforeRun": beforeRun}, &out)
	return out, e
}

func (b *BotService) ConfirmPaneReady(ctx context.Context, ref BotTaskRef) (bool, error) {
	var out bool
	e := b.app.host.Call(ctx, "execution.ready", ref, &out)
	return out, e
}

func (b *BotService) ReadTaskFeed(ctx context.Context, refs []BotTaskRef, after int64) (BotTaskFeed, error) {
	var out BotTaskFeed
	e := b.app.host.Call(ctx, "execution.feed", map[string]any{"refs": refs, "after": after}, &out)
	return out, e
}

func (b *BotService) ControlTask(ctx context.Context, c BotControl) error {
	if c.Action == "retry" {
		return errors.New("重新执行需要重新生成 MD 计划预览；自动重试只能使用已确认的有界展开图")
	}
	if c.Model != "" {
		return errors.New("更换模型需要重新生成 MD 计划预览")
	}
	return b.app.host.Call(ctx, "execution.control", c, nil)
}
