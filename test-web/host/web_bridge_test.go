package backend

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"ttjl/work/internal/plugins"
)

type webMap = map[string]any

func webRaw(t *testing.T, v any) json.RawMessage {
	t.Helper()
	b, e := json.Marshal(v)
	if e != nil {
		t.Fatal(e)
	}
	return b
}
func webObject(t *testing.T, v any) webMap {
	t.Helper()
	var m webMap
	if e := json.Unmarshal(webRaw(t, v), &m); e != nil {
		t.Fatal(e)
	}
	return m
}
func TestWebTestingEndToEnd(t *testing.T) {
	ctx := t.Context()
	s := pluginTestService(t)
	s.webTests.bins = os.Getenv("WEB_BINS")
	// An incomplete newer version must never be chosen over the pinned good version.
	s.webTests.pins = append([]string{strings.Repeat("0", 64)}, s.webTests.pins...)
	start := t.TempDir()
	if err := os.CopyFS(start, os.DirFS(os.Getenv("WEB_PACKAGE"))); err != nil {
		t.Fatal(err)
	}
	r := pluginInstallSource(t, s, plugins.Source{Kind: "folder", Path: start})
	if len(r.Manifest.Problems) > 0 || r.Manifest.Key != "local.test-web" {
		t.Fatal(r.Manifest.Problems)
	}
	const window = 3
	const page = "web-page-test-1"
	const side = "web-side-test-1"
	ref := pluginTestRef(s, window, r.Manifest.Key)
	scope := s.scope(window)
	methods, err := s.methodsLocked(window, ref, "leftSidebar", "web", page)
	if err != nil {
		t.Fatal(err)
	}
	panel, err := s.methodsLocked(window, ref, "panels", "web", side)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(methods, "testing.runs.preview") || !slices.Contains(methods, "testing.assets.save") || slices.Contains(methods, "work.reviewWebTest") || slices.Contains(methods, "internal.tick") {
		t.Fatal(methods)
	}
	for _, m := range panel {
		if strings.HasPrefix(m, "testing.") && !slices.Contains([]string{"testing.runs.get", "testing.runs.stop", "testing.reports.list"}, m) {
			t.Fatal(panel)
		}
	}
	api := func(method string, p any) (any, error) {
		return s.host(ctx, scope, ref.Key, ref.Hash, "leftSidebar", page, method, webRaw(t, p), nil)
	}
	call := func(method string, p any) webMap {
		t.Helper()
		v, e := api(method, p)
		if e != nil {
			t.Fatalf("%s failed %v", method, e)
		}
		return webObject(t, v)
	}
	resolve := func(instance, id string, allow bool) (any, error) {
		return s.resolveWebReview(ctx, scope, ref, instance, "leftSidebar", string(webRaw(t, webMap{"ticket": id, "allow": allow})))
	}
	confirm := func(response webMap) webMap {
		t.Helper()
		ticket, _ := response["webTicket"].(string)
		if ticket == "" {
			t.Fatal("missing native review")
		}
		out, e := resolve(page, ticket, true)
		if e != nil {
			t.Fatal(e)
		}
		if _, e := resolve(page, ticket, true); e == nil {
			t.Fatal("used review was accepted twice")
		}
		return webObject(t, out)
	}
	if _, e := api("testing.assets.list", webMap{}); e == nil || s.webTests.cmd != nil {
		t.Fatal("service started without grant")
	}
	if err := s.grantLocked(window, ref, webTestingCapability, ref.Project, true); err != nil {
		t.Fatal(err)
	}
	if _, e := api("testing.drafts.importSelection", webMap{}); e == nil {
		t.Fatal("selection read without grant")
	}
	if err := s.grantLocked(window, ref, "chat:read", ref.Project, true); err != nil {
		t.Fatal(err)
	}
	if ok, e := api("testing.drafts.importSelection", webMap{}); e != nil || ok != true {
		t.Fatal(e)
	}
	if _, e := s.host(ctx, scope, ref.Key, ref.Hash, "panels", side, "testing.assets.save", []byte("{}"), nil); e == nil {
		t.Fatal("sidebar wrote assets")
	}
	// Link only the browser cache in the disposable fixture. The runtime itself
	// contains no symlinks and no dependencies on a development checkout.
	cache := os.Getenv("WEB_TEST_CACHE")
	if cache == "" {
		t.Fatal("missing isolated browser cache fixture")
	}
	if e := os.MkdirAll(s.webTests.home, 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.Symlink(cache, filepath.Join(s.webTests.home, "browsers")); e != nil {
		t.Fatal(e)
	}
	state := call("testing.assets.list", webMap{})
	if state["revision"] == nil {
		t.Fatal(state)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, "<title>Local Work</title><main>ready</main>")
	}))
	defer server.Close()
	params := webMap{"case": webMap{"name": "本机表单", "url": server.URL, "mode": "script", "script": "await expect(page).toHaveTitle('Local Work')"}, "revision": state["revision"], "Approved": true}
	first := call("testing.assets.save", params)
	ticket := first["webTicket"].(string)
	if _, e := api("work.reviewWebTest", webMap{"ticket": ticket, "allow": true}); e == nil {
		t.Fatal("private method exposed")
	}
	if _, e := resolve(side, ticket, true); e == nil {
		t.Fatal("other frame accepted ticket")
	}
	if _, e := resolve(page, ticket, false); e == nil {
		t.Fatal("denial accepted")
	}
	saved := confirm(call("testing.assets.save", params))
	if saved["id"] == nil {
		t.Fatal(saved)
	}
	pv := call("testing.runs.preview", webMap{"request": webMap{"browser": "headless", "workers": 1, "caseIDs": []any{saved["id"]}}})
	request := webMap{"previewId": pv["previewId"], "requestId": rand.Text()}
	review := call("testing.runs.start", request)
	if !strings.Contains(string(webRaw(t, review)), "toHaveTitle") {
		t.Fatal("actual code was not reviewed")
	}
	started := confirm(review)
	if call("testing.runs.start", request)["runId"] != started["runId"] {
		t.Fatal("request was resubmitted")
	}
	var row webMap
	for deadline := time.Now().Add(45 * time.Second); ; {
		status := call("testing.runs.get", started)
		if status["status"] == "passed" {
			row = status["rows"].([]any)[0].(webMap)
			break
		}
		if status["status"] == "failed" || time.Now().After(deadline) {
			t.Fatalf("batch failed %#v", status)
		}
		time.Sleep(120 * time.Millisecond)
	}
	refRow := webMap{"runId": started["runId"], "rowId": row["rowId"]}
	if call("testing.replay.list", refRow)["screenshot"] != true {
		t.Fatal("screenshot missing")
	}
	scheduleState := call("testing.assets.list", webMap{})
	suite := call("testing.assets.suite", webMap{"revision": scheduleState["revision"], "suite": webMap{"caseIDs": []any{saved["id"]}, "name": "定时回归", "workers": 1, "browser": "headless"}})
	scheduleState = call("testing.assets.list", webMap{})
	preview := call("testing.runs.preview", webMap{"request": webMap{"suiteID": suite["id"]}})
	opts := webMap{"revision": scheduleState["revision"], "enabled": true, "previewId": preview["previewId"], "timed": webMap{"frequency": "daily", "at": time.Now().Add(3 * time.Hour).Format("15:04"), "suiteID": suite["id"]}}
	ticket = call("testing.schedule.set", opts)["webTicket"].(string)
	if _, err := resolve(page, ticket, true); err != nil {
		t.Fatal(err)
	}
	marked := call("testing.assets.list", webMap{})
	if len(marked["timed"].([]any)) != 1 || strings.Contains(string(webRaw(t, marked)), "previewKey") {
		t.Fatal("不正确的定时设置")
	}
	s.mu.Lock()
	clear(s.webTimed)
	clear(s.webProjects)
	targets := s.webScheduleTargetsLocked()
	if len(targets) != 1 || targets[0].project.path != scope.path {
		s.mu.Unlock()
		t.Fatal("冷启动未恢复已确认的定时项目")
	}
	active := s.db.Installed[ref.Key]
	disabled := active
	disabled.Enabled = false
	s.db.Installed[ref.Key] = disabled
	whenDisabled := s.webScheduleTargetsLocked()
	s.db.Installed[ref.Key] = active
	enabled := s.webScheduleTargetsLocked()
	s.mu.Unlock()
	if len(whenDisabled) != 0 || len(enabled) != 1 {
		t.Fatal("禁用插件没有停止调度")
	}
	s.webCheckSchedules()
	if len(s.webReviews) != 0 {
		t.Fatal("stale approval")
	}
	// Keep confirmed work, revoke the frame's outstanding review and invalidate
	// all old previews when the project loses its grant.
	params["revision"] = call("testing.assets.list", webMap{})["revision"]
	pending := call("testing.assets.save", params)["webTicket"].(string)
	s.mu.Lock()
	err = s.grantLocked(window, ref, webTestingCapability, ref.Project, false)
	s.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if _, e := resolve(page, pending, true); e == nil {
		t.Fatal("revoked review survived")
	}
	if _, e := api("testing.runs.get", started); e == nil {
		t.Fatal("history available after revoke")
	}
	s.mu.Lock()
	scheduled := s.webScheduleTargetsLocked()
	s.mu.Unlock()
	if len(scheduled) != 0 {
		t.Fatal("撤权后仍在调度")
	}
	t.Log("已验证插件授权、宿主审阅、拒绝、查重、Chromium 执行、截图、冷启动恢复定时项目、禁用、侧栏限制与撤权")
}
func TestWebTestingRejectsMismatchedComponents(t *testing.T) {
	dir := t.TempDir()
	meta := webRaw(t, webMap{"schema": 1, "protocol": "work.testing/0", "target": webTarget(), "web": true})
	pin := webDigest(meta)
	root := filepath.Join(dir, webTarget(), pin)
	if e := os.MkdirAll(root, 0700); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(filepath.Join(root, "integrity.json"), meta, 0600); e != nil {
		t.Fatal(e)
	}
	if _, e := verifyWebPackage(t.Context(), dir, pin); e == nil {
		t.Fatal("incompatible package accepted")
	}
	if _, e := verifyWebPackage(t.Context(), dir, strings.Repeat("b", 64)); e == nil {
		t.Fatal("missing package accepted")
	}
}
func TestWebTestingPipeIsolation(t *testing.T) {
	cmd, in := io.Pipe()
	out, res := io.Pipe()
	defer cmd.Close()
	defer in.Close()
	defer out.Close()
	defer res.Close()
	pipe := connectWebPipe(in, out)
	decoder := json.NewDecoder(cmd)
	enc := json.NewEncoder(res)
	type output struct {
		raw json.RawMessage
		err error
	}
	call := func(ctx context.Context, id uint64) chan output {
		done := make(chan output, 1)
		go func() { data, err := pipe.roundTrip(ctx, webEnvelope{Seq: id}, nil); done <- output{data, err} }()
		var p webEnvelope
		if err := decoder.Decode(&p); err != nil || p.Seq != id {
			t.Fatal(id, err)
		}
		return done
	}
	answer := func(id uint64) {
		if err := enc.Encode(webResult{Seq: id, Data: webRaw(t, id)}); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	early := call(ctx, 1)
	second := call(t.Context(), 2)
	third := call(t.Context(), 3)
	cancel()
	if (<-early).err == nil {
		t.Fatal("未取消本次等待")
	}
	answer(3)
	answer(1)
	answer(2)
	if result := <-third; result.err != nil || string(result.raw) != "3" {
		t.Fatal(result)
	}
	if result := <-second; result.err != nil || string(result.raw) != "2" {
		t.Fatal(result)
	}
	fourth := call(t.Context(), 4)
	answer(4)
	if result := <-fourth; result.err != nil || string(result.raw) != "4" {
		t.Fatal(result)
	}
	pending := call(t.Context(), 5)
	_ = res.Close()
	if result := <-pending; result.err != errWebRestart {
		t.Fatal(result)
	}
	t.Log("单个请求取消不影响其他项目，乱序回复正确关联，断开后结束等待")
}
func TestWebTestingInstallOffline(t *testing.T) {
	if !webRelease.available() {
		t.Fatal("发行信息不完整")
	}
	ctx := t.Context()
	r := newWebRuntime(t.TempDir())
	defer r.close()
	local := r.offlineFiles(webRelease)[0]
	if e := os.MkdirAll(filepath.Dir(local), 0700); e != nil {
		t.Fatal(e)
	}
	valid := func() bool { return true }
	p := webEnvelope{Scope: webDigest([]byte("test-only")), Frame: rand.Text(), Method: "testing.runtime.status"}
	raw, err := r.request(ctx, p, valid)
	if err != nil || webObject(t, raw)["tools"] != false || r.cmd != nil {
		t.Fatal("空目录错误启动", err)
	}
	p.Method = "testing.runtime.ensure"
	p.Params = webRaw(t, webMap{"component": "tools"})
	if err = os.WriteFile(local, []byte("partial"), 0600); err != nil {
		t.Fatal(err)
	}
	raw, err = r.request(ctx, p, valid)
	if err != nil || webObject(t, raw)["approval"] == nil || r.cmd != nil {
		t.Fatal("未确认即启动安装", err)
	}
	p.Approved = true
	p.provision = "offline"
	if _, err = r.request(ctx, p, valid); err != errWebArchive {
		t.Fatal("安装了中断的文件", err)
	}
	target := filepath.Join(r.bins, webTarget(), webRelease.Pin)
	if _, err = os.Stat(target); !os.IsNotExist(err) {
		t.Fatal("中断时留下了活动目录")
	}
	if err = os.Remove(local); err != nil {
		t.Fatal(err)
	}
	source := os.Getenv("WEB_ARCHIVE")
	if err = os.Link(source, local); err != nil {
		data, err := os.ReadFile(source)
		if err != nil || os.WriteFile(local, data, 0600) != nil {
			t.Fatal("没有可用的离线运行包", err)
		}
	}
	canceled, stop := context.WithCancel(ctx)
	stop()
	if err = r.provision(canceled, webRelease, true, valid); err == nil {
		t.Fatal("取消后仍安装")
	}
	if _, err = os.Stat(target); !os.IsNotExist(err) {
		t.Fatal("取消后仍存在活动目录")
	}
	if err = r.provision(ctx, webRelease, true, func() bool { return false }); err == nil {
		t.Fatal("已撤权仍安装")
	}
	raw, err = r.request(ctx, p, valid)
	if err != nil || webObject(t, raw)["tools"] != true || r.cmd == nil {
		t.Fatal("未能从空目录启动私有运行包", string(raw), err)
	}
	if _, err = verifyWebPackage(ctx, r.bins, webRelease.Pin); err != nil {
		t.Fatal(err)
	}
	if matches, _ := filepath.Glob(filepath.Join(r.bins, ".staging-*")); len(matches) != 0 {
		t.Fatal("存在未回收的安装目录")
	}
	raw, err = r.call(webEnvelope{Scope: p.Scope, Frame: p.Frame, Method: "testing.assets.list"}, valid, true)
	if err != nil || webObject(t, raw)["revision"] == nil {
		t.Fatal("运行包没有初始化空白项目", err)
	}
	t.Log("离线包审批、中断回退、撤权、空目录解压、逐文件校验、私有 Node 与 Playwright 自检通过")
}
