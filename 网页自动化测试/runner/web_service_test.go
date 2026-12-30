package main

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// Exercise Work's packet dispatcher with only synthetic keys and loopback models.
type webHarness struct {
	t       *testing.T
	server  *workServer
	packet  workPacket
	session *workSession
}

func webTestServer(t *testing.T) *workServer {
	t.Helper()
	root := os.Getenv("WEB_RUNNER_ROOT")
	if root == "" {
		t.Skip("先构建私有运行包")
	}
	s := newWorkServer(root, t.TempDir(), 2)
	s.secrets = func(string) keyStore { return memoryKeys{} }
	t.Cleanup(s.close)
	return s
}
func webTestSession(t *testing.T, s *workServer, kind string) *webHarness {
	t.Helper()
	p := workPacket{Scope: digest(rand.Text()), Frame: rand.Text(), Kind: kind}
	v, err := s.session(p)
	if err != nil {
		t.Fatal(err)
	}
	return &webHarness{t, s, p, v}
}
func (h *webHarness) send(method string, a workArgs, approved bool) (any, error) {
	p := h.packet
	p.Method = method
	p.Approved = approved
	p.Params, _ = json.Marshal(a)
	return h.server.call(h.t.Context(), p)
}
func (h *webHarness) call(method string, a workArgs, approved bool) any {
	h.t.Helper()
	r, e := h.send(method, a, approved)
	if e != nil {
		h.t.Fatal(method, e)
	}
	return r
}
func (h *webHarness) save(row TestCase) TestCase {
	h.t.Helper()
	return h.call("testing.assets.save", workArgs{Case: row, Revision: h.session.version()}, true).(TestCase)
}
func (h *webHarness) model(url string) {
	h.t.Helper()
	w := h.session.w
	provider, e := w.SaveProvider(mockProvider(url+"/v1"), demoKey)
	if e != nil {
		h.t.Fatal(e)
	}
	if e = w.SelectModel(provider.ID + ":deepseek-flash"); e != nil {
		h.t.Fatal(e)
	}
}
func (h *webHarness) start(request LaunchRequest) string {
	h.t.Helper()
	pv := h.call("testing.runs.preview", workArgs{Request: request}, false).(workMap)
	args := workArgs{PreviewID: pv["previewId"].(string), RequestID: rand.Text()}
	if h.call("testing.runs.start", args, false).(workMap)["approval"] == nil {
		h.t.Fatal("未通过宿主审阅")
	}
	return h.call("testing.runs.start", args, true).(workMap)["runId"].(string)
}
func (h *webHarness) completed(id string) Run {
	h.t.Helper()
	for deadline := time.Now().Add(80 * time.Second); time.Now().Before(deadline); time.Sleep(90 * time.Millisecond) {
		r, e := h.session.w.findRun(id)
		if e != nil {
			h.t.Fatal(e)
		}
		if complete(r) {
			return r
		}
	}
	h.t.Fatal("等待批次超时")
	return Run{}
}
func TestWebRunnerMixedReplay(t *testing.T) {
	site, clicks, _ := localModelFixture(t)
	defer site.Close()
	s := webTestServer(t)
	h := webTestSession(t, s, "web")
	h.model(site.URL)
	rows := []TestCase{
		{Name: "操作", Mode: "ai", URL: site.URL + "/test", Steps: "点击按钮", Expected: "页面上出现 Done"},
		{Name: "脚本", Mode: "script", URL: site.URL + "/test", Script: "await expect(page.getByRole('button')).toHaveText('Click me')"},
		{Name: "本地 YAML", Mode: "yaml", URL: site.URL + "/test", YAML: "tasks:\n  - name: 本地验证\n    flow:\n      - javascript: |\n          if (!document.querySelector('button')) throw Error('未找到按钮')\n      - recordToReport: 已完成"},
	}
	ids := []string{}
	for _, row := range rows {
		ids = append(ids, h.save(row).ID)
	}
	id := h.start(LaunchRequest{CaseIDs: ids, Workers: 1, Browser: "headless"})
	r := h.completed(id)
	if r.Status != "passed" || len(r.Cases) != 3 || clicks.Load() != 1 {
		for _, c := range r.Cases {
			t.Log(c.Name, c.Status, c.Error)
		}
		t.Fatal(r.Status, r.Error, clicks.Load())
	}
	if r.Cases[0].Tokens <= 0 || r.Cases[1].Tokens != 0 || r.Cases[2].Tokens != 0 {
		t.Fatal("用量归属错误")
	}
	args := func(i int) workArgs { return workArgs{RunID: id, RowID: r.Cases[i].ID, Size: 200} }
	read := func(i int) []workMap {
		return h.call("testing.replay.list", args(i), false).(workMap)["items"].([]workMap)
	}
	ai := read(0)
	if len(ai) == 0 || ai[0]["source"] != "midscene" {
		t.Fatal("缺少 Midscene 操作帧")
	}
	found := false
	for _, f := range ai {
		if f["image"] == true {
			q := args(0)
			q.Seq = f["seq"].(int)
			image := h.call("testing.replay.image", q, false).(string)
			if !strings.HasPrefix(image, "data:image/") {
				t.Fatal("没有图片")
			}
			found = true
			break
		}
	}
	if !found {
		t.Fatal("未找到 AI 行的帧截图")
	}
	script := read(1)
	if len(script) == 0 || script[0]["source"] != "playwright" {
		t.Fatal("脚本应回退为真实步骤")
	}
	if draft := h.call("testing.drafts.generated", args(0), false).(string); !strings.Contains(draft, ".click(") {
		t.Fatal("没有可审阅的点击草稿")
	}
	// Keep the valid AI frames while simulating a missing report for the YAML row.
	w := h.session.w
	dir, err := w.runDirectory(id)
	if err != nil {
		t.Fatal(err)
	}
	cache, err := w.readReplay(t.Context(), id)
	if err != nil {
		t.Fatal(err)
	}
	keep := []Frame{}
	for _, f := range cache.Frames {
		if f.Index == 0 {
			keep = append(keep, f)
		}
	}
	cache.Frames = keep
	if err = writeJSON(filepath.Join(dir, "timeline.json"), cache); err != nil {
		t.Fatal(err)
	}
	if len(read(0)) != len(ai) {
		t.Fatal("未保留有效帧")
	}
	yaml := read(2)
	if len(yaml) == 0 || yaml[0]["source"] != "playwright" {
		t.Fatal("未回退到本行步骤")
	}
	q := args(2)
	q.Seq = 1
	if _, err = h.send("testing.replay.image", q, false); err == nil {
		t.Fatal("错误复用了其他行的帧截图")
	}
	t.Logf("真实 Chromium + Midscene、本地模拟模型、三种写法通过。AI %d 帧，脚本 %d 步，损坏行回退 %d 步，Token %d", len(ai), len(script), len(yaml), r.Cases[0].Tokens)
}
func TestWebRunnerFourKinds(t *testing.T) {
	site, clicks, _ := localModelFixture(t)
	defer site.Close()
	s := webTestServer(t)
	d := webTestSession(t, s, "desktop")
	api := webTestSession(t, s, "api")
	b := webTestSession(t, s, "web")
	a := webTestSession(t, s, "trial")
	a.model(site.URL)
	grant := workArgs{ID: rand.Text()}
	if d.call("internal.acquire", grant, false) != true {
		t.Fatal("前台名额未分配")
	}
	defer d.call("internal.release", grant, false)
	gate := make(chan struct{})
	started := make(chan struct{}, 1)
	unlock := sync.OnceFunc(func() { close(gate) })
	httpSite := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		select {
		case <-gate:
		case <-r.Context().Done():
		}
		fmt.Fprint(w, "ok")
	}))
	defer httpSite.Close()
	defer unlock()
	row := api.save(apiFixture(httpSite.URL))
	apiID := api.start(LaunchRequest{Browser: "api", CaseIDs: []string{row.ID}, Workers: 1})
	select {
	case <-started:
	case <-time.After(8 * time.Second):
		t.Fatal("HTTP 未按预期开始")
	}
	webRow := b.save(TestCase{Name: "本地脚本", Mode: "script", URL: site.URL + "/test", Script: "await expect(page.getByRole('button')).toBeVisible()"})
	webID := b.start(LaunchRequest{Browser: "headless", CaseIDs: []string{webRow.ID}, Workers: 1})
	trialID := a.start(LaunchRequest{Browser: "headless", Workers: 1, Trial: &PromptTrial{URL: site.URL + "/test", Steps: "点击按钮", Expected: "Done"}})
	if len(s.slots) != 2 || cap(s.slots) != 2 || clicks.Load() != 0 {
		t.Fatal("超过共享名额")
	}
	if d.call("internal.acquire", workArgs{ID: rand.Text()}, false) != false {
		t.Fatal("共享名额超限")
	}
	if _, err := api.send("testing.runs.get", workArgs{RunID: webID}, false); err == nil {
		t.Fatal("跨入口访问到网页历史")
	}
	b.call("testing.runs.stop", workArgs{RunID: webID}, false)
	if r := b.completed(webID); r.Status != "canceled" {
		t.Fatal(r.Status)
	}
	if len(s.slots) != 2 || clicks.Load() != 0 {
		t.Fatal("取消排队误伤并行任务")
	}
	unlock()
	if r := api.completed(apiID); r.Status != "passed" {
		t.Fatal(r.Status)
	}
	if r := a.completed(trialID); r.Status != "passed" || clicks.Load() != 1 {
		t.Fatal(r.Status, r.Error, clicks.Load())
	}
	d.call("internal.release", grant, false)
	if len(s.slots) != 0 {
		t.Fatal("未归还全部名额")
	}
	t.Log("并发上限 2，桌面名额和本机 HTTP 占用时，网页排队可取消，模拟模型试跑继续，最终占用为 0")
}

// A disposable login for a loopback fixture, using the same in-memory key store
// as Test's local login tests. Never creates a user keychain item.
func TestWebRunnerAccountReview(t *testing.T) {
	s := webTestServer(t)
	h := webTestSession(t, s, "web")
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		fmt.Fprint(w, `<form><input name="username"><input type="password" name="password"><button>Sign in</button></form><script>document.querySelector('form').onsubmit=e=>{e.preventDefault();document.body.innerHTML='<main>Signed in</main>'}</script>`)
	}))
	defer site.Close()
	row := h.save(TestCase{Name: "本地登录", URL: site.URL + "/form", Mode: "script", Script: `await expect(page.locator('main')).toHaveText('Signed in')`})
	input := workArgs{ID: row.ID, Action: "save", Revision: h.session.version()}
	approval := h.call("testing.assets.login", input, false).(workMap)
	if approval["approval"].(workMap)["form"] != "login" {
		t.Fatal("缺少账号审阅")
	}
	p := h.packet
	p.Method = "testing.assets.login"
	p.Approved = true
	p.Params, _ = json.Marshal(input)
	raw, _ := json.Marshal(changeFor(row.URL))
	p.Private = string(raw)
	if _, err := s.call(t.Context(), p); err != nil {
		t.Fatal(err)
	}
	assertNoLogin(t, h.session.w)
	library := h.call("testing.assets.list", workArgs{}, false).(workMap)
	if !library["cases"].([]TestCase)[0].HasLogin {
		t.Fatal("账号未绑定")
	}
	env := h.call("testing.assets.environment", workArgs{Revision: h.session.version(), Environment: SiteEnvironment{Name: "异站", Mappings: []SiteMapping{{From: site.URL, To: "https://orders.invalid"}}}}, true).(SiteEnvironment)
	req := LaunchRequest{CaseIDs: []string{row.ID}, Browser: "headless", Workers: 1, EnvironmentID: env.ID}
	blocked := func(request LaunchRequest, expected string) {
		t.Helper()
		reply, err := h.send("testing.runs.preview", workArgs{Request: request}, false)
		if err == nil {
			preview := reply.(workMap)
			cases := preview["plan"].(RunPreview).Cases
			if len(cases) != 1 || !strings.Contains(cases[0].Issue, expected) {
				t.Fatalf("预览缺少 %s 提示", expected)
			}
			_, err = h.send("testing.runs.start", workArgs{PreviewID: preview["previewId"].(string), RequestID: rand.Text()}, false)
		}
		if err == nil || !strings.Contains(err.Error(), expected) {
			t.Fatalf("没有按预期拦截 %s: %v", expected, err)
		}
	}
	blocked(req, "跨站点")
	suite := Suite{Name: "其他浏览器", Browser: "headless", Workers: 1, CaseIDs: req.CaseIDs, Profiles: []RunProfile{{Engine: "firefox", Color: "light", Width: 800, Height: 600}}}
	saved, err := h.send("testing.assets.suite", workArgs{Revision: h.session.version(), Suite: suite}, true)
	if err == nil {
		blocked(LaunchRequest{SuiteID: saved.(Suite).ID}, "Firefox")
	} else if !strings.Contains(err.Error(), "Firefox") {
		t.Fatal(err)
	}
	if len(s.slots) != 0 {
		t.Fatal("拦截时占用了浏览器名额")
	}
	req.EnvironmentID = ""
	id := h.start(req)
	run := h.completed(id)
	if run.Status != "passed" {
		t.Fatalf("本地登录测试未通过 %s", run.Status)
	}
	assertNoLogin(t, h.session.w)
	input.Revision = h.session.version()
	input.Action = "delete"
	h.call("testing.assets.login", input, true)
	if h.call("testing.assets.list", workArgs{}, false).(workMap)["cases"].([]TestCase)[0].HasLogin {
		t.Fatal("解除账号后仍有绑定")
	}
	t.Log("本地临时账号审阅、跨站点阻止、Firefox 限制、Chromium 登录和解除账号通过")
}
func TestWebRunnerAssetRevision(t *testing.T) {
	h := webTestSession(t, webTestServer(t), "web")
	row := h.save(TestCase{Name: "订单", URL: "http://127.0.0.1:4178/orders", Mode: "script", Script: "await page.title()"})
	before := h.call("testing.assets.list", workArgs{}, false).(workMap)["revision"].(string)
	update := workArgs{Case: row, Revision: before}
	update.Case.Name = "审核中"
	if h.call("testing.assets.save", update, false).(workMap)["approval"] == nil {
		t.Fatal("保存没有进入审阅")
	}
	h.session.w.revision.Add(1) // same notification as history refresh or a completed run
	if h.session.version() != before {
		t.Fatal("仅刷新历史不应使资产冲突")
	}
	h.call("testing.assets.save", update, true)
	if h.session.version() == before {
		t.Fatal("真实写入需要推进资产版本")
	}
	if _, err := h.send("testing.assets.save", update, true); err == nil {
		t.Fatal("过期资产写入未被拒绝")
	}
}
