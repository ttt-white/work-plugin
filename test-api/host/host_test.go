package backend

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"ttjl/work/internal/plugins"
)

func apiWorkFixture(t *testing.T) (*PluginService, plugins.Release, PluginRef) {
	t.Helper()
	if os.Getenv("API_PACKAGE") == "" || os.Getenv("API_PROGRAM") == "" {
		t.Skip("requires isolated Work integration build")
	}
	s := pluginTestService(t)
	s.apiTests.pipe.program = os.Getenv("API_PROGRAM")
	r := pluginInstallSource(t, s, plugins.Source{Kind: "folder", Path: os.Getenv("API_PACKAGE")})
	normalizeCachedManifest(&r.Manifest)
	if r.Manifest.Key != "local.test-api" || len(r.Manifest.Problems) != 0 || r.Manifest.Execution != "sandboxed-ui" {
		t.Fatal(r.Manifest.Problems)
	}
	return s, r, pluginTestRef(s, 3, r.Manifest.Key)
}
func apiTestPermission(t *testing.T, s *PluginService, ref PluginRef, grant bool) {
	t.Helper()
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.grantLocked(3, ref, apiCapability, ref.Project, grant); e != nil {
		t.Fatal(e)
	}
}
func TestAPIWorkHost(t *testing.T) {
	s, _, ref := apiWorkFixture(t)
	scope := s.scope(3)
	const frame = "isolated-api-frame"
	const panel = "isolated-api-panel"
	for _, surface := range []string{"worker", "customEditors"} {
		if len(apiMethodsFor(surface, s.db.Installed[ref.Key])) != 0 {
			t.Fatal(surface)
		}
	}
	methods, err := s.methodsLocked(3, ref, "leftSidebar", "api", frame)
	if err != nil || !slices.Contains(methods, "testing.api.debug") {
		t.Fatal(err)
	}
	side, err := s.methodsLocked(3, ref, "panels", "api", panel)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range side {
		if strings.HasPrefix(m, "testing.") && !slices.Contains(apiPanelMethods, m) {
			t.Fatal(m)
		}
	}
	invoke := func(instance, method string, input any) (any, error) {
		raw, e := json.Marshal(input)
		if e != nil {
			t.Fatal(e)
		}
		surface := "leftSidebar"
		if instance == panel {
			surface = "panels"
		}
		return s.host(t.Context(), scope, ref.Key, ref.Hash, surface, instance, "testing."+method, raw, nil)
	}
	type M = map[string]any
	call := func(method string, body M) M {
		t.Helper()
		reply, e := invoke(frame, method, body)
		if e != nil {
			t.Fatal(method, e)
		}
		v, _ := json.Marshal(reply)
		var result M
		if json.Unmarshal(v, &result) != nil {
			t.Fatal(method)
		}
		return result
	}
	for _, m := range []string{"assets.list", "api.debug", "api.export", "runs.preview", "runs.start", "reports.list", "payload.append"} {
		if _, e := invoke(frame, m, M{}); e == nil {
			t.Fatal("no grant", m)
		}
	}
	apiTestPermission(t, s, ref, true)
	for _, m := range []string{"api.debug", "api.secret", "api.file", "api.export", "assets.list", "runs.start", "payload.append"} {
		if _, e := invoke(panel, m, M{}); e == nil {
			t.Fatal("side panel write", m)
		}
	}
	if _, e := invoke(frame, "resolveAPIReview", M{}); e == nil {
		t.Fatal("sandbox approved")
	}
	list := call("assets.list", M{})
	if list["revision"] == nil {
		t.Fatal("empty library revision")
	}
	target := filepath.Join(t.TempDir(), "export.json")
	var saves int
	s.apiTests.selectExport = func(ctx context.Context, name string) (string, error) {
		saves++
		if name != "接口测试资产" {
			t.Fatal("invalid filename")
		}
		if saves == 1 {
			return target + ".other", nil
		}
		if saves == 2 {
			apiTestPermission(t, s, ref, false)
		}
		return target, nil
	}
	out := M{"kind": "assets", "text": `{"format":"midscene-workbench-assets/1","cases":[]}`, "path": "untrusted.json"}
	if _, e := invoke(frame, "api.export", M{"kind": "report", "text": "{}"}); e == nil || saves > 0 {
		t.Fatal("invalid report can prompt")
	}
	if _, e := invoke(frame, "api.export", out); e == nil {
		t.Fatal("invalid file extension")
	}
	if _, e := invoke(frame, "api.export", out); e == nil {
		t.Fatal("revoked grant")
	}
	if _, e := os.Stat(target); !os.IsNotExist(e) {
		t.Fatal("created after revocation")
	}
	apiTestPermission(t, s, ref, true)
	if saved := call("api.export", out); saved["saved"] != true || len(saved) != 1 {
		t.Fatal("file result")
	}
	if f, e := os.ReadFile(target); e != nil || string(f) != out["text"] {
		t.Fatal("invalid export contents")
	}
	var hits atomic.Int32
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-type", "application/json")
		w.Write([]byte("{\"data\":{\"state\":\"approved-marker\"}}"))
	}))
	defer site.Close()
	spec := M{"text": "{\"openapi\":\"3.0.3\",\"info\":{\"title\":\"订单\",\"version\":\"1\",\"description\":\"" + strings.Repeat("测", 256000) + "\"},\"servers\":[{\"url\":\"" + site.URL + "\"}],\"paths\":{\"/orders\":{\"get\":{\"summary\":\"订单\",\"responses\":{\"200\":{\"description\":\"OK\"}}}}}}"}
	if _, e := invoke(frame, "api.document", spec); e == nil {
		t.Fatal("expected Work's envelope limit")
	}
	appendAll := func() M {
		data, _ := json.Marshal(spec)
		id := ""
		for start := 0; start < len(data); start += 84 << 10 {
			chunk := data[start:min(start+(84<<10), len(data))]
			part := M{"id": id, "method": "testing.api.document", "total": len(data), "offset": start, "chunk": chunk}
			id = call("payload.append", part)["id"].(string)
		}
		return M{"payloadId": id}
	}
	buffered := appendAll()
	if _, e := invoke(frame, "api.import", buffered); e == nil {
		t.Fatal("reused across methods")
	}
	doc := call("api.document", buffered)
	if doc["title"] != "订单" {
		t.Fatal("document data changed")
	}
	if _, e := invoke(frame, "api.document", buffered); e == nil {
		t.Fatal("buffer twice")
	}
	op := doc["operations"].([]any)[0].(M)
	debug := M{"debug": M{"id": "temporary-debug-id", "case": M{"name": "订单", "mode": "api", "api": op["request"], "url": site.URL + "/orders"}, "environmentID": "original"}}
	resolve := func(ticket string, approved bool) (string, error) {
		return s.resolveAPIReview(t.Context(), 3, frame, ticket, "", approved)
	}
	review := call("api.debug", debug)
	if !strings.Contains(review["detail"].(string), site.URL) || hits.Load() != 0 {
		t.Fatal("sent before review")
	}
	ticket := review["ticket"].(string)
	if _, e := resolve(ticket, false); e == nil {
		t.Fatal("cancel")
	}
	if _, e := resolve(ticket, true); e == nil || hits.Load() != 0 {
		t.Fatal("canceled ticket reused")
	}
	hidden := call("api.debug", debug)["ticket"].(string)
	buffered = appendAll()
	s.mu.Lock()
	s.invalidateDesktopLocked(frame, s.frames[frame])
	s.mu.Unlock()
	if _, e := resolve(hidden, true); e == nil {
		t.Fatal("hidden ticket")
	}
	if _, e := invoke(frame, "api.document", buffered); e == nil {
		t.Fatal("hidden buffer")
	}
	rejected := call("api.debug", debug)["ticket"].(string)
	apiTestPermission(t, s, ref, false)
	if _, e := resolve(rejected, true); e == nil || hits.Load() != 0 {
		t.Fatal("revoked ticket")
	}
	apiTestPermission(t, s, ref, true)
	ticket = call("api.debug", debug)["ticket"].(string)
	result, e := resolve(ticket, true)
	if e != nil {
		t.Fatal(e)
	}
	if _, e := resolve(ticket, true); e == nil {
		t.Fatal("second submission")
	}
	var job M
	if json.Unmarshal([]byte(result), &job) != nil || job["jobId"] == nil {
		t.Fatal("missing job")
	}
	for i := 0; i < 80; i++ {
		answer := call("jobs.get", job)
		if answer["status"] == "done" {
			if !strings.Contains(answer["result"].(M)["body"].(string), "approved-marker") {
				t.Fatal("debug missing")
			}
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if hits.Load() != 1 || call("reports.list", M{})["total"] != float64(0) {
		t.Fatalf("wrong count %d or persisted debug", hits.Load())
	}
	t.Log("Work current project grant, restricted sidebar, chunking, hidden page, revocation, one-shot review and private debug passed")
}

// Both windows use the same install, in different project directories. The
// first batch outlives its page but must still be stopped when access ends.
func TestAPIWorkHostProjects(t *testing.T) {
	s, _, first := apiWorkFixture(t)
	p := s.app.Projects
	p.Mu.Lock()
	p.WindowPaths = map[int]string{4: p.Paths[1]}
	p.Mu.Unlock()
	second := pluginTestRef(s, 4, first.Key)
	if first.Project == second.Project || first.Identity == second.Identity {
		t.Fatal("separate project fixtures required")
	}
	apiTestPermission(t, s, first, true)
	s.mu.Lock()
	err := s.grantLocked(4, second, apiCapability, second.Project, true)
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	type M = map[string]any
	type page struct {
		win   int
		ref   PluginRef
		frame string
	}
	a := page{3, first, "api-project-first-window"}
	b := page{4, second, "api-project-second-window"}
	open := func(x page) {
		s.mu.Lock()
		defer s.mu.Unlock()
		if _, e := s.methodsLocked(x.win, x.ref, "leftSidebar", "api", x.frame); e != nil {
			t.Fatal(e)
		}
	}
	open(a)
	open(b)
	call := func(x page, op string, body M) M {
		t.Helper()
		raw, _ := json.Marshal(body)
		data, e := s.host(t.Context(), s.scope(x.win), x.ref.Key, x.ref.Hash, "leftSidebar", x.frame, "testing."+op, raw, nil)
		if e != nil {
			t.Fatal(op, e)
		}
		buf, _ := json.Marshal(data)
		var result M
		if json.Unmarshal(buf, &result) != nil {
			t.Fatalf("bad result for %s", op)
		}
		if ticket, ok := result["ticket"].(string); ok {
			if _, err := s.resolveAPIReview(t.Context(), 7, x.frame, ticket, "", true); err == nil {
				t.Fatal("wrong window approved")
			}
			answer, e := s.resolveAPIReview(t.Context(), x.win, x.frame, ticket, "", true)
			if e != nil {
				t.Fatal(op, e)
			}
			result = nil
			if json.Unmarshal([]byte(answer), &result) != nil {
				t.Fatal("missing approved result")
			}
		}
		return result
	}
	started := make(chan string, 2)
	stopped := make(chan string, 2)
	complete := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- r.URL.Path
		select {
		case <-r.Context().Done():
			stopped <- r.URL.Path
		case <-complete:
			w.Write([]byte("{}"))
		}
	}))
	defer srv.Close()
	defer func() {
		select {
		case <-complete:
		default:
			close(complete)
		}
	}()
	run := func(x page, route string) M {
		lib := call(x, "assets.list", M{})
		if len(lib["cases"].([]any)) != 0 {
			t.Fatal("other project's rows")
		}
		value := M{"name": "同名订单", "mode": "api", "url": srv.URL + route, "api": M{"method": "GET", "auth": "none", "timeoutMs": 30000, "params": []any{}, "assertions": []M{{"kind": "status", "value": "200"}}}}
		item := call(x, "assets.save", M{"revision": lib["revision"], "case": value})
		plan := call(x, "runs.preview", M{"request": M{"browser": "api", "workers": 1, "caseIDs": []any{item["id"]}}})
		out := call(x, "runs.start", M{"requestId": "request-" + x.frame, "previewId": plan["previewId"]})
		select {
		case path := <-started:
			if path != route {
				t.Fatal(path)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("request did not start")
		}
		return out
	}
	id := run(a, "/first")
	other := run(b, "/second")
	s.closeWindow(3)
	select {
	case <-stopped:
		t.Fatal("closing a page stopped a formal run")
	case <-time.After(100 * time.Millisecond):
	}
	// Revocation from a reopened settings window after the editor was detached.
	apiTestPermission(t, s, first, false)
	select {
	case path := <-stopped:
		if path != "/first" {
			t.Fatal("revoked another project", path)
		}
	case <-time.After(4 * time.Second):
		t.Fatal("background batch did not stop after revocation")
	}
	close(complete)
	for range 100 {
		if call(b, "runs.get", other)["status"] == "passed" {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if call(b, "runs.get", other)["status"] != "passed" {
		t.Fatal("unrelated project interrupted")
	}
	if call(b, "reports.list", M{})["total"] != float64(1) {
		t.Fatal("other project history exposed")
	}
	apiTestPermission(t, s, first, true)
	open(a)
	if call(a, "reports.list", M{})["total"] != float64(1) || call(a, "runs.get", id)["status"] == "running" {
		t.Fatal("history missing after reauthorization")
	}
	t.Log("isolated windows, window-bound reviews and background cancellation passed")
}
