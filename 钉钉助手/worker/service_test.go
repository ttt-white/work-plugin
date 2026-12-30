package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"dingtalk/desk"
)

func msg(name string, args ...any) request {
	r := request{Method: name}
	for _, arg := range args {
		b, err := json.Marshal(arg)
		if err != nil {
			panic(err)
		}
		r.Args = append(r.Args, b)
	}
	return r
}

func TestRequestSchema(t *testing.T) {
	// A missing or malformed argument must not call through to a service.
	// No method outside of the public panel whitelist may be invoked.
	for _, r := range []request{msg("Snapshot", 10), msg("exec", "tool"), msg("snapshot", nil), msg("snapshot", 2.5), msg("start"), msg("stop", 1), msg("refreshAccounts", true), msg("demo", "false"), msg("login", false, true), msg("choose", nil), msg("apply", "id", "foo", 0, "publish"), msg("preferences", "id", false, true), msg("collect", "id", "name", "text", 0), msg("removeMessage", "id", false), msg("deleteRule", "id", true), msg("saveRule", "id", nil), msg("findTargets", "id", true, ""), msg("history", "id", "", "", "", true), msg("changeTask", "id", "task", float64(0)), msg("pull"), msg("read", "id", 1), msg("checkLogin", nil), msg("saveTask", "id", "", "", 0, false)} {
		if _, err := invoke(t.Context(), nil, r); !errors.Is(err, invalid) {
			t.Errorf("%s accepted malformed arguments: %v", r.Method, err)
		}
	}
	for _, r := range []request{msg("deleteTasks", "id", false), msg("deleteTasks", "id", nil), msg("deleteTasks", "id")} {
		if _, err := invoke(t.Context(), nil, r); !errors.Is(err, invalid) {
			t.Fatal("deleteTasks accepted malformed selection", err)
		}
	}
}
func TestPanelContract(t *testing.T) {
	db := filepath.Join(t.TempDir(), "desk.db")
	s, stop, err := desk.Open(db, "", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	call := func(name string, args ...any) any {
		t.Helper()
		got, err := invoke(t.Context(), s, msg(name, args...))
		if err != nil {
			t.Fatal(name, err)
		}
		return got
	}
	const local = "@local"
	const body = "联系人：小周\n公司：示例工作室\n邮箱：test@example.com\n需求：请核实开票资料\n截止时间：明天下午三点\n优先级：高"
	if n := call("collect", local, "小海", body, false).(int); n != 1 {
		t.Fatal(n)
	}
	snap := func() desk.Snapshot { return call("snapshot", 350).(desk.Snapshot) }
	v := snap()
	if len(v.Messages) != 1 || len(v.Tasks) != 1 || len(v.Messages[0].Details) != 6 || v.Tasks[0].Draft.Title != "核实开票资料" || v.Tasks[0].Draft.Priority != 30 {
		t.Fatal("source details missing")
	}
	m, task := v.Messages[0], v.Tasks[0]
	if got := call("history", local, "示例工作室", "", "", 1).(desk.Matches); len(got.Messages) != 1 {
		t.Fatal("history missing")
	}
	call("read", local, m.ID)
	task.Draft.Note = "确认后更新"
	if id := call("saveTask", local, task.ID, m.ID, task.Revision, task.Draft); id != task.ID {
		t.Fatal(id)
	}
	if _, err := invoke(t.Context(), s, msg("changeTask", local, task.ID, task.Revision, "done")); err == nil {
		t.Fatal("accepted a stale edit from another panel")
	}
	call("changeTask", local, task.ID, snap().Tasks[0].Revision, "done")
	call("removeMessage", local, m.ID)
	if v := snap(); len(v.Messages) != 0 || !v.Tasks[0].Done || v.Tasks[0].Draft.Note != "确认后更新" {
		t.Fatal("removing a source modified its task")
	}
	pref := v.Prefs
	pref.Notify = true
	call("preferences", local, pref, false)
	call("saveRule", local, desk.Rule{Kind: "all-direct", Mode: "smart", Name: "个人请求", Enabled: true})
	rules := snap().Rules
	call("deleteRule", local, rules[len(rules)-1].ID)
	call("demo", true)
	if snap().Profile != "@demo" {
		t.Fatal("missing examples")
	}
	call("demo", false)
	call("choose", local)
	if v := snap(); !v.Prefs.Notify || len(v.Rules) != 1 || len(v.Tasks) != 1 || v.Tasks[0].Test {
		t.Fatal("demo changed real state")
	}
	for _, r := range []request{msg("checkLogin", local), msg("findTargets", local, "group", "", ""), msg("login", local, false), msg("start", local), msg("pull", local), msg("apply", local, task.ID, 1, "publish", false)} {
		if _, err := invoke(t.Context(), s, r); err == nil || errors.Is(err, invalid) {
			t.Fatal("local mode should reject external method", r.Method, err)
		}
	}
	call("stop", local)
	current := snap().Tasks[0]
	if n := call("deleteTasks", local, []desk.TaskRef{{ID: current.ID, Revision: current.Revision}}); n != 1 || len(snap().Tasks) != 0 {
		t.Fatal("batch deletion did not reach the service", n)
	}
}

type rpcTest struct {
	in           *io.PipeWriter
	output       chan reply
	done         chan struct{}
	path, folder string
}

func openWorker(t *testing.T, mode string) *rpcTest {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("DING_FIXTURE", dir)
	if err := os.WriteFile(filepath.Join(dir, "mode"), []byte(mode), 0600); err != nil {
		t.Fatal(err)
	}
	cli, err := filepath.Abs("../tests/fixture/dws.cjs")
	if err != nil {
		t.Fatal(err)
	}
	reader, in := io.Pipe()
	out, writer := io.Pipe()
	w := &rpcTest{in: in, output: make(chan reply, 128), done: make(chan struct{}), path: filepath.Join(dir, "desk.db"), folder: dir}
	go func() {
		defer close(w.done)
		defer writer.Close()
		defer reader.Close()
		serve(reader, writer, w.path, cli)
	}()
	go func() {
		defer close(w.output)
		defer out.Close()
		dec := json.NewDecoder(out)
		for {
			var r reply
			if dec.Decode(&r) != nil {
				return
			}
			w.output <- r
		}
	}()
	t.Cleanup(func() { w.stop(t) })
	if r := w.read(t); r.Event != "ready" {
		t.Fatal(r)
	}
	return w
}
func (w *rpcTest) stop(t *testing.T) {
	t.Helper()
	w.in.Close()
	select {
	case <-w.done:
	case <-time.After(6 * time.Second):
		t.Fatal("worker failed to shut down")
	}
}
func (w *rpcTest) send(t *testing.T, r request) {
	t.Helper()
	if err := json.NewEncoder(w.in).Encode(r); err != nil {
		t.Fatal(err)
	}
}
func (w *rpcTest) read(t *testing.T) reply {
	t.Helper()
	select {
	case v, ok := <-w.output:
		if !ok {
			t.Fatal("unexpected EOF")
		}
		return v
	case <-time.After(6 * time.Second):
		t.Fatal("missing reply")
	}
	return reply{}
}
func (w *rpcTest) call(t *testing.T, id int64, method string, args ...any) reply {
	t.Helper()
	r := msg(method, args...)
	r.ID = id
	w.send(t, r)
	for {
		got := w.read(t)
		if got.Event != "" {
			continue
		}
		if got.ID != id || got.Error != "" {
			t.Fatal(got.ID, got.Error)
		}
		return got
	}
}
func TestWorkerConcurrentRequests(t *testing.T) {
	w := openWorker(t, "")
	for i := int64(1); i <= 22; i++ {
		r := msg("collect", "@local", "sender", fmt.Sprintf("请核实客户合同 %d", i), false)
		r.ID = i
		w.send(t, r)
	}
	ids := map[int64]bool{}
	for len(ids) < 22 {
		r := w.read(t)
		if r.Event != "" {
			continue
		}
		if r.Error != "" || ids[r.ID] || r.Data != float64(1) {
			t.Fatalf("invalid reply %+v", r)
		}
		ids[r.ID] = true
	}
	w.stop(t)
	s, stop, err := desk.Open(w.path, "", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer stop()
	v, err := s.Snapshot(350)
	if err != nil || len(v.Tasks) != 22 || len(v.Messages) != 22 {
		t.Fatal("lost changes on close", err)
	}
}
func TestLoginCancellation(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("executable node fixture uses a shebang")
	}
	w := openWorker(t, "login-wait")
	r := msg("login", "@local", false)
	r.ID = 5
	w.send(t, r)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	for {
		if _, err := os.Stat(filepath.Join(w.folder, "login.pid")); err == nil {
			break
		}
		select {
		case <-ctx.Done():
			t.Fatal("simulated login did not start")
		case <-time.After(10 * time.Millisecond):
		}
	}
	w.send(t, r)
	if got := w.read(t); got.ID != 5 || !strings.Contains(got.Error, "重复") {
		t.Fatal(got)
	}
	w.send(t, request{Cancel: 5})
	if got := w.read(t); got.ID != 5 || !strings.Contains(got.Error, "取消") {
		t.Fatal(got)
	}
	w.call(t, 6, "refreshAccounts")
	w.call(t, 7, "checkLogin", "example:person")
}
func TestWorkerActivityNotification(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("executable node fixture uses a shebang")
	}
	w := openWorker(t, "card")
	const id = "example:person"
	w.call(t, 1, "refreshAccounts")
	w.call(t, 2, "preferences", id, desk.Preferences{Days: 30, Notify: true}, false)
	w.call(t, 3, "start", id)
	pushed, notified := false, false
	for !pushed || !notified {
		r := w.read(t)
		switch r.Event {
		case "changed":
			pushed = true
		case "notify":
			if r.Count != 1 || r.Data != nil || r.Error != "" {
				t.Fatal("notification leaked message contents")
			}
			notified = true
		}
	}
	v := w.call(t, 4, "snapshot", 350).Data.(map[string]any)
	if len(v["tasks"].([]any)) != 1 {
		t.Fatal("missing task")
	}
	w.stop(t)
	if _, e := os.Stat(filepath.Join(w.folder, "stops")); e != nil {
		t.Fatal("CLI did not stop on EOF", e)
	}
}
func TestClosedPipeAndStartupFailure(t *testing.T) {
	var out bytes.Buffer
	dir := t.TempDir()
	serve(strings.NewReader("not-json\n"), &out, filepath.Join(dir, "temp.db"), "")
	if !strings.Contains(out.String(), "ready") {
		t.Fatal(out.String())
	}
	out.Reset()
	serve(strings.NewReader(""), &out, dir, "")
	if !strings.Contains(out.String(), "error") || strings.Contains(out.String(), dir) {
		t.Fatal("startup error did not stay private")
	}
}
