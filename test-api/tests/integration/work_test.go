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

func TestAPIPluginInstall(t *testing.T) {
	s := pluginTestService(t)
	root := t.TempDir()
	if err := os.CopyFS(root, os.DirFS(os.Getenv("API_PACKAGE"))); err != nil {
		t.Fatal(err)
	}
	src := plugins.Source{Kind: "folder", Path: root}
	r := pluginInstallSource(t, s, src)
	m := r.Manifest
	if m.Key != "local.test-api" || len(m.Problems) > 0 || m.Execution != "sandboxed-ui" || m.Main != "" || len(m.Tasks) != 1 {
		t.Fatalf("unexpected manifest %s: %v", m.Key, m.Problems)
	}
	if !m.HasCover || len(m.Images) != 3 {
		t.Fatal("missing plugin gallery")
	}
	ref := pluginTestRef(s, 1, m.Key)
	tr, e := plugins.ReadTree(root, false)
	if e != nil {
		t.Fatal(e)
	}
	for _, kind := range []string{"panels", "leftSidebar"} {
		item, e := m.FindAsset(kind, "api")
		if e != nil {
			t.Fatal(e)
		}
		if kind == "panels" && item.Icon != "test-api" {
			t.Fatal("incorrect icon", item.Icon)
		}
		doc, e := tr.Asset(item)
		if e != nil || !strings.Contains(doc, "<style>") || !strings.Contains(doc, "<script>") || strings.Contains(doc, "<script src=") {
			t.Fatal(kind, e)
		}
		methods, e := s.methodsLocked(1, ref, kind, "api", "test-api-"+kind)
		if e != nil || slices.Contains(methods, "storage.set") || slices.Contains(methods, "plugin.request") {
			t.Fatal(kind, methods, e)
		}
		t.Logf("%s · %d bytes, testing.runs.preview available = %v", kind, len(doc), slices.Contains(methods, "testing.runs.preview"))
	}
	scope := s.scope(1)
	if len(scope.identity) > 99 || scope.identity == "" {
		t.Fatalf("unusable project key length: %d", len(scope.identity))
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "leftSidebar", "test-api-leftSidebar", "testing.api.debug", []byte("{}"), nil); e == nil {
		t.Fatal("unexpected business operation without approval")
	}
	for _, feature := range []string{"panels", "leftSidebar"} {
		if e = s.setFeatureEnabledLocked(m.Key, m.Hash, feature, "api", false); e != nil {
			t.Fatal(e)
		}
		if _, e = s.methodsLocked(1, ref, feature, "api", "test-api-"+feature); e == nil {
			t.Fatal("disabled surface returned methods")
		}
		if e = s.setFeatureEnabledLocked(m.Key, m.Hash, feature, "api", true); e != nil {
			t.Fatal(e)
		}
	}
	for _, command := range []string{"review"} {
		if e = s.setFeatureEnabledLocked(m.Key, m.Hash, "chat", command, false); e != nil {
			t.Fatal(e)
		}
	}
	if e = s.manageLocked(m.Key, m.Hash, "disable"); e != nil {
		t.Fatal(e)
	}
	if _, e = s.host(t.Context(), scope, m.Key, m.Hash, "panels", "test-api-panels", "testing.reports.list", []byte("{}"), nil); e == nil {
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
