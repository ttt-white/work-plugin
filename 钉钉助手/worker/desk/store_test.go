package desk

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	bolt "go.etcd.io/bbolt"
)

const account = "example:person"
const second = "example:second"

type harness struct {
	*Service
	dir      string
	shutdown func()
	events   chan struct{}
	alerts   chan int
}

func requireOK(t *testing.T, e error) {
	t.Helper()
	if e != nil {
		t.Fatal(e)
	}
}
func setup(t *testing.T) *harness { return reopen(t, t.TempDir()) }
func reopen(t *testing.T, dir string) *harness {
	t.Helper()
	cli, e := filepath.Abs("../../tests/fixture/dws.cjs")
	requireOK(t, e)
	if info, e := os.Stat(cli); e != nil || info.Mode()&0111 == 0 {
		t.Fatalf("fixture unavailable: %v", e)
	}
	t.Setenv("DING_FIXTURE", dir)
	h := &harness{dir: dir, events: make(chan struct{}, 1), alerts: make(chan int, 32)}
	h.Service, h.shutdown, e = Open(filepath.Join(dir, "test.db"), cli, func() {
		select {
		case h.events <- struct{}{}:
		default:
		}
	}, func(n int) { h.alerts <- n })
	requireOK(t, e)
	t.Cleanup(h.shutdown)
	return h
}
func (h *harness) mode(t *testing.T, mode string) {
	t.Helper()
	requireOK(t, os.WriteFile(filepath.Join(h.dir, "mode"), []byte(mode), 0600))
}
func (h *harness) log() string {
	data, _ := os.ReadFile(filepath.Join(h.dir, "ledger.ndjson"))
	return string(data)
}
func (h *harness) view(t *testing.T) Snapshot {
	t.Helper()
	v, e := h.Snapshot(200)
	requireOK(t, e)
	return v
}
func (h *harness) connect(t *testing.T) {
	t.Helper()
	requireOK(t, h.RefreshAccounts(t.Context()))
	if v := h.view(t); v.Profile != account || len(v.Accounts) != 2 || v.Warning != "" {
		t.Fatalf("unexpected profile %s warning %s", v.Profile, v.Warning)
	}
}
func (h *harness) wait(t *testing.T, done func(Snapshot) bool) Snapshot {
	t.Helper()
	deadline := time.NewTimer(6 * time.Second)
	defer deadline.Stop()
	poll := time.NewTicker(25 * time.Millisecond)
	defer poll.Stop()
	for {
		v := h.view(t)
		if done(v) {
			return v
		}
		select {
		case <-h.events:
		case <-poll.C:
		case <-deadline.C:
			t.Fatalf("timeout, streams %+v (%d messages, tasks %+v)\n%s", v.Streams, len(v.Messages), v.Tasks, h.log())
		}
	}
}
func TestAccountIsolationAndRecovery(t *testing.T) {
	h := setup(t)
	v := h.view(t)
	if v.Profile != local || v.Prefs.AutoSync || v.Running || len(v.Rules) != 1 || v.Rules[0].Kind != "at-me" {
		t.Fatal(v)
	}
	h.mode(t, "multi")
	requireOK(t, h.RefreshAccounts(t.Context()))
	if h.view(t).Profile != local {
		t.Fatal("ambiguous organization auto-selected")
	}
	h.mode(t, "")
	h.connect(t)
	if e := h.Choose("fake:profile"); e == nil {
		t.Fatal("accepted unknown profile")
	}
	n, e := h.Collect(account, "沈雨", "请明天提交明细", false)
	requireOK(t, e)
	if n != 1 {
		t.Fatal(n)
	}
	before := h.view(t)
	orig := before.Tasks[0]
	requireOK(t, h.Choose(second))
	if other := h.view(t); len(other.Messages) != 0 || len(other.Tasks) != 0 || other.Rules[0].ID == before.Rules[0].ID {
		t.Fatal("cross-account data")
	}
	if e := h.RemoveMessage(account, ""); !errors.Is(e, errStale) {
		t.Fatal(e)
	}
	if _, e := h.SaveTask(second, "", orig.Source, 0, orig.Draft); !errors.Is(e, errStale) {
		t.Fatal(e)
	}
	requireOK(t, h.Choose(account))
	requireOK(t, h.Demo(true))
	ex := h.view(t)
	if ex.Profile != demo || len(ex.Messages) != 8 || len(ex.Tasks) < 4 {
		t.Fatal(ex)
	}
	for _, x := range ex.Tasks {
		if !x.Test {
			t.Fatal("demo eligible for upload")
		}
	}
	if e := h.Start(demo); e == nil {
		t.Fatal("demo started listener")
	}
	requireOK(t, h.RemoveMessage(demo, ""))
	requireOK(t, h.Demo(false))
	if h.view(t).Messages[0].ID != orig.Source {
		t.Fatal("lost original source")
	}
	orig.Sync = "pending"
	requireOK(t, h.mutate(account, func(p *bolt.Bucket) error { return put(p.Bucket(jobs), []byte(orig.ID), orig) }))
	h.shutdown()
	h = reopen(t, h.dir)
	v = h.view(t)
	if v.Profile != account || v.Running || v.Tasks[0].Sync != "uncertain" || v.Tasks[0].Revision <= orig.Revision {
		t.Fatal(v)
	}
	requireOK(t, h.Demo(true))
	if len(h.view(t).Messages) != 8 {
		t.Fatal("demo did not reset")
	}
	requireOK(t, h.Demo(false))
	requireOK(t, h.Choose(local))
	h.shutdown()
	h = reopen(t, h.dir)
	requireOK(t, h.RefreshAccounts(t.Context()))
	if h.view(t).Profile != local {
		t.Fatal("local choice was overridden")
	}
}
func TestRetentionReplayAndClear(t *testing.T) {
	h := setup(t)
	old := time.Now().AddDate(0, 0, -10).UnixMilli()
	m := Message{Sender: "示例", Person: "a", Time: old, Body: "请确认报表"}
	requireOK(t, h.mutate(local, func(p *bolt.Bucket) error {
		for _, key := range []string{"one", "one", "two"} {
			if _, e := record(p, m, key, "smart"); e != nil {
				return e
			}
			m.Body = "收到"
		}
		m.Time = time.Now().UnixMilli()
		_, e := record(p, m, "three", "inbox")
		return e
	}))
	v := h.view(t)
	if len(v.Messages) != 3 || len(v.Tasks) != 1 {
		t.Fatal(v)
	}
	v.Prefs.Days = 7
	requireOK(t, h.Preferences(local, v.Prefs, false))
	v = h.view(t)
	if len(v.Messages) != 2 || v.Messages[1].ID != v.Tasks[0].Source {
		t.Fatal(v)
	}
	requireOK(t, h.Read(local, v.Messages[0].ID))
	if v = h.view(t); !v.Messages[0].Read || v.Messages[1].Read {
		t.Fatal(v.Messages)
	}
	requireOK(t, h.Read(local, ""))
	if !h.view(t).Messages[1].Read {
		t.Fatal("mark all failed")
	}
	requireOK(t, h.RemoveMessage(local, ""))
	v = h.view(t)
	if len(v.Messages) != 0 || len(v.Tasks) != 1 {
		t.Fatal("clearing removed tasks")
	}
	requireOK(t, h.mutate(local, func(p *bolt.Bucket) error { _, e := record(p, m, "one", "all"); return e }))
	if len(h.view(t).Messages) > 0 {
		t.Fatal("replayed cleared event")
	}
}
func TestEditingAndConflicts(t *testing.T) {
	h := setup(t)
	if _, e := h.SaveTask(local, "", "", 0, Draft{Title: " ", Priority: 20}); e == nil {
		t.Fatal("blank draft")
	}
	for _, d := range []Draft{{Title: "ok", Priority: 50}, {Title: "ok", Due: -1, Priority: 20}, {Title: "a\nb", Priority: 20}, {Title: strings.Repeat("x", 181), Priority: 20}} {
		if _, e := h.SaveTask(local, "", "", 0, d); e == nil {
			t.Error(d)
		}
	}
	id, e := h.SaveTask(local, "", "", 0, Draft{Title: "新建", Priority: 20})
	requireOK(t, e)
	_, e = h.SaveTask(local, id, "", 1, Draft{Title: " 修改 ", Priority: 40})
	requireOK(t, e)
	if e := h.ChangeTask(local, id, 1, "done"); !errors.Is(e, errStale) {
		t.Fatal(e)
	}
	requireOK(t, h.ChangeTask(local, id, 2, "done"))
	v := h.view(t)
	if !v.Tasks[0].Done || v.Tasks[0].Draft.Title != "修改" {
		t.Fatal(v)
	}
	requireOK(t, h.ChangeTask(local, id, 3, "reopen"))
	requireOK(t, h.ChangeTask(local, id, 4, "delete"))
	if len(h.view(t).Tasks) != 0 {
		t.Fatal("delete")
	}
	v.Prefs.AutoSync = true
	if e := h.Preferences(local, v.Prefs, true); e == nil {
		t.Fatal("local cloud enabled")
	}
	if _, e := h.Collect(local, "", "", false); e == nil {
		t.Fatal("blank message")
	}
}

func TestBatchDeleteIsAtomicAndLocal(t *testing.T) {
	h := setup(t)
	h.connect(t)
	_, err := h.Collect(account, "测试同事", "请核对本月报表", false)
	requireOK(t, err)
	requireOK(t, h.applyTask(t, h.newTask(t), "publish"))
	h.newTask(t)
	before := h.view(t)
	refs := make([]TaskRef, 0, len(before.Tasks))
	for _, task := range before.Tasks {
		refs = append(refs, TaskRef{ID: task.ID, Revision: task.Revision})
	}
	remoteBefore, err := os.ReadFile(filepath.Join(h.dir, "tasks.json"))
	requireOK(t, err)
	for _, tc := range []struct {
		name    string
		profile string
		refs    []TaskRef
		pending bool
	}{
		{"wrong account", second, refs, false},
		{"empty selection", account, nil, false},
		{"duplicate task", account, []TaskRef{refs[0], refs[0]}, false},
		{"stale revision", account, []TaskRef{refs[0], {ID: refs[1].ID, Revision: refs[1].Revision + 1}}, false},
		{"missing record", account, []TaskRef{refs[0], {ID: "missing", Revision: 1}}, false},
		{"pending task", account, refs, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if tc.pending {
				task := before.Tasks[1]
				task.Sync = "pending"
				requireOK(t, h.mutate(account, func(p *bolt.Bucket) error { return put(p.Bucket(jobs), []byte(task.ID), task) }))
			}
			n, err := h.DeleteTasks(tc.profile, tc.refs)
			if n != 0 || err == nil {
				t.Fatal("invalid batch accepted", n, err)
			}
			if tc.pending {
				task := before.Tasks[1]
				requireOK(t, h.mutate(account, func(p *bolt.Bucket) error { return put(p.Bucket(jobs), []byte(task.ID), task) }))
			}
			if !reflect.DeepEqual(h.view(t).Tasks, before.Tasks) {
				t.Fatal("rejected batch partially deleted tasks")
			}
		})
	}
	var targets []TaskRef
	for _, task := range before.Tasks {
		if task.Remote != "" || task.Source != "" {
			targets = append(targets, TaskRef{ID: task.ID, Revision: task.Revision})
		}
	}
	n, err := h.DeleteTasks(account, targets)
	requireOK(t, err)
	after := h.view(t)
	if n != 2 || len(after.Tasks) != 1 || !reflect.DeepEqual(after.Messages, before.Messages) {
		t.Fatal("incorrect removal or source loss", n, after)
	}
	remoteAfter, err := os.ReadFile(filepath.Join(h.dir, "tasks.json"))
	requireOK(t, err)
	if string(remoteBefore) != string(remoteAfter) {
		t.Fatal("local deletion changed DingTalk tasks")
	}
}
func TestPaginationWithTaskSource(t *testing.T) {
	h := setup(t)
	requireOK(t, h.mutate(local, func(p *bolt.Bucket) error {
		for i := range 251 {
			body := "收到"
			if i == 1 {
				body = "早期记录 Demo-User"
			}
			if i == 0 {
				body = "请汇总答复"
			}
			if _, e := record(p, Message{Body: body, Time: time.Now().UnixMilli()}, fmt.Sprint(i), "smart"); e != nil {
				return e
			}
		}
		return nil
	}))
	v := h.view(t)
	if v.Total != 251 || v.Unread != 251 || len(v.Messages) != 201 || !v.More || len(v.Tasks) != 1 || v.Tasks[0].Source != v.Messages[200].ID {
		t.Fatal(len(v.Messages), v.More)
	}
	matches, err := h.History(t.Context(), local, "demo-user", "", "", 20)
	requireOK(t, err)
	if len(matches.Messages) != 1 || matches.More {
		t.Fatal(matches)
	}
	id := matches.Messages[0].ID
	requireOK(t, h.Read(local, id))
	requireOK(t, h.Read(local, id))
	if h.view(t).Unread != 250 {
		t.Fatal("wrong unread count")
	}
	pinned, err := h.History(t.Context(), local, "", id, "", 1)
	requireOK(t, err)
	if len(pinned.Messages) != 2 || pinned.Messages[1].ID != id || !pinned.More {
		t.Fatal(pinned)
	}
	v, e := h.Snapshot(500)
	requireOK(t, e)
	if v.More || len(v.Messages) != 251 {
		t.Fatal("lost items")
	}
	requireOK(t, h.RemoveMessage(local, id))
	requireOK(t, h.RemoveMessage(local, v.Messages[2].ID))
	v = h.view(t)
	if v.Total != 249 || v.Unread != 249 {
		t.Fatal(v.Total, v.Unread)
	}
	requireOK(t, h.Read(local, ""))
	if h.view(t).Unread != 0 {
		t.Fatal("unread count did not clear")
	}
}
