package backend

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"ttjl/work/internal/plugins"
)

// Loaded by Go overlay. Exercise the compiled renderer and real Go reviews,
// native Worker and restricted model process with synthetic content only.
func TestKnowledgeWindowModel(t *testing.T) {
	s := pluginTestService(t)
	dir := os.Getenv("KB_PLUGIN_TEST_DIR")
	if dir == "" || os.Getenv("KB_HOME") == "" {
		t.Fatal("missing temporary knowledge fixture")
	}
	release := pluginInstallSource(t, s, plugins.Source{Kind: "folder", Path: dir})
	ref := pluginTestRef(s, 7, release.Manifest.Key)
	scope := s.scope(7)
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Second)
	defer cancel()
	trust, err := s.reviewLocked(7, ref, PluginOperation{Kind: "worker"})
	if err != nil {
		t.Fatal(err)
	}
	if err = s.startWorker(ctx, 7, ref, trust.ID, nil); err != nil {
		t.Fatal(err)
	}
	_, tree, err := release.Verify(s.versions)
	if err != nil {
		t.Fatal(err)
	}
	item, err := release.Manifest.FindAsset("leftSidebar", "knowledge")
	if err != nil {
		t.Fatal(err)
	}
	html, err := tree.Asset(item)
	if err != nil {
		t.Fatal(err)
	}
	bin := installKnowledgeTestModel(t, s)
	cmd := exec.CommandContext(ctx, "node", os.Getenv("KB_MODEL_BROWSER"))
	cmd.Dir = "../.."
	cmd.Stderr = os.Stderr
	in, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	encoder := json.NewEncoder(in)
	if err = encoder.Encode(map[string]any{"release": release, "html": html}); err != nil {
		t.Fatal(err)
	}
	type packet struct{ Op, Instance, Method, Raw, Token string }
	approvals, denials := 0, 0
	rpc := func(p packet) (any, error) {
		switch p.Op {
		case "methods":
			s.mu.Lock()
			defer s.mu.Unlock()
			return s.methodsLocked(7, ref, "leftSidebar", "knowledge", p.Instance)
		case "call":
			switch p.Method {
			case "knowledge.retrieve", "knowledge.models", "plugin.request", "storage.get", "storage.set":
			default:
				return nil, errors.New("unexpected fixture method")
			}
			v, e := s.host(ctx, scope, ref.Key, ref.Hash, "leftSidebar", p.Instance, p.Method, []byte(p.Raw), nil)
			if e != nil {
				return nil, e
			}
			b, e := json.Marshal(v)
			return string(b), e
		case "cancel":
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.pending[p.Token].op.Kind != knowledgeRetrieve {
				return nil, errPluginExpired
			}
			s.retireLocked(p.Token)
			denials++
			return true, nil
		case "retrieve":
			approvals++
			return s.retrieveKnowledge(ctx, 7, p.Token, s.app.generateKnowledgeText)
		}
		return nil, errPluginChanged
	}
	scanner := bufio.NewScanner(out)
	scanner.Buffer(nil, 256<<10)
	for scanner.Scan() {
		var p packet
		if json.Unmarshal(scanner.Bytes(), &p) != nil {
			t.Fatal("invalid fixture message")
		}
		result, e := rpc(p)
		reply := map[string]any{"result": result}
		if e != nil {
			reply["error"] = e.Error()
		}
		if err = encoder.Encode(reply); err != nil {
			t.Fatal(err)
		}
	}
	if err = scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if err = cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	calls, _ := os.ReadFile(filepath.Join(bin, "calls"))
	prompt, _ := os.ReadFile(filepath.Join(bin, "prompt"))
	if approvals != 4 || denials != 2 || string(calls) != strings.Repeat("call\n", approvals) || !strings.Contains(string(prompt), "工位可用才能开工") || strings.Contains(string(prompt), ".md") {
		t.Fatal("unexpected model submissions", approvals, denials)
	}
}
