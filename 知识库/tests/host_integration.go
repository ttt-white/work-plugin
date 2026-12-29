// Loaded into Work's Go tests via a temporary overlay. No user project, registry
// or trust decision is used. The isolated fixture contains only synthetic text.
package backend

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
	"ttjl/work/internal/plugins"
)

func TestKnowledgeBaseInstalledWorker(t *testing.T) {
	s := pluginTestService(t)
	ctx := t.Context()
	m := pluginInstallSource(t, s, plugins.Source{Kind: "folder", Path: os.Getenv("KB_PLUGIN_TEST_DIR")}).Manifest
	ref := pluginTestRef(s, 7, m.Key)
	if err := s.startWorker(ctx, 7, ref, "", nil); err == nil {
		t.Fatal("worker started without trust")
	}
	request, err := s.reviewLocked(7, ref, PluginOperation{Kind: "worker"})
	if err != nil {
		t.Fatal(err)
	}
	if err = s.startWorker(ctx, 7, ref, request.ID, nil); err != nil {
		t.Fatal(err)
	}
	action := m.Key + "/inventory"
	if _, err := s.reviewAction(ctx, 7, workerHandler, action, m.Hash, "{}"); err == nil {
		t.Fatal("background file access before unified authorization")
	}
	var local struct { Documents string }
	data, err := os.ReadFile(os.Getenv("KB_HOME") + "/config.json")
	if err != nil || json.Unmarshal(data, &local) != nil || local.Documents == "" { t.Fatal("missing fixture config", err) }
	docs, err := CanonicalPath(local.Documents)
	if err != nil { t.Fatal(err) }
	s.app.Projects.Paths = append(s.app.Projects.Paths, docs)
	if err := s.grantLocked(7, ref, "workspace:read", "", true); err != nil { t.Fatal(err) }
	review, err := s.reviewAction(ctx, 7, workerHandler, action, m.Hash, "{}")
	if err != nil {
		t.Fatal(err)
	}
	c := AutomationConfig{Surface: "plugin", Agent: "plugin", PluginAction: action, PluginHash: m.Hash, PluginPlan: review.Plan}
	if err = s.takeActionReview(7, c, review.Token, true, false); err != nil {
		t.Fatal(err)
	}
	msg, err := s.runBackground(ctx, AutomationRunDetail{Config: c, Run: AutomationRun{ID: "inventory"}})
	if err != nil || !strings.Contains(msg, "共 3 篇") {
		t.Fatal(msg, err)
	}
	for _, surface := range []string{"leftSidebar", "panels"} {
		s.mu.Lock()
		_, err := s.methodsLocked(7, ref, surface, "knowledge", surface+"-instance")
		s.mu.Unlock()
		if err != nil {
			t.Fatal(err)
		}
	}
	scope := s.scope(7)
    s.mu.Lock()
    _, err = s.methodsLocked(7,ref,"panels","knowledge-tools","tools-instance")
    s.mu.Unlock()
    if err != nil {t.Fatal(err)}
    for _,surface:=range []string{"panels","leftSidebar"} {
        raw,e:=s.host(ctx,scope,ref.Key,ref.Hash,surface,surface+"-instance","chat.provider",[]byte(`{"input":{"op":"state"}}`),nil)
        if e!=nil {t.Fatal(e)}
        b,_:=json.Marshal(raw)
        if !strings.Contains(string(b),"revision") {t.Fatal("chat provider",string(b))}
    }
	call := func(surface, method string, input any) (any, error) {
		msg, _ := json.Marshal(map[string]any{"name": method, "input": input})
		return s.host(ctx, scope, ref.Key, ref.Hash, "panels", "tools-instance", "plugin.request", msg, nil)
	}
	value := func(surface, method string, input any) map[string]any {
		t.Helper()
		raw, err := call(surface, method, input)
		if err != nil {
			t.Fatal(err)
		}
		reply, _ := json.Marshal(raw)
		var response struct {
			Output struct {
				Value map[string]any
				Error string
			}
		}
		if err = json.Unmarshal(reply, &response); err != nil || response.Output.Error != "" || response.Output.Value == nil {
			t.Fatal("invalid worker response", method, err, response.Output.Error)
		}
		return response.Output.Value
	}
	snapshot := value("leftSidebar", "kb.status", map[string]any{})
	for i := 0; i < 120 && snapshot["active"] == true; i++ {
		time.Sleep(100 * time.Millisecond)
		snapshot = value("leftSidebar", "kb.status", map[string]any{})
	}
	if snapshot["total"] != float64(5) {
		t.Fatal("fixture mismatch", snapshot["total"])
	}
	found := value("panels", "kb.search", map[string]any{"query": "ops_work_assignment"})
	hits := found["hits"].([]any)
	if len(hits) != 1 {
		t.Fatal("expected one exact match")
	}
	first := hits[0].(map[string]any)
	doc := value("leftSidebar", "kb.document", map[string]any{"path": first["path"], "line": first["start"], "digest": first["digest"]})
	if doc["focus"] != first["start"] {
		t.Fatal("line mismatch")
	}
	s.mu.Lock()
	err = s.manageLocked(m.Key, m.Hash, "untrust")
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = call("panels", "kb.status", map[string]any{}); err == nil {
		t.Fatal("request succeeded after revocation")
	}
	if err = s.startWorker(ctx, 7, ref, "", nil); err == nil {
		t.Fatal("worker restarted without a new trust decision")
	}
	t.Log("Verified folder install, native worker review, both frame routes, exact lookup, preview and revocation in a temporary registry")
}
