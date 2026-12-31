// A normal Work installation in a temporary project. Only the test transport
// and the two loopback model providers are substituted.
package backend

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"ttjl/work/internal/plugins"
)

func TestTrialWorkWindow(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 150*time.Second)
	defer cancel()
	const window = 3
	home := t.TempDir()
	for _, key := range []string{"HOME", "USERPROFILE", "CODEX_HOME", "PI_CODING_AGENT_DIR"} {
		t.Setenv(key, home)
	}
	t.Setenv("PATH", os.Getenv("TRIAL_BIN")+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("PLAYWRIGHT_BROWSERS_PATH", os.Getenv("TRIAL_CACHE"))
	s := pluginTestService(t)
	workModels := os.Getenv("TRIAL_WORK_MODELS") != ""
	if workModels {
		s.app.Models.Models = []Model{
			{Agent: "pi", Value: "minimax-cn/MiniMax-M4", Label: "MiniMax-M4 · MiniMax (China)", Efforts: []string{"low", "medium", "high", "xhigh", "max"}},
			{Agent: "pi", Value: "minimax-cn/MiniMax-M3.1-Flash", Label: "MiniMax-M3.1-Flash · MiniMax (China)", Efforts: []string{"low", "medium", "high", "xhigh", "max"}},
			{Agent: "codex", Value: "gpt-5", Label: "GPT-5", Efforts: []string{"low", "high"}},
			{Agent: "codex", Value: "gpt-5-text", TextOnly: true}, {Agent: "pi", Value: "local/other"},
		}
	}
	r := pluginInstallSource(t, s, plugins.Source{Kind: "folder", Path: os.Getenv("TRIAL_PACKAGE")})
	ref := pluginTestRef(s, window, r.Manifest.Key)
	scope := s.scope(window)
	if len(r.Manifest.Problems) > 0 || slices.Contains(r.Manifest.Capabilities, "testing:trial") || r.Manifest.Execution != "trusted-worker" {
		t.Fatal(r.Manifest.Problems)
	}
	out := filepath.Join(t.TempDir(), "exports")
	if err := os.Mkdir(out, 0700); err != nil {
		t.Fatal(err)
	}
	if added, err := s.addDirectoriesLocked(s.db.Installed[ref.Key], []string{out}); err != nil || !added {
		t.Fatal(err)
	}
	_, tr, e := r.Verify(s.versions)
	if e != nil {
		t.Fatal(e)
	}
	item, e := r.Manifest.FindAsset("leftSidebar", "trial")
	if e != nil {
		t.Fatal(e)
	}
	doc, e := tr.Asset(item)
	if e != nil {
		t.Fatal(e)
	}
	proc := exec.CommandContext(ctx, os.Getenv("TRIAL_NODE"), os.Getenv("TRIAL_WINDOW"))
	proc.Dir = "../.."
	proc.Stderr = os.Stderr
	input, e := proc.StdinPipe()
	if e != nil {
		t.Fatal(e)
	}
	defer input.Close()
	output, e := proc.StdoutPipe()
	if e != nil {
		t.Fatal(e)
	}
	if e = proc.Start(); e != nil {
		t.Fatal(e)
	}
	enc := json.NewEncoder(input)
	if e = enc.Encode(map[string]any{"catalog": s.app.Models.Models, "workModels": workModels, "release": r, "html": doc, "engine": os.Getenv("TRIAL_ENGINE"), "grants": s.db.Installed[ref.Key].Grants}); e != nil {
		t.Fatal(e)
	}
	type request struct{ Op, Instance, Method, Raw string }
	var instance, origin string
	calls := map[string]int{}
	invoke := func(q request) (any, error) {
		switch q.Op {
		case "origin":
			if instance != "" || origin != "" || !strings.HasPrefix(q.Raw, "http://127.0.0.1:") {
				return nil, errPluginChanged
			}
			origin = q.Raw
			t.Setenv("TRIAL_ORIGIN", origin)
			return true, nil
		case "methods":
			if instance != "" || origin == "" {
				return nil, errPluginChanged
			}
			instance = q.Instance
			if e := s.startWorker(ctx, window, ref, "", nil); e != nil {
				return nil, e
			}
			s.mu.Lock()
			defer s.mu.Unlock()
			return s.methodsLocked(window, ref, "leftSidebar", "trial", instance)
		case "detach":
			return nil, nil
		}
		if instance == "" || instance != q.Instance || q.Op != "call" || strings.HasPrefix(q.Method, "testing.") {
			return nil, errPluginChanged
		}
		if q.Method == "plugin.request" {
			var p struct {
				Name  string
				Input struct {
					BaseURL, Key string
					Request      struct {
						Trial   struct{ URL, Script string }
						Browser string
					}
				}
			}
			if json.Unmarshal([]byte(q.Raw), &p) != nil || !strings.HasPrefix(p.Name, "trial.") {
				return nil, errPluginChanged
			}
			calls[p.Name]++
			switch p.Name {
			case "trial.models.custom":
				if p.Input.BaseURL != origin+"/v1" || p.Input.Key != "local-fixture-only" {
					return nil, errPluginChanged
				}
			case "trial.runs.preview":
				if p.Input.Request.Trial.URL != origin+"/" || p.Input.Request.Browser != "headless" {
					return nil, errPluginChanged
				}
			case "trial.runs.start":
				if calls[p.Name] > 2 {
					return nil, errPluginChanged
				}
			}
		}
		v, err := s.host(ctx, scope, ref.Key, ref.Hash, "leftSidebar", instance, q.Method, []byte(q.Raw), nil)
		if err != nil {
			return nil, err
		}
		b, err := json.Marshal(v)
		if strings.Contains(string(b), "local-fixture-only") {
			t.Fatal("model credential exposed")
		}
		return string(b), err
	}
	scanner := bufio.NewScanner(output)
	scanner.Buffer(nil, 2<<20)
	for scanner.Scan() {
		var q request
		if e = json.Unmarshal(scanner.Bytes(), &q); e != nil {
			t.Fatal(e)
		}
		v, err := invoke(q)
		reply := map[string]any{"result": v}
		if err != nil {
			reply["error"] = err.Error()
			t.Log(q.Method, err)
		}
		if e = enc.Encode(reply); e != nil {
			t.Fatal(e)
		}
	}
	if e = scanner.Err(); e != nil {
		t.Fatal(e)
	}
	if e = proc.Wait(); e != nil {
		t.Fatal(e)
	}
	if calls["trial.runs.preview"] != 3 || calls["trial.runs.start"] != 2 || calls["trial.video.read"] < 3 || calls["trial.video.export"] != 1 || calls["trial.assets.export"] != 1 {
		t.Fatal(calls)
	}
	for _, pattern := range []string{"*.webm", "*.spec.ts"} {
		files, err := filepath.Glob(filepath.Join(out, pattern))
		if err != nil || len(files) != 1 {
			t.Fatal(pattern, err)
		}
		data, err := os.ReadFile(files[0])
		if err != nil || len(data) < 64 {
			t.Fatal("empty export", pattern, err)
		}
		if pattern == "*.webm" && string(data[:4]) != "\x1a\x45\xdf\xa3" {
			t.Fatal("expected WebM")
		}
		if pattern == "*.spec.ts" && !strings.Contains(string(data), "准备周报") {
			t.Fatal("wrong script")
		}
	}
}
