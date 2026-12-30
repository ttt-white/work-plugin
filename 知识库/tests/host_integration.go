// Loaded into Work tests through an isolated overlay, with synthetic Markdown only.
package backend

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
	"ttjl/work/internal/pluginmcp"
	"ttjl/work/internal/plugins"
)

func TestKnowledgeBaseInstalledWorker(t *testing.T) {
	s := pluginTestService(t)
	ctx := t.Context()
	m := pluginInstallSource(t, s, plugins.Source{Kind: "folder", Path: os.Getenv("KB_PLUGIN_TEST_DIR")}).Manifest
	ref := pluginTestRef(s, 7, m.Key)
	var config struct{ Documents string }
	raw, err := os.ReadFile(os.Getenv("KB_HOME") + "/config.json")
	if err != nil || json.Unmarshal(raw, &config) != nil || config.Documents == "" {
		t.Fatal("fixture", err)
	}
	before := slices.Clone(s.app.Projects.Paths)
	s.mu.Lock()
	_, err = s.dataLocked(s.db.Installed[ref.Key], "storage.set", "kb.model.v1", json.RawMessage(`{"source":"work","agent":"pi","model":"text-only"}`))
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if err = s.startWorker(ctx, 7, ref, "", nil); err == nil {
		t.Fatal("untrusted worker started")
	}
	review, err := s.reviewLocked(7, ref, PluginOperation{Kind: "worker"})
	if err != nil {
		t.Fatal(err)
	}
	if err = s.startWorker(ctx, 7, ref, review.ID, nil); err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	_, err = s.addDirectoriesLocked(s.db.Installed[ref.Key], []string{config.Documents})
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(before, s.app.Projects.Paths) {
		t.Fatal("document added as project")
	}
	scope := s.scope(7)
	s.mu.Lock()
	err = s.setFeatureEnabledLocked(ref.Key, ref.Hash, "mcpServers", "knowledge", true)
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	turn, close, err := s.startMCP(ctx, scope, "work")
	if err != nil {
		t.Fatal(err)
	}
	defer close()
	connection := turnPluginMCP(turn)
	call := func(tool string, args Frame) json.RawMessage {
		t.Helper()
		body, _ := json.Marshal(Frame{"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": Frame{"name": mcpToolName(ref.Key, "knowledge", tool), "arguments": args}})
		raw, err := pluginmcp.Forward(ctx, connection.endpoint, connection.token, body)
		if err != nil {
			t.Fatal(err)
		}
		var response struct {
			Result struct {
				IsError bool
				Content []struct{ Text string }
			}
		}
		if json.Unmarshal(raw, &response) != nil || response.Result.IsError || len(response.Result.Content) != 1 {
			t.Fatal(string(raw))
		}
		return json.RawMessage(response.Result.Content[0].Text)
	}
	var found struct {
		Hits []struct {
			Path, Digest string
			Start        int
		}
	}
	raw = call("search", Frame{"query": "ops_work_assignment"})
	if json.Unmarshal(raw, &found) != nil || len(found.Hits) != 1 {
		t.Fatal(string(raw))
	}
	hit := found.Hits[0]
	raw = call("read", Frame{"path": hit.Path, "digest": hit.Digest, "line": hit.Start})
	if !strings.Contains(string(raw), "ops_work_assignment") {
		t.Fatal(string(raw))
	}
	s.mu.Lock()
	err = s.setFeatureEnabledLocked(ref.Key, ref.Hash, "mcpServers", "knowledge", false)
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	s.mu.Lock()
	tools := s.mcpToolsLocked()
	s.mu.Unlock()
	if len(tools) != 0 {
		t.Fatal("disabled tool visible")
	}
	// Verify direct calls cannot bypass the feature switch.
	if _, err = s.callMCPTool(ctx, scope, pluginMCPTool{key: ref.Key, hash: ref.Hash, server: "knowledge", panel: "knowledge-tools", tool: "search"}, json.RawMessage(`{"query":"ops_work_assignment"}`)); err == nil {
		t.Fatal("disabled call succeeded")
	}
	s.mu.Lock()
	err = s.manageLocked(ref.Key, ref.Hash, "untrust")
	remaining := len(s.db.Installed[ref.Key].Directories)
	s.mu.Unlock()
	if err != nil || remaining != 0 {
		t.Fatal("revocation", err, remaining)
	}
	t.Log("Verified native install, independent document grant, real MCP search/read, feature disable and trust revocation")
}
