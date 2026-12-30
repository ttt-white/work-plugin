package messages

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type emptyHost struct{}

func (emptyHost) Call(ctx context.Context, m string, p, out any) error {
	if e := ctx.Err(); e != nil {
		return e
	}
	var v any = []any{}
	switch m {
	case "execution.catalog":
		v = map[string]any{"models": []any{}, "projects": []string{}}
	case "execution.topicTasks", "execution.history":
		v = BotTaskPage{Tasks: []BotTaskBinding{}}
	case "execution.changes":
		v = map[string]any{"rows": []any{}, "after": ""}
	case "execution.snapshots":
		v = []OrchestrationRun{}
	case "service.migrate":
		return errors.New("migration source required")
	}
	if out == nil {
		return nil
	}
	b, _ := json.Marshal(v)
	return json.Unmarshal(b, out)
}

type hostFunc func(context.Context, string, any, any) error

func (f hostFunc) Call(c context.Context, m string, p, out any) error { return f(c, m, p, out) }
func reply(out, value any) error {
	if out == nil {
		return nil
	}
	b, e := json.Marshal(value)
	if e != nil {
		return e
	}
	return json.Unmarshal(b, out)
}
func TestMigrationRetriesCommitWithoutDuplicatingData(t *testing.T) {
	ctx := t.Context()
	source := t.TempDir()
	old := New(emptyHost{}, source)
	if e := old.CreateBotCard(ctx, "dm_work", "receipt1", BotCardSpec{Kind: "follow", Title: "保留原序号"}); e != nil {
		t.Fatal(e)
	}
	before, e := old.ReadTopic(ctx, "dm_work", 0)
	if e != nil {
		t.Fatal(e)
	}
	old.Close()
	if e = os.Rename(filepath.Join(source, "messages.db"), filepath.Join(source, "bots.db")); e != nil {
		t.Fatal(e)
	}
	state := AutomationList{Automations: []Automation{{ID: "schedule", Bot: &BotRunSource{TopicID: "dm_work"}, Config: AutomationConfig{Enabled: false}}}}
	data, _ := json.Marshal(state)
	if e = os.WriteFile(filepath.Join(source, "automations.json"), data, 0600); e != nil {
		t.Fatal(e)
	}
	commits := 0
	h := hostFunc(func(c context.Context, m string, p, out any) error {
		if m != "service.migrate" {
			return emptyHost{}.Call(c, m, p, out)
		}
		phase := p.(map[string]string)["phase"]
		if phase == "prepare" {
			return reply(out, map[string]any{"directory": source})
		}
		commits++
		if commits == 1 {
			return errors.New("injected commit failure")
		}
		return nil
	})
	dest := t.TempDir()
	b := New(h, dest)
	defer b.Close()
	if e = b.Migrate(ctx); e == nil {
		t.Fatal("missing injected error")
	}
	if e = b.Migrate(ctx); e != nil {
		t.Fatal(e)
	}
	if e = b.Migrate(ctx); e != nil {
		t.Fatal(e)
	}
	after, e := b.ReadTopic(ctx, "dm_work", 0)
	if e != nil {
		t.Fatal(e)
	}
	if len(after.Messages) != len(before.Messages) || after.Messages[0].Seq != before.Messages[0].Seq || after.Conversation.Unread != before.Conversation.Unread {
		t.Fatalf("before=%+v after=%+v", before, after)
	}
	m := &b.app.automations
	m.mu.Lock()
	defer m.mu.Unlock()
	if e = m.open(b.app.Projects.File); e != nil || len(m.state.Automations) != 1 {
		t.Fatal(m.state, e)
	}
	if _, e = os.Stat(filepath.Join(source, "bots.db")); e != nil {
		t.Fatal("source removed", e)
	}
}
func TestMigrationMalformedSchedulesAreRetryable(t *testing.T) {
	source := t.TempDir()
	file := filepath.Join(source, "automations.json")
	_ = os.WriteFile(file, []byte("{"), 0600)
	b := New(hostFunc(func(c context.Context, m string, p, out any) error {
		if m == "service.migrate" {
			return reply(out, map[string]any{"directory": source})
		}
		return emptyHost{}.Call(c, m, p, out)
	}), t.TempDir())
	defer b.Close()
	if e := b.Migrate(t.Context()); e == nil {
		t.Fatal("malformed data accepted")
	}
	rows, e := b.app.bots.db.Query(t.Context(), "SELECT 1 FROM message_migrations")
	if e != nil || len(rows.Values) != 0 {
		t.Fatal(rows, e)
	}
	_ = os.WriteFile(file, []byte("{}"), 0600)
	if e = b.Migrate(t.Context()); e != nil {
		t.Fatal(e)
	}
}
func TestScheduleSaveRollsBackMemoryOnDatabaseFailure(t *testing.T) {
	b := New(emptyHost{}, t.TempDir())
	defer b.Close()
	m := &b.app.automations
	if e := m.open(b.app.Projects.File); e != nil {
		t.Fatal(e)
	}
	m.state.Warning = "saved"
	if e := m.save(); e != nil {
		t.Fatal(e)
	}
	if e := b.app.bots.db.Close(); e != nil {
		t.Fatal(e)
	}
	m.state.Warning = "unsaved"
	if e := m.save(); e == nil {
		t.Fatal("expected closed database")
	}
	if m.state.Warning != "saved" {
		t.Fatal("memory diverged", m.state)
	}
}
func TestOccurrenceCoalescesMissedRunsAndRetainsRequestID(t *testing.T) {
	b := New(emptyHost{}, t.TempDir())
	defer b.Close()
	m := &b.app.automations
	if e := m.open(b.app.Projects.File); e != nil {
		t.Fatal(e)
	}
	now := time.Date(2026, 12, 29, 10, 0, 0, 0, time.UTC)
	at := now.Add(-48 * time.Hour).UnixMilli()
	a := Automation{ID: "daily", Bot: &BotRunSource{TopicID: "topic"}, Config: AutomationConfig{Enabled: true, Rule: "0 9 * * *", Timezone: "UTC"}, NextRunAt: at}
	m.state.Automations = []Automation{a}
	run, e := b.app.queueAutomation(0, a, "scheduled", at, now.UnixMilli(), "", "pending", "")
	if e != nil {
		t.Fatal(e)
	}
	if m.state.Automations[0].NextRunAt <= now.UnixMilli() {
		t.Fatal("would replay every missed occurrence")
	}
	same, e := b.app.queueAutomation(0, a, "scheduled", at, now.UnixMilli(), "", "pending", "")
	if e != nil || same.ID != run.ID || len(m.state.Runs) != 1 {
		t.Fatal(same, e)
	}
}
