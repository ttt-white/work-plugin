package backend

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"ttjl/work/internal/plugins"
)

// Drive the production Work renderer, dialog, plugin loader and Go bridge.
// Only the enclosing window's MyGo transport is replaced by a test pipe.
func TestWebWorkWindow(t *testing.T) {
	if os.Getenv("WEB_WINDOW") == "" {
		t.Skip("run with pnpm test:window")
	}
	for _, engine := range []string{"chromium", "webkit"} {
		t.Run(engine, func(t *testing.T) { webWindow(t, engine) })
	}
}
func webWindow(t *testing.T, engine string) {
	if home := os.Getenv("WEB_TEST_HOME"); home != "" {
		t.Setenv("HOME", home)
		t.Setenv("USERPROFILE", home)
		t.Setenv("APPDATA", filepath.Join(home, "AppData", "Roaming"))
		t.Setenv("LOCALAPPDATA", filepath.Join(home, "AppData", "Local"))
		t.Setenv("XDG_CONFIG_HOME", filepath.Join(home, ".config"))
	}
	t.Setenv("PLAYWRIGHT_BROWSERS_PATH", os.Getenv("WEB_TEST_CACHE"))
	s := pluginTestService(t)
	archive, e := os.ReadFile(os.Getenv("WEB_ARCHIVE"))
	if e != nil {
		t.Fatal(e)
	}
	if !webRelease.available() || int64(len(archive)) != webRelease.Size || webDigest(archive) != webRelease.SHA {
		t.Fatal("Work 测试服务包与当前平台或宿主清单不一致")
	}
	target := s.webTests.offlineFiles(webRelease)[0]
	if e = os.MkdirAll(filepath.Dir(target), 0700); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(target, archive, 0600); e != nil {
		t.Fatal(e)
	}
	if e = s.webTests.provision(t.Context(), webRelease, func() bool { return true }); e != nil {
		t.Fatal(e)
	}
	r := pluginInstallSource(t, s, plugins.Source{Kind: "folder", Path: os.Getenv("WEB_PACKAGE")})
	const window = 3
	ref := pluginTestRef(s, window, r.Manifest.Key)
	scope := s.scope(window)
	_, tr, e := r.Verify(s.versions)
	if e != nil {
		t.Fatal(e)
	}
	item, e := r.Manifest.FindAsset("leftSidebar", "web")
	if e != nil {
		t.Fatal(e)
	}
	doc, e := tr.Asset(item)
	if e != nil {
		t.Fatal(e)
	}
	examples := os.Getenv("WEB_EXAMPLES")
	form, e := os.ReadFile(filepath.Join(examples, "orders.html"))
	if e != nil {
		t.Fatal(e)
	}
	bundle, e := os.ReadFile(filepath.Join(examples, "orders.json"))
	if e != nil {
		t.Fatal(e)
	}
	type webExample struct {
		Cases []struct{ URL, Mode, Script string }
	}
	var original webExample
	if json.Unmarshal(bundle, &original) != nil || len(original.Cases) != 1 {
		t.Fatal("订单用例文件无效")
	}
	var count, queries, retried atomic.Int32
	var fixed atomic.Bool
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" && r.URL.Path == "/api/orders" {
			queries.Add(1)
			q := r.URL.Query()
			target := q.Get("theme") == "dark" && q.Get("width") == "390" && q.Get("height") == "844" && q.Get("order") == "02"
			status := "已完成"
			if target {
				if fixed.Load() {
					retried.Add(1)
				} else {
					status = "待处理"
				}
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]string{"status": status})
			return
		}
		if r.Method != "GET" || r.URL.Path != "/orders" {
			w.WriteHeader(404)
			return
		}
		count.Add(1)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(form)
	}))
	defer site.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 160*time.Second)
	defer cancel()
	proc := exec.CommandContext(ctx, os.Getenv("WEB_NODE"), os.Getenv("WEB_WINDOW"))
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
	if e = enc.Encode(map[string]any{"release": r, "html": doc, "url": site.URL + "/orders", "engine": engine, "grants": s.db.Installed[ref.Key].Grants}); e != nil {
		t.Fatal(e)
	}
	type request struct{ Op, Instance, Method, Raw string }
	var instance string
	var allowed, denied int
	invoke := func(q request) (any, error) {
		if q.Op == "methods" && instance == "" {
			instance = q.Instance
			s.mu.Lock()
			defer s.mu.Unlock()
			return s.methodsLocked(window, ref, "leftSidebar", "web", instance)
		}
		if q.Op == "fix" && queries.Load() == 10 && count.Load() == 10 && !fixed.Swap(true) {
			return true, nil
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
				Private any
			}
			if json.Unmarshal([]byte(q.Raw), &a) != nil || a.Private != nil {
				return nil, errPluginChanged
			}
			s.mu.Lock()
			ticket := s.webReviews[a.Ticket]
			s.mu.Unlock()
			if ticket.form != "" || !slices.Contains([]string{"testing.assets.save", "testing.assets.import", "testing.runs.start"}, ticket.packet.Method) {
				return nil, errPluginChanged
			}
			if a.Allow {
				allowed++
			} else {
				denied++
			}
			if allowed > 5 {
				return nil, errPluginChanged
			}
			v, err = s.resolveWebReview(ctx, scope, ref, instance, "leftSidebar", q.Raw)
		} else {
			if !slices.Contains([]string{"testing.runtime.status", "testing.assets.list", "testing.assets.save", "testing.assets.import", "testing.runs.preview", "testing.runs.start", "testing.runs.get", "testing.reports.list", "testing.reports.diagnose", "testing.replay.list", "testing.replay.image"}, q.Method) {
				return nil, errors.New("unexpected window fixture operation " + q.Method)
			}
			if q.Method == "testing.assets.import" {
				var a struct{ Text string }
				var imported webExample
				if json.Unmarshal([]byte(q.Raw), &a) != nil || json.Unmarshal([]byte(a.Text), &imported) != nil || len(imported.Cases) != 1 || imported.Cases[0].URL != site.URL+"/orders" || imported.Cases[0].Mode != "script" || imported.Cases[0].Script != original.Cases[0].Script {
					return nil, errPluginChanged
				}
			}
			if q.Method == "testing.assets.save" {
				var a struct {
					Case struct{ URL, Mode, Script string }
				}
				if json.Unmarshal([]byte(q.Raw), &a) != nil || a.Case.URL != site.URL+"/orders" || a.Case.Mode != "script" || strings.TrimSpace(a.Case.Script) != strings.TrimSpace(original.Cases[0].Script) {
					return nil, errPluginChanged
				}
			}
			v, err = s.host(ctx, scope, ref.Key, ref.Hash, "leftSidebar", instance, q.Method, []byte(q.Raw), nil)
		}
		if err != nil {
			return nil, err
		}
		b, e := json.Marshal(v)
		return string(b), e
	}
	scanner := bufio.NewScanner(output)
	scanner.Buffer(nil, 2<<20)
	for scanner.Scan() {
		var q request
		if e = json.Unmarshal(scanner.Bytes(), &q); e != nil {
			t.Fatalf("invalid window request %.220s", scanner.Text())
		}
		v, err := invoke(q)
		reply := map[string]any{"result": v}
		if err != nil {
			t.Log(q.Method, err)
			reply["error"] = err.Error()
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
	if allowed != 5 || denied != 0 || count.Load() != 11 || queries.Load() != 11 || retried.Load() != 1 {
		t.Fatalf("confirmed %d, cancelled %d, requests %d", allowed, denied, count.Load())
	}
	t.Log("Work 整页与运行预览通过，取消未运行。首次两条订单通过，导入八项回归仅一项失败，修复后只复测手机深色订单 02")
}
