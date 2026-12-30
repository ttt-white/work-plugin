package backend

import (
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"ttjl/work/internal/plugins"
)

func TestTrialPluginInstall(t *testing.T) {
	s := pluginTestService(t)
	root := t.TempDir()
	if err := os.CopyFS(root, os.DirFS(os.Getenv("TRIAL_PACKAGE"))); err != nil {
		t.Fatal(err)
	}
	src := plugins.Source{Kind: "folder", Path: root}
	r := pluginInstallSource(t, s, src)
	m := r.Manifest
	if m.Key != "local.test-trial" || len(m.Problems) > 0 || m.Execution != "sandboxed-ui" || m.Main != "" || len(m.Tasks) != 2 || !m.HasCover || len(m.Images) != 3 {
		t.Fatalf("unexpected manifest %s: %v", m.Key, m.Problems)
	}
	ref := pluginTestRef(s, 1, m.Key)
	if e := s.grantLocked(1, ref, "workspace:read", ref.Project, true); e != nil {
		t.Fatal(e)
	}
	tr, e := plugins.ReadTree(root, false)
	if e != nil {
		t.Fatal(e)
	}
	frames := map[string]any{}
	for _, kind := range []string{"panels", "leftSidebar"} {
		item, e := m.FindAsset(kind, "trial")
		if e != nil {
			t.Fatal(e)
		}
		if item.Icon != "test-trial" {
			t.Fatalf("%s icon = %q", kind, item.Icon)
		}
		doc, e := tr.Asset(item)
		if e != nil || !strings.Contains(doc, "<style>") || !strings.Contains(doc, "<script>") || strings.Contains(doc, "<script src=") {
			t.Fatal(kind, e)
		}
		methods, e := s.methodsLocked(1, ref, kind, "trial", "test-trial-"+kind)
		if e != nil || !slices.Contains(methods, "storage.set") || !slices.Contains(methods, "workspace.readContext") {
			t.Fatal(kind, methods, e)
		}
		if slices.Contains(methods, "testing.runs.preview") != (kind == "leftSidebar") || !slices.Contains(methods, "testing.trial.status") {
			t.Fatalf("missing trial access or wrong surface %s", kind)
		}
		canSetVideo := kind == "leftSidebar" && slices.Contains(webMethods, "testing.trial.setVideo")
		if slices.Contains(methods, "testing.trial.setVideo") != canSetVideo || slices.Contains(methods, "testing.assets.settings") {
			t.Fatalf("unexpected recording settings access on %s", kind)
		}
		view := "page"
		if kind == "panels" {
			view = "panel"
		}
		frames[view] = map[string]any{"body": doc, "methods": methods, "nonce": "test-trial-" + kind}
		t.Logf("%s · %d bytes, testing.runs.preview available = %v", kind, len(doc), slices.Contains(methods, "testing.runs.preview"))
	}
	scope := s.scope(1)
	if len(scope.identity) > 99 || scope.identity == "" {
		t.Fatalf("unusable project key length: %d", len(scope.identity))
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "leftSidebar", "test-trial-leftSidebar", "workspace.readContext", nil, nil); e != nil {
		t.Fatal(e)
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "leftSidebar", "test-trial-leftSidebar", "storage.set", []byte("{\"key\":\"trial.v1.temporary\",\"value\":\"draft\"}"), nil); e != nil {
		t.Fatal(e)
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "panels", "test-trial-panels", "storage.get", []byte("{\"key\":\"trial.v1.temporary\"}"), nil); e != nil {
		t.Fatal(e)
	}
	// Feed the real installed iframe assets and the actual allowed method list to
	// a WebKit host. Only private storage and project reads are needed here.
	cmd := exec.CommandContext(t.Context(), os.Getenv("TRIAL_NODE"), os.Getenv("TRIAL_FRAME"))
	cmd.Stderr = os.Stderr
	writer, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	reader, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err = cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer writer.Close()
	dec, enc := json.NewDecoder(reader), json.NewEncoder(writer)
	if err = enc.Encode(map[string]any{"frames": frames}); err != nil {
		t.Fatal(err)
	}
	for {
		var req struct {
			ID              int
			Surface, Method string
			Params          json.RawMessage
		}
		if err = dec.Decode(&req); err == io.EOF {
			break
		} else if err != nil {
			t.Fatal(err)
		}
		surface := map[string]string{"page": "leftSidebar", "panel": "panels"}[req.Surface]
		if surface == "" || !slices.Contains([]string{"testing.trial.status", "events.subscribe", "workspace.readContext", "storage.get", "storage.set", "storage.keys"}, req.Method) {
			t.Fatal("unexpected test operation", req.Method)
		}
		value, callErr := s.host(t.Context(), scope, m.Key, m.Hash, surface, "test-trial-"+surface, req.Method, req.Params, nil)
		msg := ""
		if callErr != nil {
			msg = callErr.Error()
		}
		if err = enc.Encode(map[string]any{"id": req.ID, "result": value, "error": msg}); err != nil {
			t.Fatal(err)
		}
	}
	if err = cmd.Wait(); err != nil {
		t.Fatal(err)
	}
	for _, command := range []string{"draft", "diagnose"} {
		if e = s.setFeatureEnabledLocked(m.Key, m.Hash, "chat", command, false); e != nil {
			t.Fatal(e)
		}
	}
	for _, off := range []string{"panels", "leftSidebar"} {
		on := "leftSidebar"
		if off == on {
			on = "panels"
		}
		if err := s.setFeatureEnabledLocked(m.Key, m.Hash, off, "trial", false); err != nil {
			t.Fatal(err)
		}
		if _, err := s.methodsLocked(1, ref, off, "trial", "disabled-"+off); err == nil {
			t.Fatal("disabled surface opened", off)
		}
		instance := "remaining-" + on
		if _, err := s.methodsLocked(1, ref, on, "trial", instance); err != nil {
			t.Fatal(err)
		}
		value, err := s.host(t.Context(), scope, m.Key, m.Hash, on, instance, "storage.get", []byte("{\"key\":\"trial.v1.temporary\"}"), nil)
		b, _ := json.Marshal(value)
		if err != nil || !strings.Contains(string(b), "draft") {
			t.Fatal("remaining surface lost its draft", on, err)
		}
		if err := s.setFeatureEnabledLocked(m.Key, m.Hash, off, "trial", true); err != nil {
			t.Fatal(err)
		}
	}
	if e = s.manageLocked(m.Key, m.Hash, "disable"); e != nil {
		t.Fatal(e)
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "panels", "test-trial-panels", "storage.get", []byte("{\"key\":\"trial.v1.temporary\"}"), nil); e == nil {
		t.Fatal("old panel remained usable")
	}
	if e = s.manageLocked(m.Key, m.Hash, "enable"); e != nil {
		t.Fatal(e)
	}
	file := filepath.Join(root, "work-plugin.json")
	var manifest map[string]any
	old := tr.Files["work-plugin.json"]
	if err := json.Unmarshal(old, &manifest); err != nil {
		t.Fatal(err)
	}
	manifest["version"] = "0.99.99"
	b, _ := json.Marshal(manifest)
	if e = os.WriteFile(file, b, 0600); e != nil {
		t.Fatal(e)
	}
	update := pluginInstallSource(t, s, src)
	if update.Manifest.Hash == m.Hash {
		t.Fatal("update not applied")
	}
	if e = s.manageLocked(m.Key, update.Manifest.Hash, "rollback"); e != nil {
		t.Fatal(e)
	}
	if hash := s.db.Installed[m.Key].Current.Manifest.Hash; hash != m.Hash {
		t.Fatal("rollback failed")
	}
	if e = s.manageLocked(m.Key, m.Hash, "uninstall"); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(file, old, 0600); e != nil {
		t.Fatal(e)
	}
	if again := pluginInstallSource(t, s, src); again.Manifest.Hash != m.Hash {
		t.Fatal("reinstalled package differs")
	}
	t.Log("isolated Work install, page and sidebar, toggles, update, rollback and reinstall passed")
}
