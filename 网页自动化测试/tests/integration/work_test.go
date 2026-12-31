package backend

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"ttjl/work/internal/plugins"
)

func TestWebPluginInstall(t *testing.T) {
	s := pluginTestService(t)
	root := t.TempDir()
	if err := os.CopyFS(root, os.DirFS(os.Getenv("WEB_PACKAGE"))); err != nil {
		t.Fatal(err)
	}
	src := plugins.Source{Kind: "folder", Path: root}
	r := pluginInstallSource(t, s, src)
	m := r.Manifest
	if m.Key != "local.test-web" || len(m.Problems) > 0 || m.Execution != "sandboxed-ui" || m.Main != "" || len(m.Tasks) != 1 || !m.HasCover || len(m.Images) != 4 {
		t.Fatalf("unexpected manifest %s: %v", m.Key, m.Problems)
	}
	ref := pluginTestRef(s, 1, m.Key)
	tr, e := plugins.ReadTree(root, false)
	if e != nil {
		t.Fatal(e)
	}
	for _, kind := range []string{"panels", "leftSidebar"} {
		item, e := m.FindAsset(kind, "web")
		if e != nil {
			t.Fatal(e)
		}
		doc, e := tr.Asset(item)
		if e != nil || !strings.Contains(doc, "<style>") || !strings.Contains(doc, "<script>") || strings.Contains(doc, "<script src=") {
			t.Fatal(kind, e)
		}
		methods, e := s.methodsLocked(1, ref, kind, "web", "test-web-"+kind)
		if e != nil || !slices.Contains(methods, "storage.set") || !slices.Contains(methods, "workspace.readContext") {
			t.Fatal(kind, methods, e)
		}
		if item.Icon != "test-web" || slices.Contains(methods, "plugin.request") {
			t.Fatalf("unexpected icon or Worker on %s: %q", kind, item.Icon)
		}
		for _, method := range []string{"testing.reports.list", "testing.runs.get", "testing.runs.stop"} {
			if !slices.Contains(methods, method) {
				t.Fatalf("%s missing %s", kind, method)
			}
		}
		for _, method := range []string{"testing.assets.list", "testing.assets.save", "testing.capture.start", "testing.runtime.status", "testing.runs.preview", "testing.runs.start"} {
			if slices.Contains(methods, method) != (kind == "leftSidebar") {
				t.Fatalf("unexpected access to %s on %s", method, kind)
			}
		}
		t.Logf("%s · %d bytes, testing.runs.preview available = %v", kind, len(doc), slices.Contains(methods, "testing.runs.preview"))
	}
	scope := s.scope(1)
	if len(scope.identity) > 99 || scope.identity == "" {
		t.Fatalf("unusable project key length: %d", len(scope.identity))
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "leftSidebar", "test-web-leftSidebar", "workspace.readContext", nil, nil); e != nil {
		t.Fatal(e)
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "leftSidebar", "test-web-leftSidebar", "storage.set", []byte("{\"key\":\"web.v1.temporary\",\"value\":\"draft\"}"), nil); e != nil {
		t.Fatal(e)
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "panels", "test-web-panels", "storage.get", []byte("{\"key\":\"web.v1.temporary\"}"), nil); e != nil {
		t.Fatal(e)
	}
	for _, command := range []string{"web-draft"} {
		if e = s.setFeatureEnabledLocked(m.Key, m.Hash, "chat", command, false); e != nil {
			t.Fatal(e)
		}
	}
	for _, off := range []string{"panels", "leftSidebar"} {
		on := "leftSidebar"
		if off == on {
			on = "panels"
		}
		if e = s.setFeatureEnabledLocked(m.Key, m.Hash, off, "web", false); e != nil {
			t.Fatal(e)
		}
		if _, err := s.methodsLocked(1, ref, off, "web", "disabled-"+off); err == nil {
			t.Fatal("disabled view opened", off)
		}
		instance := "remaining-" + on
		if _, err := s.methodsLocked(1, ref, on, "web", instance); err != nil {
			t.Fatal(err)
		}
		value, err := s.host(t.Context(), scope, m.Key, m.Hash, on, instance, "storage.get", []byte(`{"key":"web.v1.temporary"}`), nil)
		b, _ := json.Marshal(value)
		if err != nil || !strings.Contains(string(b), "draft") {
			t.Fatal("remaining view lost its draft", on, err)
		}
		if e = s.setFeatureEnabledLocked(m.Key, m.Hash, off, "web", true); e != nil {
			t.Fatal(e)
		}
	}
	if e = s.manageLocked(m.Key, m.Hash, "disable"); e != nil {
		t.Fatal(e)
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "panels", "test-web-panels", "storage.get", []byte("{\"key\":\"web.v1.temporary\"}"), nil); e == nil {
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
