package messages

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"time"
	"work-messages/internal/sqlite"
)

type BotSchedule struct {
	PreviewID string `json:"previewId,omitempty"`
	Name      string `json:"name,omitempty"`
	UpdatedAt int64  `json:"updatedAt,omitempty"`
	TopicID   string `json:"topicId"`
	ID        string `json:"id"`
	Revision  int    `json:"revision"`
	Rule      string `json:"rule"`
	Timezone  string `json:"timezone"`
	NextRunAt int64  `json:"nextRunAt"`
	Enabled   bool   `json:"enabled"`
}

func botScheduleOf(a Automation) BotSchedule {
	return BotSchedule{Name: a.Config.Name, UpdatedAt: a.UpdatedAt, TopicID: a.Bot.TopicID, ID: a.ID, Revision: a.Revision, Rule: a.Config.Rule, Timezone: a.Config.Timezone, NextRunAt: a.NextRunAt, Enabled: a.Config.Enabled}
}
func (b *BotService) scheduleFor(topic string) (*BotSchedule, error) {
	m := &b.app.automations
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := m.open(b.app.Projects.File); err != nil {
		return nil, err
	}
	for _, a := range m.state.Automations {
		if a.Bot != nil && a.Bot.FollowID == "" && a.Bot.TopicID == topic {
			schedule := botScheduleOf(a)
			return &schedule, nil
		}
	}
	return nil, nil
}
func (b *BotService) scheduleConfig(ctx context.Context, in BotSchedule) (AutomationConfig, *BotRunSource, error) {
	var config AutomationConfig
	db, err := b.database(ctx)
	if err != nil {
		return config, nil, err
	}
	t, err := botTopic(ctx, db, in.TopicID)
	if err != nil {
		return config, nil, err
	}
	if t.Plan == nil || in.ID == "" && t.Conversation.Status != "completed" {
		return config, nil, errors.New("请先完成一次成功的派单，再创建定时计划")
	}
	scope, _, err := b.resolve(ctx, t.Conversation.Scope)
	if err != nil {
		return config, nil, err
	}
	req, source := t.Plan.request(scope, true)
	// Routine snapshots predate explicit routing. Keep their on-disk identity
	// stable; a routine always uses the original topic plan's member order.
	source.Members = nil
	for i, task := range req.Tasks {
		if dst := source.taskScope(i); dst != scope {
			if _, _, err := b.resolve(ctx, dst); err != nil {
				return config, nil, err
			}
		}
		if task.Agent == "antigravity" {
			return config, nil, errors.New("定时工作流暂不支持 Antigravity，请调整助手后重新派单")
		}
	}
	data, err := json.Marshal(struct {
		Version     int          `json:"version"`
		Tasks       []WorkerTask `json:"tasks"`
		Concurrency int          `json:"concurrency"`
	}{1, req.Tasks, botLimit})
	if err != nil {
		return config, nil, err
	}
	config = AutomationConfig{
		Name: workerText(t.Conversation.Title, 130), Prompt: req.Goal, Enabled: true,
		ProjectPath: scope.ProjectPath, WorkspacePath: scope.WorkspacePath, WorkspaceMode: "existing", Surface: "chat",
		Agent: req.Coordinator.Agent, Model: req.Coordinator.Model, Effort: req.Coordinator.Effort,
		Workflow: string(data), Rule: in.Rule, Timezone: in.Timezone, MissedRunGraceMinutes: 180,
	}
	identity, err := b.app.validateAutomation(ctx, &config)
	if err != nil {
		return config, nil, err
	}
	if identity != scope.Identity {
		return config, nil, errBotScope
	}
	return config, source, nil
}
func (b *BotService) PreviewSchedule(ctx context.Context, in BotSchedule) (BotSchedule, error) {
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	config, source, err := b.scheduleConfig(ctx, in)
	if err != nil {
		return in, err
	}
	next, err := AutomationOccurrences(config.Rule, config.Timezone, time.Now(), 1)
	if err != nil {
		return in, err
	}
	in.Name, in.UpdatedAt = config.Name, 0
	in.NextRunAt = next[0]
	in.Enabled = true
	b.rememberTimePreview(ctx, &in, config, source)
	return in, nil
}
func (b *BotService) ConfirmSchedule(ctx context.Context, in BotSchedule) (BotSchedule, error) {
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	config, source, err := b.scheduleConfig(ctx, in)
	if err != nil {
		return in, err
	}
	times, err := AutomationOccurrences(config.Rule, config.Timezone, time.Now(), 1)
	if err != nil {
		return in, err
	}
	if in.NextRunAt != times[0] || !b.matchesTimePreview(ctx, in, config, source) {
		return in, errors.New("计划已更改或预览已过期，请重新预览")
	}
	a, err := b.app.saveAutomationSource(ctx, in.ID, in.Revision, config, source.Scope.Identity, source)
	if err != nil {
		return in, err
	}
	b.app.bots.signal()
	return botScheduleOf(a), nil
}
func (s *AppService) botScheduleError(r AutomationRun) {
	db, err := s.bots.open(s.Projects.File)
	if err != nil {
		return
	}
	err = db.TransactionFunc(context.Background(), func(tx *sqlite.Tx) error {
		return addBotMessage(tx, r.BotTopic, "schedule/"+r.ID, "error", "定时任务未完成。"+r.Error, "", r.CompletedAt)
	})
	if err == nil {
		s.bots.signal()
	}
}

// Resuming uses a fresh time preview and the normal confirmation path.
func (b *BotService) PauseSchedule(ctx context.Context, in BotSchedule) (BotSchedule, error) {
	if err := b.local(ctx); err != nil {
		return in, err
	}
	if in.TopicID == "" {
		return in, errBotStale
	}
	a, err := b.app.setAutomationEnabled(in.ID, in.Revision, false, in.TopicID)
	if err != nil {
		return in, err
	}
	b.app.bots.signal()
	return botScheduleOf(a), nil
}

// A time shown in the UI alone is not proof that the instruction, schedule,
// workspace and worker were previewed together. Keep only short-lived drafts
// in this process and compare the validated configuration on confirmation.
type botTimePreview struct {
	schedule BotSchedule
	source   *BotRunSource
	config   AutomationConfig
	window   int
	until    time.Time
}

func (b *BotService) rememberTimePreview(ctx context.Context, s *BotSchedule, c AutomationConfig, source *BotRunSource) {
	store := &b.app.bots
	if store.timePreviews == nil {
		store.timePreviews = map[string]botTimePreview{}
	}
	window := workspaceWindowID(ctx)
	now := time.Now()
	var oldest string
	for key, v := range store.timePreviews {
		if !now.Before(v.until) || v.window == window && v.source.TopicID == source.TopicID && v.source.FollowID == source.FollowID {
			delete(store.timePreviews, key)
		} else if oldest == "" || v.until.Before(store.timePreviews[oldest].until) {
			oldest = key
		}
	}
	if len(store.timePreviews) >= 128 {
		delete(store.timePreviews, oldest)
	}
	s.PreviewID = rand.Text()
	store.timePreviews[s.PreviewID] = botTimePreview{*s, source, c, window, now.Add(30 * time.Minute)}
}
func (b *BotService) matchesTimePreview(ctx context.Context, s BotSchedule, c AutomationConfig, source *BotRunSource) bool {
	v, ok := b.app.bots.timePreviews[s.PreviewID]
	return ok && s == v.schedule && v.window == workspaceWindowID(ctx) && time.Now().Before(v.until) && c == v.config && sameBotSource(source, v.source)
}
func (b *BotService) DismissSchedule(ctx context.Context, topic string, revision int) error {
	db, err := b.database(ctx)
	if err != nil {
		return err
	}
	b.app.bots.actions.Lock()
	defer b.app.bots.actions.Unlock()
	t, err := botTopic(ctx, db, topic)
	if err != nil {
		return err
	}
	if t.Plan == nil || revision != t.Plan.Revision || !t.Plan.ScheduleRequested || t.Conversation.Status != "completed" {
		return errBotStale
	}
	current, err := b.scheduleFor(topic)
	if err != nil {
		return err
	}
	if current != nil {
		return errAutomationChanged
	}
	_, err = db.Execute(ctx, "INSERT OR REPLACE INTO bot_routine_dismissals(topic,revision) VALUES(?,?)", topic, revision)
	if err != nil {
		return err
	}
	for k, v := range b.app.bots.timePreviews {
		if v.source.TopicID == topic && v.source.FollowID == "" {
			delete(b.app.bots.timePreviews, k)
		}
	}
	b.app.bots.signal()
	return nil
}
