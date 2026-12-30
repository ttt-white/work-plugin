// Overlay-only test. All plugin grants, assets and runtime files belong to this temporary Work project.
package backend

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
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
	s := pluginTestService(t)
	ctx, cancel := context.WithTimeout(t.Context(), 150*time.Second)
	defer cancel()
	const window = 3
	r := pluginInstallSource(t, s, plugins.Source{Kind: "folder", Path: os.Getenv("TRIAL_PACKAGE")})
	ref := pluginTestRef(s, window, r.Manifest.Key)
	scope := s.scope(window)
	if len(r.Manifest.Problems) > 0 || !slices.Contains(r.Manifest.Capabilities, trialCapability) {
		t.Fatal(r.Manifest.Problems)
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
	// No global runtime or existing user sessions participate. Only reuse downloaded browser binaries.
	if e = os.MkdirAll(s.webTests.home, 0700); e != nil {
		t.Fatal(e)
	}
	if e = os.Symlink(os.Getenv("TRIAL_CACHE"), filepath.Join(s.webTests.home, "browsers")); e != nil {
		t.Fatal(e)
	}
	incoming := filepath.Join(filepath.Dir(s.webTests.bins), "incoming")
	if e = os.MkdirAll(incoming, 0700); e != nil {
		t.Fatal(e)
	}
	if e = os.Link(os.Getenv("TRIAL_ARCHIVE"), filepath.Join(incoming, webRelease.Name)); e != nil {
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
	if e = enc.Encode(map[string]any{
		"release": r, "html": doc, "engine": os.Getenv("TRIAL_ENGINE"),
		"recording": slices.Contains(webMethods, "testing.trial.setVideo"),
	}); e != nil {
		t.Fatal(e)
	}
	type request struct{ Op, Instance, Method, Raw string }
	var instance string
	var granted, confirmed int
	invoke := func(q request) (any, error) {
		if q.Op == "methods" && instance == "" {
			instance = q.Instance
			s.mu.Lock()
			defer s.mu.Unlock()
			return s.methodsLocked(window, ref, "leftSidebar", "trial", instance)
		}
		if q.Op == "grant" && slices.Contains([]string{"workspace:read", trialCapability}, q.Method) {
			s.mu.Lock()
			defer s.mu.Unlock()
			granted++
			return nil, s.grantLocked(window, ref, q.Method, ref.Project, true)
		}
		if q.Op == "detach" {
			return nil, nil
		}
		if instance == "" || instance != q.Instance || q.Op != "call" {
			return nil, errPluginChanged
		}
		var v any
		var err error
		if q.Method == "work.reviewWebTest" {
			var a struct {
				Ticket  string
				Allow   bool
				Private struct{ BaseURL, Key string }
			}
			if json.Unmarshal([]byte(q.Raw), &a) != nil {
				return nil, errPluginChanged
			}
			s.mu.Lock()
			ticket := s.webReviews[a.Ticket]
			s.mu.Unlock()
			switch ticket.packet.Method {
			case "testing.trial.setVideo":
				var choice struct{ Video string }
				if json.Unmarshal(ticket.packet.Params, &choice) != nil || choice.Video != "all" {
					return nil, errPluginChanged
				}
			case "testing.models.select":
				if a.Allow && (a.Private.Key != "local-fixture-only" || !strings.HasPrefix(a.Private.BaseURL, "http://127.0.0.1:")) {
					return nil, errPluginChanged
				}
			case "testing.runtime.ensure":
				if ticket.packet.provision != "offline" {
					return nil, errPluginChanged
				}
			case "testing.runs.start":
				if a.Allow {
					confirmed++
				}
			default:
				return nil, errors.New("unexpected approval")
			}
			v, err = s.resolveWebReview(ctx, scope, ref, instance, "leftSidebar", q.Raw)
			if _, again := s.resolveWebReview(ctx, scope, ref, instance, "leftSidebar", q.Raw); again == nil {
				t.Fatal("review accepted twice")
			}
		} else {
			if q.Method == "testing.runs.preview" {
				var args struct {
					Request struct {
						Trial   struct{ URL, Script string }
						Browser string
					}
				}
				if json.Unmarshal([]byte(q.Raw), &args) != nil || !strings.HasPrefix(args.Request.Trial.URL, "http://127.0.0.1:") || args.Request.Browser != "headless" {
					return nil, errPluginChanged
				}
			}
			v, err = s.host(ctx, scope, ref.Key, ref.Hash, "leftSidebar", instance, q.Method, []byte(q.Raw), nil)
		}
		if err != nil {
			return nil, err
		}
		b, err := json.Marshal(v)
		if strings.Contains(string(b), "local-fixture-only") {
			t.Fatal("model credential exposed")
		}
		return string(b), err
	}
	// Clean up only the disposable loopback provider created by this fixture.
	defer func() {
		if instance == "" {
			return
		}
		p := webEnvelope{Scope: webScope(ref.Key, s.db.Installed[ref.Key], scope), Frame: instance, Method: "testing.assets.list", Params: json.RawMessage("{}")}
		valid := func() bool { return true }
		data, err := s.webTests.call(t.Context(), p, valid, false)
		var lib struct {
			Revision  string
			Providers []struct{ ID string }
		}
		if err != nil || json.Unmarshal(data, &lib) != nil || len(lib.Providers) != 1 {
			return
		}
		p.Method = "testing.models.remove"
		p.Params, _ = json.Marshal(map[string]string{"revision": lib.Revision, "id": lib.Providers[0].ID})
		p.Approved = true
		if _, err = s.webTests.call(t.Context(), p, valid, false); err != nil {
			t.Error(err)
		}
	}()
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
	if granted != 2 || confirmed != 2 {
		t.Fatalf("grants %d, confirmed %d", granted, confirmed)
	}
}
