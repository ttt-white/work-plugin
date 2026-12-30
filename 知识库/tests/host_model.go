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
	"sync"
	"testing"
	"time"
	"ttjl/work/internal/plugins"
)

// Loaded by Go overlay. Exercise the compiled renderer and real Go model service,
// native Worker and restricted model process with synthetic content only.
func TestKnowledgeWindowModel(t *testing.T) {
	s := pluginTestService(t)
	for i, name := range []string{"DemoEntry.java", "DemoEntry.ts"} {
		if err := os.WriteFile(filepath.Join(s.app.Projects.Paths[i], name), []byte("class LinkedDemoEntry {} // "+name), 0600); err != nil {
			t.Fatal(err)
		}
	}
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
	var config struct{ Documents string }
	rawConfig, err := os.ReadFile(filepath.Join(os.Getenv("KB_HOME"), "config.json"))
	if err != nil || json.Unmarshal(rawConfig, &config) != nil || config.Documents == "" { t.Fatal("fixture documents", err) }
	s.mu.Lock()
	_, directoryError := s.addDirectoriesLocked(s.db.Installed[ref.Key], []string{config.Documents})
	grantError := s.grantLocked(7, ref, "workspace:read", "", true)
	s.mu.Unlock()
	if directoryError != nil || grantError != nil { t.Fatal(directoryError, grantError) }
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
	toolsItem, err := release.Manifest.FindAsset("panels", "knowledge-tools")
	if err != nil { t.Fatal(err) }
	toolsHTML, err := tree.Asset(toolsItem)
	if err != nil { t.Fatal(err) }
	bin := installKnowledgeTestModel(t, s)
	gate := filepath.Join(bin, "continue")
	t.Setenv("KB_FIXTURE_GATE", gate)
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
	if err = encoder.Encode(map[string]any{"release": release, "html": html, "toolsHTML": toolsHTML}); err != nil {
		t.Fatal(err)
	}
	type packet struct {
		ID                               int
		Op, Instance, Method, Raw, Token, Surface, Panel string
	}
	var writes sync.Mutex
	write := func(reply Frame) error { writes.Lock(); defer writes.Unlock(); return encoder.Encode(reply) }
	reply := func(p packet, result any, e error) error {
		data := Frame{"id": p.ID, "result": result}
		if e != nil {
			data["error"] = e.Error()
		}
		return write(data)
	}
	var callsWG sync.WaitGroup
	active := map[string]context.CancelFunc{}
	submissions, denials := 0, 0
	rpc := func(p packet) (any, error) {
		switch p.Op {
		case "methods":
			s.mu.Lock()
			defer s.mu.Unlock()
			return s.methodsLocked(7, ref, p.Surface, p.Panel, p.Instance)
		case "call":
			switch p.Method {
			case "work.projectLinks":
				return s.projectLinks(7, ref, p.Surface, p.Instance, p.Raw)
			case pluginModelGenerate, pluginModelList, pluginModelBegin, "chat.provider", "plugin.request", "storage.get", "storage.set", "directory.list":
			default:
				return nil, errors.New("unexpected fixture method")
			}
			v, e := s.host(ctx, scope, ref.Key, ref.Hash, p.Surface, p.Instance, p.Method, []byte(p.Raw), nil)
			if e != nil {
				return nil, e
			}
			if p.Method == pluginModelGenerate {
				linked, ok := v.(Frame)
				if !ok || linked["linked"] != true || linked["id"] == "" || len(linked) != 2 {
					return nil, errors.New("expected only a linked execution ID")
				}
			}
			b, e := json.Marshal(v)
			return string(b), e
		case "cancel":
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.pending[p.Token].op.Kind != pluginModelGenerate {
				return nil, errPluginExpired
			}
			s.retireLocked(p.Token)
			denials++
			return true, nil
		case "stop":
			if stop := active[p.Token]; stop != nil {
				stop()
				return true, nil
			}
			return nil, errPluginChanged
		case "continue":
			return true, os.WriteFile(gate, nil, 0600)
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
		// A real Worker may recheck the first citation while the model is
		// waiting for the rest of its reply. Keep the transport bidirectional.
		if p.Op == "generate" {
			submissions++
			op, stop := context.WithCancel(ctx)
			active[p.Token] = stop
			callsWG.Go(func() {
				defer stop()
				result, e := s.generateModel(op, 7, p.Token, func(delta string) error {
					return write(Frame{"id": p.ID, "delta": delta})
				}, s.app.pluginModelTurn)
				if err := reply(p, result, e); err != nil {
					cancel()
				}
			})
			continue
		}
		result, e := rpc(p)
		if err = reply(p, result, e); err != nil {
			t.Fatal(err)
		}
	}
	for _, stop := range active {
		stop()
	}
	callsWG.Wait()
	if err = scanner.Err(); err != nil {
		t.Fatal(err)
	}
	if err = cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	calls, _ := os.ReadFile(filepath.Join(bin, "calls"))
	prompt, _ := os.ReadFile(filepath.Join(bin, "prompt"))
	if submissions != 12 || denials != 0 || string(calls) != strings.Repeat("call\n", submissions) || !strings.Contains(string(prompt), "通行管理") || strings.Contains(string(prompt), ".md") {
		t.Fatalf("unexpected model submissions: requests=%d denials=%d calls=%q finalProcedure=%t leakedPath=%t", submissions, denials, calls, strings.Contains(string(prompt), "通行管理"), strings.Contains(string(prompt), ".md"))
	}
}
