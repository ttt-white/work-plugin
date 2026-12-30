package messages

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"work-messages/internal/sqlite"
)

// Host is the complete dependency of the plugin's Go business service. The
// production implementation is a bounded, cancellable stdio RPC peer.
type Host interface {
	Call(context.Context, string, any, any) error
}
type AppService struct {
	host        Host
	reconcileMu sync.Mutex
	revisions   map[string]int
	bots        botStore
	Models      ModelCatalog
	Projects    *ProjectStore
	automations automationManager
}
type ProjectStore struct {
	Mu    sync.Mutex
	File  string
	Paths []string
}
type automationTarget struct{ project, path, identity string }
type backgroundResult struct {
	tool      *StreamedToolEvent
	output    string
	truncated bool
}
type StreamedToolEvent struct{ CallID, Kind, Label, State, Detail, FilePath string }
type requestWindowKey struct{}

func WithWindow(ctx context.Context, id int) context.Context {
	return context.WithValue(ctx, requestWindowKey{}, id)
}
func workspaceWindowID(ctx context.Context) int {
	id, _ := ctx.Value(requestWindowKey{}).(int)
	return id
}
func New(host Host, dataDirectory string) *BotService {
	app := &AppService{host: host, Projects: &ProjectStore{File: filepath.Join(dataDirectory, "state.json")}}
	app.bots.events = make(chan struct{}, 1)
	app.automations.app = app
	return NewBotService(app)
}
func (b *BotService) Close()                   { b.app.bots.close() }
func (b *BotService) Changes() <-chan struct{} { return b.app.bots.events }
func (b *BotService) Refresh(ctx context.Context) error {
	var out struct {
		Models   []Model
		Projects []string
	}
	if err := b.app.host.Call(ctx, "execution.catalog", nil, &out); err != nil {
		return err
	}
	b.app.Models.mu.Lock()
	b.app.Models.Models = out.Models
	b.app.Models.mu.Unlock()
	b.app.Projects.Mu.Lock()
	b.app.Projects.Paths = out.Projects
	b.app.Projects.Mu.Unlock()
	return nil
}
func (s *AppService) resolveWorkerTask(ctx context.Context, t *WorkerTask) error {
	var out WorkerTask
	if err := s.host.Call(ctx, "execution.resolve", t, &out); err != nil {
		return err
	}
	*t = out
	return nil
}
func (s *AppService) prepareWorkerTasks(ctx context.Context, c *OrchestrationRequest) error {
	var out OrchestrationRequest
	if err := s.host.Call(ctx, "execution.prepare", c, &out); err != nil {
		return err
	}
	*c = out
	return nil
}
func (s *AppService) startOrchestration(ctx context.Context, c OrchestrationRequest, source *BotRunSource) (OrchestrationRun, error) {
	var out OrchestrationRun
	err := s.host.Call(ctx, "execution.start", map[string]any{"request": c, "source": source}, &out)
	if err == nil {
		err = s.projectBot(&out)
		s.bots.signal()
	}
	return out, err
}
func (b *BotService) Reconcile(ctx context.Context) error {
	app := b.app
	app.reconcileMu.Lock()
	defer app.reconcileMu.Unlock()
	if app.revisions == nil {
		app.revisions = map[string]int{}
	}
	after := ""
	for {
		var page struct {
			Rows []struct {
				ID       string
				Revision int
			}
			After string
		}
		if e := app.host.Call(ctx, "execution.changes", map[string]any{"after": after}, &page); e != nil {
			return e
		}
		if len(page.Rows) > 128 {
			return errors.New("执行索引超过分页限制")
		}
		for _, row := range page.Rows {
			if revision, ok := app.revisions[row.ID]; ok && revision >= row.Revision {
				continue
			}
			var run OrchestrationRun
			if e := app.host.Call(ctx, "execution.snapshot", map[string]any{"runId": row.ID}, &run); e != nil {
				return e
			}
			if e := app.projectBot(&run); e != nil {
				return e
			}
			if e := app.reconcileSchedules(ctx, []OrchestrationRun{run}); e != nil {
				return e
			}
			app.revisions[row.ID] = run.Revision
		}
		if page.After == "" {
			return nil
		}
		if page.After <= after {
			return errors.New("执行索引游标未前进")
		}
		after = page.After
	}
}
func (b *BotService) Tick(ctx context.Context, now time.Time) error {
	if err := b.Reconcile(ctx); err != nil {
		return err
	}
	if err := b.app.tickSchedules(ctx, now); err != nil {
		return err
	}
	return TickBotNotices(ctx, b.app, now)
}
func validAutomationID(s string) bool {
	return s != "" && len(s) <= 256 && !strings.ContainsAny(s, "/\\\x00\r\n")
}

var errAutomationChanged = errors.New("定时记录已更改，请刷新重试")
var errAutomationTarget = errBotScope
var errAutomationRunGone = errors.New("定时运行记录不存在")
var errRunGone = errors.New("任务记录已不存在")
var errWorkerGone = errors.New("任务派发已更改，请刷新重试")

func agentCommand(ctx context.Context, name, dir string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Dir = dir
	return cmd
}

// Schedule definitions and cursors are plugin-owned and committed together.
type automationManager struct {
	mu        sync.Mutex
	app       *AppService
	state     AutomationList
	loaded    bool
	persisted []byte
}

func (m *automationManager) open(file string) error {
	if m.loaded {
		return nil
	}
	db, e := m.app.bots.open(file)
	if e != nil {
		return e
	}
	if _, e = db.Execute(context.Background(), "CREATE TABLE IF NOT EXISTS message_schedules(id TEXT PRIMARY KEY,data BLOB NOT NULL)"); e != nil {
		return e
	}
	r, e := db.Query(context.Background(), "SELECT data FROM message_schedules WHERE id='state'")
	if e != nil {
		return e
	}
	if len(r.Values) > 0 {
		if e = json.Unmarshal(r.Values[0][0].([]byte), &m.state); e != nil {
			return e
		}
	}
	m.persisted, _ = json.Marshal(m.state)
	m.loaded = true
	return nil
}
func (m *automationManager) save() (err error) {
	defer func() {
		if err != nil {
			_ = json.Unmarshal(m.persisted, &m.state)
		}
	}()
	db, e := m.app.bots.open(m.app.Projects.File)
	if e != nil {
		return e
	}
	// Preserve active occurrences and a bounded history for every schedule.
	counts := map[string]int{}
	m.state.Runs = slices.DeleteFunc(m.state.Runs, func(r AutomationRun) bool {
		if r.active() {
			return false
		}
		counts[r.AutomationID]++
		return counts[r.AutomationID] > 500
	})
	data, e := json.Marshal(m.state)
	if e != nil {
		return e
	}
	if _, e = db.Execute(context.Background(), "INSERT OR REPLACE INTO message_schedules(id,data) VALUES('state',?)", data); e != nil {
		return e
	}
	m.persisted = data
	return nil
}
func (m *automationManager) busy(id string) bool {
	return slices.ContainsFunc(m.state.Runs, func(r AutomationRun) bool { return r.AutomationID == id && r.active() })
}
func (s *AppService) validateAutomation(ctx context.Context, c *AutomationConfig) (string, error) {
	scope, _, e := s.resolveBotScope(ctx, BotScope{ProjectPath: c.ProjectPath, WorkspacePath: c.WorkspacePath})
	if e != nil {
		return "", e
	}
	if _, e = AutomationOccurrences(c.Rule, c.Timezone, time.Now(), 1); e != nil {
		return "", e
	}
	if c.AllowEdits || c.Workflow == "" || c.WorkspaceMode != "existing" {
		return "", errors.New("定时工作流仅支持已确认的只读工作区")
	}
	var graph struct {
		Version     int
		Tasks       []WorkerTask
		Concurrency int
	}
	if json.Unmarshal([]byte(c.Workflow), &graph) != nil || graph.Version != 1 {
		return "", errAutomationChanged
	}
	req := OrchestrationRequest{Mode: "graph", ProjectPath: c.ProjectPath, WorkspacePath: c.WorkspacePath, Tasks: graph.Tasks, Concurrency: graph.Concurrency}
	for _, t := range req.Tasks {
		if t.needsExclusiveAccess() {
			return "", errors.New("定时工作流仅支持只读任务")
		}
	}
	if e = s.prepareWorkerTasks(ctx, &req); e != nil {
		return "", e
	}
	return scope.Identity, nil
}
func (s *AppService) saveAutomationSource(ctx context.Context, id string, revision int, c AutomationConfig, identity string, source *BotRunSource) (Automation, error) {
	m := &s.automations
	m.mu.Lock()
	defer m.mu.Unlock()
	if e := m.open(s.Projects.File); e != nil {
		return Automation{}, e
	}
	for _, a := range m.state.Automations {
		if a.Bot != nil && a.Bot.TopicID == source.TopicID && a.Bot.FollowID == source.FollowID && id == "" {
			if sameBotSource(a.Bot, source) && a.Config == c {
				return a, nil
			}
			return a, errAutomationChanged
		}
	}
	now := time.Now().UnixMilli()
	a := Automation{ID: rand.Text(), CreatedAt: now, Bot: source}
	index := -1
	if id != "" {
		var e error
		index, e = m.state.index(id, revision)
		if e != nil {
			return a, e
		}
		a = m.state.Automations[index]
		if !sameBotSource(a.Bot, source) {
			return a, errAutomationChanged
		}
	}
	next, e := AutomationOccurrences(c.Rule, c.Timezone, time.Now(), 1)
	if e != nil {
		return a, e
	}
	if source.OnceAt > 0 {
		next[0] = source.OnceAt
	}
	a.Config, a.TargetIdentity, a.UpdatedAt, a.NextRunAt = c, identity, now, next[0]
	a.Revision++
	if index < 0 {
		m.state.Automations = append(m.state.Automations, a)
	} else {
		m.state.Automations[index] = a
	}
	return a, m.save()
}
func (s *AppService) setAutomationEnabled(id string, revision int, on bool, topic string) (Automation, error) {
	m := &s.automations
	m.mu.Lock()
	defer m.mu.Unlock()
	if e := m.open(s.Projects.File); e != nil {
		return Automation{}, e
	}
	i, e := m.state.index(id, revision)
	if e != nil {
		return Automation{}, e
	}
	a := m.state.Automations[i]
	if a.Bot == nil || a.Bot.TopicID != topic {
		return a, errAutomationChanged
	}
	if on {
		if a.Bot.OnceAt > 0 {
			if a.RunCount > 0 || a.Bot.OnceAt <= time.Now().UnixMilli() {
				return a, errAutomationChanged
			}
			a.NextRunAt = a.Bot.OnceAt
		} else {
			next, e := AutomationOccurrences(a.Config.Rule, a.Config.Timezone, time.Now(), 1)
			if e != nil {
				return a, e
			}
			a.NextRunAt = next[0]
		}
	}
	a.Config.Enabled = on
	a.Revision++
	a.UpdatedAt = time.Now().UnixMilli()
	m.state.Automations[i] = a
	return a, m.save()
}
func (s *AppService) queueAutomation(i int, a Automation, trigger string, at, now int64, rerun, status, reason string) (AutomationRun, error) {
	m := &s.automations
	for _, r := range m.state.Runs {
		if r.AutomationID == a.ID && r.ScheduledFor == at && rerun == "" {
			return r, nil
		}
	}
	r := AutomationRun{ID: rand.Text(), AutomationID: a.ID, Number: a.RunCount + 1, Name: a.Config.Name, Agent: a.Config.Agent, Model: a.Config.Model, Surface: "chat", ProjectPath: a.Config.ProjectPath, WorkspacePath: a.Config.WorkspacePath, BotTopic: a.Bot.TopicID, Trigger: trigger, Status: status, RerunOf: rerun, ScheduledFor: at, CreatedAt: now}
	a.RunCount++
	a.LastRunAt = at
	if a.Bot.OnceAt > 0 {
		a.Config.Enabled = false
	} else {
		next, e := AutomationOccurrences(a.Config.Rule, a.Config.Timezone, time.UnixMilli(max(at, now)), 1)
		if e != nil {
			return r, e
		}
		a.NextRunAt = next[0]
	}
	m.state.Automations[i] = a
	m.state.Runs = append([]AutomationRun{r}, m.state.Runs...)
	return r, m.save()
}
func (s *AppService) tickSchedules(ctx context.Context, now time.Time) error {
	m := &s.automations
	m.mu.Lock()
	if e := m.open(s.Projects.File); e != nil {
		m.mu.Unlock()
		return e
	}
	for i, a := range m.state.Automations {
		if !a.Config.Enabled || a.NextRunAt > now.UnixMilli() || m.busy(a.ID) {
			continue
		}
		if _, e := s.queueAutomation(i, a, "scheduled", a.NextRunAt, now.UnixMilli(), "", "pending", ""); e != nil {
			m.mu.Unlock()
			return e
		}
	}
	type launch struct {
		a Automation
		r AutomationRun
	}
	var pending []launch
	for _, r := range m.state.Runs {
		if r.Status != "pending" || r.StartedAt > now.Add(-30*time.Second).UnixMilli() {
			continue
		}
		for _, a := range m.state.Automations {
			if a.ID == r.AutomationID {
				pending = append(pending, launch{a, r})
			}
		}
	}
	m.mu.Unlock()
	for _, p := range pending {
		var graph struct {
			Tasks       []WorkerTask
			Concurrency int
		}
		if e := json.Unmarshal([]byte(p.a.Config.Workflow), &graph); e != nil {
			return e
		}
		source := *p.a.Bot
		source.Scheduled = true
		// The occurrence is durable before dispatch. A crash before saving the run
		// ID reuses this exact request ID and the host returns the original run.
		req := OrchestrationRequest{RequestID: p.r.ID, Goal: p.a.Config.Prompt, Mode: "graph", Concurrency: graph.Concurrency, ProjectPath: p.a.Config.ProjectPath, WorkspacePath: p.a.Config.WorkspacePath, Tasks: graph.Tasks}
		_, e := s.startOrchestration(ctx, req, &source)
		if e != nil {
			m.mu.Lock()
			for i := range m.state.Runs {
				r := &m.state.Runs[i]
				if r.ID == p.r.ID {
					r.Status = "pending"
					r.Error = e.Error()
					r.StartedAt = now.UnixMilli()
					s.botScheduleError(*r)
				}
			}
			save := m.save()
			m.mu.Unlock()
			if save != nil {
				return save
			}
		}
	}
	return nil
}
func (s *AppService) reconcileSchedules(ctx context.Context, runs []OrchestrationRun) error {
	m := &s.automations
	m.mu.Lock()
	defer m.mu.Unlock()
	if e := m.open(s.Projects.File); e != nil {
		return e
	}
	dirty := false
	for _, run := range runs {
		for i := range m.state.Runs {
			r := &m.state.Runs[i]
			if r.ID != run.Config.RequestID {
				continue
			}
			status := "dispatched"
			if run.CompletedAt > 0 {
				status = run.Status
			}
			if r.Status != status || r.CompletedAt != run.CompletedAt {
				r.Status = status
				r.CompletedAt = run.CompletedAt
				r.Error = run.Error
				dirty = true
			}
		}
	}
	if dirty {
		return m.save()
	}
	return nil
}
func (s *AppService) retryStalledBots(ctx context.Context, db *sqlite.DB, p BotPreferences, now time.Time) error {
	// Business eligibility remains in the plugin; the host verifies dispatch
	// identity, scope, read-only grants and the live owner again on control.
	var candidates []struct {
		Ref         BotTaskRef
		CompletedAt int64
		CreatedAt   int64
		Window      int
	}
	if e := s.host.Call(ctx, "execution.retryCandidates", nil, &candidates); e != nil {
		return e
	}
	profiles, e := NewBotService(s).ListBots(ctx)
	if e != nil {
		return e
	}
	for _, c := range candidates {
		if c.CreatedAt < p.ResumeSince || c.CompletedAt > now.Add(-time.Duration(p.StallMinutes)*time.Minute).UnixMilli() {
			continue
		}
		var run OrchestrationRun
		if e = s.host.Call(ctx, "execution.snapshot", map[string]any{"runId": c.Ref.RunID}, &run); e != nil {
			continue
		}
		t, e := botTopic(ctx, db, run.Bot.TopicID)
		if e != nil || t.Plan == nil || t.Plan.Revision != run.Bot.Revision {
			continue
		}
		valid := true
		for _, step := range t.Plan.Steps {
			member, err := findBot(profiles, step.ProfileID)
			valid = valid && err == nil && member.same(step.Profile) && step.Permission == "read"
		}
		if !valid {
			continue
		}
		receipt := "resume/" + run.ID
		r, e := db.Query(ctx, "SELECT 1 FROM messages WHERE receipt=?", receipt)
		if e != nil || len(r.Values) > 0 {
			continue
		}
		if e = s.host.Call(ctx, "execution.retryReadonly", map[string]any{"ref": c.Ref}, nil); e != nil {
			continue
		}
		_, e = db.Execute(ctx, "INSERT OR IGNORE INTO messages(topic,receipt,role,body,link,created) VALUES(?,?,'notice',?,'',?)", run.Bot.TopicID, receipt, "已重新排队 · "+t.Conversation.Title, now.UnixMilli())
		if e != nil {
			return e
		}
	}
	return nil
}
