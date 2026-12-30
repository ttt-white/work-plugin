package messages

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func mdFixture(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.CopyFS(filepath.Join(dir, ".workbot"), os.DirFS("../../templates/research/.workbot")); err != nil {
		t.Fatal(err)
	}
	return dir
}
func TestMDTemplatesAndStrictCompiler(t *testing.T) {
	for _, name := range []string{"research", "implementation"} {
		r, err := loadMDRules(filepath.Join("../../templates", name))
		if err != nil || r.Digest == "" {
			t.Fatal(name, err)
		}
	}
	cases := map[string]func(string) string{
		"unknown":     func(s string) string { return strings.Replace(s, "schema: 1", "schema: 1\nunknown: true", 1) },
		"version":     func(s string) string { return strings.Replace(s, "schema: 1", "schema: 2", 1) },
		"duplicate":   func(s string) string { return strings.Replace(s, "schema: 1", "schema: 1\nschema: 1", 1) },
		"cycle":       func(s string) string { return strings.Replace(s, "needs: []", "needs: [report]", 1) },
		"missingRole": func(s string) string { return strings.Replace(s, "role: researcher", "role: missing", 1) },
		"escape":      func(s string) string { return strings.Replace(s, "docs/research.md", "../private.md", -1) },
		"emptyVerification": func(s string) string {
			return strings.Replace(s, "verification:\n      artifacts:", "verification:\n      unknown:", 1)
		},
		"unsafeCondition": func(s string) string { return strings.Replace(s, "id: report", "id: report\n    when: arbitrary", 1) },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			dir := mdFixture(t)
			p := filepath.Join(dir, ".workbot/report.md")
			data, _ := os.ReadFile(p)
			_ = os.WriteFile(p, []byte(mutate(string(data))), 0600)
			if _, err := loadMDRules(dir); err == nil {
				t.Fatal("invalid rules accepted")
			}
		})
	}
}
func TestMDSnapshotDigestAndSymlinks(t *testing.T) {
	dir := mdFixture(t)
	a, err := loadMDRules(dir)
	if err != nil {
		t.Fatal(err)
	}
	b, err := loadMDRules(dir)
	if err != nil || a.Digest != b.Digest {
		t.Fatal("unstable digest", err)
	}
	p := filepath.Join(dir, ".workbot/researcher.md")
	data, _ := os.ReadFile(p)
	_ = os.WriteFile(p, append(data, []byte("\n新增职责\n")...), 0600)
	b, err = loadMDRules(dir)
	if err != nil || a.Digest == b.Digest {
		t.Fatal("digest ignored markdown body", err)
	}
	if err := os.Symlink(t.TempDir(), filepath.Join(dir, ".workbot/external")); err == nil {
		if _, err := loadMDRules(dir); err == nil {
			t.Fatal("symlink accepted")
		}
	}
}
func TestMDPreviewConfirmStaleAndLostResponse(t *testing.T) {
	dir := mdFixture(t)
	starts := 0
	requestID := ""
	lost := true
	host := hostFunc(func(c context.Context, m string, p, out any) error {
		switch m {
		case "execution.scope":
			return reply(out, BotScope{ProjectPath: dir, WorkspacePath: dir, Branch: "main", Identity: "checkout"})
		case "execution.prepare":
			return reply(out, p)
		case "execution.start":
			input := p.(map[string]any)
			req := input["request"].(OrchestrationRequest)
			src := input["source"].(*BotRunSource)
			if requestID == "" {
				starts++
				requestID = req.RequestID
			} else if requestID != req.RequestID {
				t.Fatal("new requestId after uncertain response")
			}
			if lost {
				lost = false
				return errors.New("lost reply")
			}
			return reply(out, OrchestrationRun{ID: "run_md", Revision: 1, Status: "waiting", Config: req, Bot: src})
		}
		return emptyHost{}.Call(c, m, p, out)
	})
	bot := New(host, t.TempDir())
	defer bot.Close()
	input := MDInput{Scope: BotScope{WorkspacePath: dir}, Workflow: "research_report", Goal: "写一份报告", Bindings: map[string]MDBinding{"researcher": {Agent: "codex", Model: "test"}, "reviewer": {Agent: "codex", Model: "test"}}}
	preview, err := bot.MDPreview(t.Context(), input)
	if err != nil {
		t.Fatal(err)
	}
	if starts != 0 || preview.Request.Tasks[1].Verification == nil || preview.Request.Tasks[1].DependsOn[0] != 0 {
		t.Fatal("preview dispatched or lost checks")
	}
	if _, err = bot.MDConfirm(t.Context(), preview.ID, preview.Snapshot.Digest); err == nil {
		t.Fatal("missing lost response")
	}
	id, err := bot.MDConfirm(t.Context(), preview.ID, preview.Snapshot.Digest)
	if err != nil || id != "run_md" || starts != 1 {
		t.Fatal(id, starts, err)
	}
	if id, err = bot.MDConfirm(t.Context(), preview.ID, preview.Snapshot.Digest); err != nil || id != "run_md" {
		t.Fatal("confirm replay", id, err)
	}
	preview, err = bot.MDPreview(t.Context(), input)
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(dir, ".workbot/researcher.md")
	data, _ := os.ReadFile(p)
	_ = os.WriteFile(p, append(data, '\n'), 0600)
	if _, err = bot.MDConfirm(t.Context(), preview.ID, preview.Snapshot.Digest); err == nil {
		t.Fatal("changed rules confirmed")
	}
}
func TestMDRoutingAndBindingsAreExplicit(t *testing.T) {
	dir := mdFixture(t)
	bot := New(hostFunc(func(c context.Context, m string, p, out any) error {
		if m == "execution.scope" {
			return reply(out, BotScope{ProjectPath: dir, WorkspacePath: dir, Branch: "main", Identity: "checkout"})
		}
		if m == "execution.prepare" {
			return reply(out, p)
		}
		return emptyHost{}.Call(c, m, p, out)
	}), t.TempDir())
	defer bot.Close()
	in := MDInput{Scope: BotScope{WorkspacePath: dir}, TaskType: "research", Goal: "research", Bindings: map[string]MDBinding{"researcher": {Agent: "codex", Model: "a"}, "reviewer": {Agent: "codex", Model: "a"}}}
	old, err := bot.MDPreview(t.Context(), in)
	if err != nil {
		t.Fatal(err)
	}
	in.Bindings["reviewer"] = MDBinding{Agent: "codex", Model: "b"}
	if _, err = bot.MDPreview(t.Context(), in); err != nil {
		t.Fatal(err)
	}
	if _, err = bot.MDConfirm(t.Context(), old.ID, old.Snapshot.Digest); err == nil {
		t.Fatal("stale model binding confirmed")
	}
	in.TaskType = "Research"
	if _, err = bot.MDPreview(t.Context(), in); err == nil {
		t.Fatal("non-exact route matched")
	}
}
