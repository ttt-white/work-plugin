package messages

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf16"
	"work-messages/internal/sqlite"
)

// Independent thread follow-ups and a chat-confirmed repeat of the original
// graph can coexist. They share the local read-only scheduler and never leak
// into the public automation catalogue.
type BotFollowUp struct {
	Schedule        BotSchedule    `json:"schedule"`
	RequestID       string         `json:"requestId"`
	Prompt          string         `json:"prompt"`
	ProfileID       string         `json:"profileId"`
	ProfileRevision int            `json:"profileRevision"`
	Agent           string         `json:"agent"`
	Model           string         `json:"model"`
	OnceAt          int64          `json:"onceAt,omitempty"`
	Runs            []BotFollowRun `json:"runs,omitempty"`
}
type BotFollowRun struct {
	ID         string `json:"id"`
	RunID      string `json:"runId,omitempty"`
	CreatedAt  int64  `json:"createdAt"`
	Status     string `json:"status"`
	Error      string `json:"error,omitempty"`
	Posted     bool   `json:"posted,omitempty"`
	MessageSeq int64  `json:"messageSeq,omitempty"`
}

func botFollowTime(in BotFollowUp, now time.Time) (int64, error) {
	if in.OnceAt != 0 {
		if in.OnceAt <= now.UnixMilli() || in.OnceAt > now.AddDate(10, 0, 0).UnixMilli() {
			return 0, errors.New("请设置未来十年内的有效时间")
		}
		return in.OnceAt, nil
	}
	dates, e := AutomationOccurrences(in.Schedule.Rule, in.Schedule.Timezone, now, 8)
	if e != nil {
		return 0, e
	}
	for i := 1; i < len(dates); i++ {
		if dates[i]-dates[i-1] < 10*time.Minute.Milliseconds() {
			return 0, errors.New("两次定时跟进至少间隔 10 分钟")
		}
	}
	return dates[0], nil
}
func botFollowName(name, prompt string) string {
	name = strings.TrimSpace(name)
	if name != "" {
		return name
	}
	u := utf16.Encode([]rune(strings.Join(strings.Fields(prompt), " ")))
	return botTextPrefix(u, 24)
}
func (b *BotService) followConfig(ctx context.Context, in BotFollowUp) (AutomationConfig, *BotRunSource, error) {
	var config AutomationConfig
	db, e := b.database(ctx)
	if e != nil {
		return config, nil, e
	}
	if !validAutomationID(in.RequestID) || in.Schedule.ID != "" || in.Schedule.Revision != 0 {
		return config, nil, errAutomationChanged
	}
	t, e := botTopic(ctx, db, in.Schedule.TopicID)
	if e != nil {
		return config, nil, e
	}
	if t.Plan == nil || t.Conversation.Kind != "topic" || t.Conversation.Status == "declined" || t.Conversation.Status == "draft" || t.Conversation.Scope.Identity == "" {
		return config, nil, errors.New("请先提交有效的原话题任务")
	}
	scope, e := b.PlanWorkspace(ctx, t.Conversation.Scope)
	if e != nil {
		return config, nil, e
	}
	profiles, e := b.ListBots(ctx)
	if e != nil {
		return config, nil, e
	}
	p, e := findBot(profiles, t.Conversation.ProfileID)
	if e != nil || p.ID != in.ProfileID || p.Revision != in.ProfileRevision {
		return config, nil, errors.New("原话题的助手已更改，请重新打开定时跟进")
	}
	prompt := strings.TrimSpace(in.Prompt)
	if !validCardText(prompt, 8192) {
		return config, nil, errors.New("请填写 1 至 8192 字的跟进指令")
	}
	if in.Model == "" || in.Agent == "" || in.Agent == "antigravity" {
		return config, nil, errors.New("请选择可在后台执行的智能体和模型")
	}
	// The speaker is fixed to the topic. The user may select another engine
	// for the background turn without modifying the assistant's conversation.
	if p.Agent != in.Agent || p.Model != in.Model {
		p.Effort = ""
	}
	p.Agent, p.Model = in.Agent, in.Model
	plan := BotPlan{TopicID: t.Conversation.ID, Revision: t.Plan.Revision, Goal: prompt, Coordinator: p, Steps: []BotStep{{ProfileID: p.ID, Profile: p, Prompt: prompt, Permission: "read"}}}
	req, src := plan.request(scope, true)
	src.FollowID = in.RequestID
	src.OnceAt = in.OnceAt
	data, e := json.Marshal(struct {
		Version     int          `json:"version"`
		Tasks       []WorkerTask `json:"tasks"`
		Concurrency int          `json:"concurrency"`
	}{1, req.Tasks, 1})
	if e != nil {
		return config, nil, e
	}
	rule := in.Schedule.Rule
	if in.OnceAt > 0 {
		tz, err := time.LoadLocation(in.Schedule.Timezone)
		if err != nil {
			return config, nil, errors.New("时区无效")
		}
		at := time.UnixMilli(in.OnceAt).In(tz)
		rule = fmt.Sprintf("%d %d %d %d *", at.Minute(), at.Hour(), at.Day(), at.Month())
	}
	config = AutomationConfig{Name: botFollowName(in.Schedule.Name, prompt), Prompt: prompt, Enabled: true, ProjectPath: scope.ProjectPath, WorkspacePath: scope.WorkspacePath, WorkspaceMode: "existing", Surface: "chat", Agent: p.Agent, Model: p.Model, Effort: p.Effort, Workflow: string(data), Rule: rule, Timezone: in.Schedule.Timezone, MissedRunGraceMinutes: 180}
	identity, e := b.app.validateAutomation(ctx, &config)
	if e != nil {
		return config, nil, e
	}
	if identity != scope.Identity {
		return config, nil, errBotScope
	}
	return config, src, nil
}
func (b *BotService) PreviewFollowUp(ctx context.Context, in BotFollowUp) (BotFollowUp, error) {
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	config, source, err := b.followConfig(ctx, in)
	if err != nil {
		return in, err
	}
	in.Schedule.Name = config.Name
	in.Schedule.Rule = config.Rule
	in.Prompt = config.Prompt
	in.Runs = nil
	in.Schedule.Enabled = true
	in.Schedule.NextRunAt, err = botFollowTime(in, time.Now())
	if err == nil {
		b.rememberTimePreview(ctx, &in.Schedule, config, source)
	}
	return in, err
}
func (b *BotService) ConfirmFollowUp(ctx context.Context, in BotFollowUp) (BotSchedule, error) {
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	config, src, err := b.followConfig(ctx, in)
	if err != nil {
		return BotSchedule{}, err
	}
	next, err := botFollowTime(in, time.Now())
	if err != nil {
		return BotSchedule{}, err
	}
	if in.Schedule.NextRunAt != next || !b.matchesTimePreview(ctx, in.Schedule, config, src) {
		return BotSchedule{}, errors.New("跟进设置已更改或预览已过期，请重新预览")
	}
	a, e := b.app.saveAutomationSource(ctx, "", 0, config, src.Scope.Identity, src)
	if e != nil {
		return BotSchedule{}, e
	}
	b.app.bots.signal()
	return botScheduleOf(a), nil
}
func (b *BotService) followUpSnapshot(c BotConversation) ([]BotFollowUp, error) {
	m := &b.app.automations
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.open(b.app.Projects.File); err != nil {
		return nil, err
	}
	var out []BotFollowUp
	indices := map[string]int{}
	for _, a := range m.state.Automations {
		if a.Bot == nil || a.Bot.FollowID == "" || a.Bot.TopicID != c.ID || a.Bot.Scope != c.Scope {
			continue
		}
		indices[a.ID] = len(out)
		out = append(out, BotFollowUp{Schedule: botScheduleOf(a), ProfileID: c.ProfileID, Prompt: a.Config.Prompt, Agent: a.Config.Agent, Model: a.Config.Model, OnceAt: a.Bot.OnceAt, RequestID: a.Bot.FollowID})
	}
	if len(out) == 0 {
		return nil, nil
	}
	// The latest 30 occurrences are selected before suppressing results that
	// already have a message. A failure stays actionable even after posting.
	for _, r := range m.state.Runs {
		i, ok := indices[r.AutomationID]
		if !ok || r.BotTopic != c.ID || len(out[i].Runs) >= 30 {
			continue
		}
		status := r.Status
		if r.active() {
			status = "running"
		} else if r.Status == "dispatch_failed" || r.Status == "skipped_unavailable" || r.Status == "skipped_needs_interactive_auth" {
			status = "failed"
		}
		out[i].Runs = append(out[i].Runs, BotFollowRun{ID: r.ID, CreatedAt: r.CreatedAt, Status: status, Error: workerText(r.Error, 480)})
	}
	return out, nil
}
func (b *BotService) readFollowUps(ctx context.Context, db *sqlite.DB, c BotConversation) ([]BotFollowUp, error) {
	out, err := b.followUpSnapshot(c)
	if err != nil {
		return nil, err
	}
	for i := range out {
		runs := out[i].Runs
		if len(runs) == 0 {
			continue
		}
		args := []any{c.ID}
		index := map[string]int{}
		for j, r := range runs {
			args = append(args, r.ID)
			index[r.ID] = j
		}
		// Use the indexed receipt prefix to find the original report even
		// after it has left both the task and the message history pages.
		rows, err := db.Query(ctx, `SELECT occurrence,run,posted,(SELECT m.seq FROM messages m
			WHERE m.topic=f.topic AND m.role='report' AND m.receipt>='report/'||f.run||'/'
			AND m.receipt<'report/'||f.run||'0' ORDER BY m.receipt DESC LIMIT 1)
			FROM bot_follow_runs f WHERE topic=? AND occurrence IN (`+strings.Repeat("?,", len(runs)-1)+"?)", args...)
		if err != nil {
			return nil, err
		}
		for _, row := range rows.Values {
			r := &runs[index[row[0].(string)]]
			r.RunID = row[1].(string)
			r.Posted = row[2].(int64) != 0
			r.MessageSeq, _ = row[3].(int64)
		}
	}
	return out, nil
}
func (b *BotService) ResumeFollowUp(ctx context.Context, in BotSchedule) (BotSchedule, error) {
	if err := b.local(ctx); err != nil {
		return in, err
	}
	a, e := b.followTarget(ctx, in)
	if e != nil {
		return in, e
	}
	updated, e := b.app.setAutomationEnabled(a.ID, a.Revision, true, a.Bot.TopicID)
	if e != nil {
		return in, e
	}
	b.app.bots.signal()
	return botScheduleOf(updated), nil
}
func (b *BotService) followTarget(ctx context.Context, in BotSchedule) (Automation, error) {
	db, e := b.database(ctx)
	if e != nil {
		return Automation{}, e
	}
	t, e := botTopic(ctx, db, in.TopicID)
	if e != nil {
		return Automation{}, e
	}
	scope, e := b.PlanWorkspace(ctx, t.Conversation.Scope)
	if e != nil {
		return Automation{}, e
	}
	m := &b.app.automations
	m.mu.Lock()
	defer m.mu.Unlock()
	if e = m.open(b.app.Projects.File); e != nil {
		return Automation{}, e
	}
	i, e := m.state.index(in.ID, in.Revision)
	if e != nil {
		return Automation{}, e
	}
	a := m.state.Automations[i]
	if a.Bot == nil || a.Bot.FollowID == "" || a.Bot.TopicID != in.TopicID || a.Bot.Scope != scope {
		return Automation{}, errAutomationChanged
	}
	return a, nil
}
func (b *BotService) RetryFollowUp(ctx context.Context, in BotSchedule, occurrence string) error {
	a, e := b.followTarget(ctx, in)
	if e != nil {
		return e
	}
	m := &b.app.automations
	m.mu.Lock()
	defer m.mu.Unlock()
	i, e := m.state.index(a.ID, a.Revision)
	if e != nil {
		return e
	}
	a = m.state.Automations[i]
	if m.busy(a.ID) {
		return errors.New("这项跟进正在执行，请等待运行结束")
	}
	for _, r := range m.state.Runs {
		if r.AutomationID != a.ID {
			continue
		}
		if r.ID != occurrence || r.BotTopic != in.TopicID || r.Status != "dispatch_failed" && r.Status != "skipped_unavailable" && r.Status != "skipped_needs_interactive_auth" {
			break
		}
		_, err := b.app.queueAutomation(i, a, "manual", r.ScheduledFor, time.Now().UnixMilli(), r.ID, "pending", "")
		return err
	}
	return errors.New("仅可重跑当前跟进的最新失败记录，请刷新后重试")
}
