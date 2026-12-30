package desk

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func (h *harness) newTask(t *testing.T) Task {
	t.Helper()
	_, err := h.SaveTask(account, "", "", 0, Draft{Title: "给客户核对报价单", Priority: 30, Due: dateAt(1, 15, 0), Note: "私人备注不上传"})
	requireOK(t, err)
	return h.view(t).Tasks[0]
}
func (h *harness) applyTask(t *testing.T, item Task, what string) error {
	t.Helper()
	return h.Apply(t.Context(), account, item.ID, item.Revision, what, true)
}
func TestManualCloudLifecycle(t *testing.T) {
	h := setup(t)
	h.connect(t)
	item := h.newTask(t)
	if e := h.Apply(t.Context(), account, item.ID, item.Revision, "publish", false); e == nil {
		t.Fatal("missing confirmation")
	}
	if e := h.Apply(t.Context(), second, item.ID, item.Revision, "publish", true); !errors.Is(e, errStale) {
		t.Fatal("wrong account", e)
	}
	if strings.Contains(h.log(), "create") {
		t.Fatal(h.log())
	}
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for range 2 {
		wg.Go(func() { results <- h.applyTask(t, item, "publish") })
	}
	wg.Wait()
	close(results)
	var success int
	for e := range results {
		if e == nil {
			success++
		}
	}
	if success != 1 || strings.Count(h.log(), `"create"`) != 1 || strings.Contains(h.log(), "私人备注") || !strings.Contains(h.log(), `"--executors","person"`) {
		t.Fatal(h.log())
	}
	synced := h.view(t).Tasks[0]
	if synced.Sync != "synced" || synced.Remote != "remote-1" || synced.Draft != item.Draft || synced.Done {
		t.Fatal(synced)
	}
	if h.applyTask(t, synced, "publish") == nil || h.ChangeTask(account, item.ID, synced.Revision, "done") == nil {
		t.Fatal("invalid change allowed")
	}
	if _, e := h.SaveTask(account, item.ID, "", synced.Revision, item.Draft); e == nil {
		t.Fatal("local edit of cloud record")
	}
	requireOK(t, h.applyTask(t, synced, "done"))
	done := h.view(t).Tasks[0]
	if !done.Done || done.Sync != "synced" {
		t.Fatal(done)
	}
	requireOK(t, h.applyTask(t, done, "reopen"))
	reopened := h.view(t).Tasks[0]
	if reopened.Done || reopened.Sync != "synced" {
		t.Fatal(reopened)
	}
	requireOK(t, h.Apply(t.Context(), account, reopened.ID, reopened.Revision, "check", false))
	for range 2 {
		r, e := h.Pull(t.Context(), account)
		requireOK(t, e)
		if !r.Complete || r.Count != 2 || r.Skipped != 0 {
			t.Error(r)
		}
	}
	v := h.view(t)
	if len(v.Tasks) != 2 || v.Tasks[1].Draft.Note != item.Draft.Note || v.Tasks[1].ID != item.ID {
		t.Fatal("unexpected imports", v.Tasks)
	}
	requireOK(t, h.ChangeTask(account, v.Tasks[1].ID, v.Tasks[1].Revision, "delete"))
	if strings.Contains(h.log(), "delete") || len(h.view(t).Tasks) != 1 {
		t.Fatal("local removal modified remote task")
	}
}
func TestIncompleteCloudResults(t *testing.T) {
	h := setup(t)
	h.connect(t)
	item := h.newTask(t)
	h.mode(t, "wrong")
	if h.applyTask(t, item, "publish") == nil {
		t.Fatal("wrong identity published")
	}
	item = h.view(t).Tasks[0]
	if item.Sync != "failed" || strings.Contains(h.log(), `"create"`) {
		t.Fatal(item)
	}
	h.mode(t, "lost")
	if h.applyTask(t, item, "publish") == nil {
		t.Fatal("missing remote ID")
	}
	item = h.view(t).Tasks[0]
	if item.Sync != "uncertain" || item.Remote != "" {
		t.Fatal(item)
	}
	if h.applyTask(t, item, "publish") == nil {
		t.Fatal("duplicate publish")
	}
	if e := h.applyTask(t, item, "check"); e == nil || !strings.Contains(e.Error(), "同名") {
		t.Fatal(e)
	}
	item = h.view(t).Tasks[0]
	if item.Sync != "uncertain" || item.Remote != "" || strings.Count(h.log(), `"create"`) != 1 {
		t.Fatal("untrusted title linked", item)
	}
	requireOK(t, h.applyTask(t, item, "reset"))
	if h.view(t).Tasks[0].Sync != "local" {
		t.Fatal("did not reset")
	}
	h.mode(t, "changed")
	if h.applyTask(t, h.newTask(t), "publish") == nil {
		t.Fatal("title drift ignored")
	}
	item = h.view(t).Tasks[0]
	if item.Sync != "uncertain" || item.Remote == "" {
		t.Fatal(item)
	}
	if h.applyTask(t, item, "reset") == nil {
		t.Fatal("reset task with ID")
	}
	h.mode(t, "")
	requireOK(t, h.applyTask(t, item, "check"))
	item = h.view(t).Tasks[0]
	if item.Sync != "synced" {
		t.Fatal(item)
	}
	h.mode(t, "changed")
	if h.applyTask(t, item, "done") == nil || strings.Contains(h.log(), `"done"`) {
		t.Fatal("modified changed task")
	}
}
func TestAutomaticSync(t *testing.T) {
	h := setup(t)
	h.connect(t)
	cfg := h.view(t).Prefs
	cfg.AutoSync = true
	cfg.Notify = true
	if e := h.Preferences(account, cfg, false); e == nil {
		t.Fatal("consent missing")
	}
	requireOK(t, h.Preferences(account, cfg, true))
	_, err := h.Collect(account, "试用人", "请确认文件", true)
	requireOK(t, err)
	trial := h.view(t).Tasks[0]
	if h.applyTask(t, trial, "publish") == nil {
		t.Fatal("trial published")
	}
	_, err = h.Collect(account, "试用人", "请回复邮件", false)
	requireOK(t, err)
	requireOK(t, h.Start(account))
	v := h.wait(t, func(v Snapshot) bool { return len(v.Tasks) == 3 && v.Tasks[0].Sync == "synced" })
	if v.Tasks[1].Remote != "" || v.Tasks[2].Remote != "" || strings.Count(h.log(), `"create"`) != 1 || strings.Contains(h.log(), "person01") || strings.Contains(h.log(), "messages-send") {
		t.Fatal(h.log())
	}
	select {
	case n := <-h.alerts:
		if n != 1 {
			t.Fatal(n)
		}
	case <-time.After(time.Second):
		t.Fatal("missing notification")
	}
	requireOK(t, h.Stop(t.Context(), account))
	cfg.AutoSync = false
	requireOK(t, h.Preferences(account, cfg, false))
}
func TestStopWhileQueued(t *testing.T) {
	h := setup(t)
	h.connect(t)
	prefs := h.view(t).Prefs
	prefs.AutoSync = true
	requireOK(t, h.Preferences(account, prefs, true))
	// Leave a queued job behind the cloud lock, then stop before it can send.
	h.remoteMu.Lock()
	locked := true
	defer func() {
		if locked {
			h.remoteMu.Unlock()
		}
	}()
	requireOK(t, h.Start(account))
	h.wait(t, func(v Snapshot) bool { return len(v.Tasks) == 1 })
	requireOK(t, h.Stop(t.Context(), account))
	h.remoteMu.Unlock()
	locked = false
	h.shutdown()
	if strings.Contains(h.log(), `"create"`) {
		t.Fatal(h.log())
	}
}
func TestCancelledPublication(t *testing.T) {
	h := setup(t)
	h.connect(t)
	task := h.newTask(t)
	h.mode(t, "delayed")
	status := make(chan error, 1)
	go func() { status <- h.applyTask(t, task, "publish") }()
	h.wait(t, func(v Snapshot) bool { return strings.Contains(h.log(), `"create"`) })
	if e := h.Choose(second); !errors.Is(e, errBusy) {
		t.Fatal("changed account during write", e)
	}
	h.shutdown()
	if e := <-status; e == nil {
		t.Fatal("unexpected success")
	}
	h = reopen(t, h.dir)
	if v := h.view(t); v.Tasks[0].Sync != "uncertain" {
		t.Fatal(v.Tasks)
	}
}

func TestConcurrentCompletion(t *testing.T) {
	for _, mode := range []string{"concurrent", "concurrent-fail"} {
		t.Run(mode, func(t *testing.T) {
			h := setup(t)
			h.connect(t)
			for range 2 {
				requireOK(t, h.applyTask(t, h.newTask(t), "publish"))
			}
			items := map[string]Task{}
			for _, item := range h.view(t).Tasks {
				items[item.Remote] = item
			}
			h.mode(t, mode)
			results := map[string]chan error{}
			for remote, item := range items {
				result := make(chan error, 1)
				results[remote] = result
				go func() { result <- h.applyTask(t, item, "done") }()
			}
			// Neither response is released until both remote writes are in flight.
			v := h.wait(t, func(v Snapshot) bool {
				for remote := range items {
					if _, err := os.Stat(filepath.Join(h.dir, "started-"+remote)); err != nil {
						return false
					}
				}
				return true
			})
			for _, item := range v.Tasks {
				if item.Sync != "pending" {
					t.Fatal("task was not reserved", item)
				}
				if err := h.applyTask(t, item, "done"); !errors.Is(err, errStale) {
					t.Fatal("pending task accepted a duplicate", err)
				}
			}
			if err := h.Choose(second); !errors.Is(err, errBusy) {
				t.Fatal("account changed during completion", err)
			}
			for _, remote := range []string{"remote-1", "remote-2"} {
				requireOK(t, os.WriteFile(filepath.Join(h.dir, "release-"+remote), nil, 0600))
				select {
				case err := <-results[remote]:
					if wantFailure := mode == "concurrent-fail" && remote == "remote-1"; (err != nil) != wantFailure {
						t.Fatal(remote, err)
					}
				case <-time.After(6 * time.Second):
					t.Fatal("task blocked by another pending task", remote)
				}
				for _, item := range h.view(t).Tasks {
					if item.Remote == remote {
						wantFailure := mode == "concurrent-fail" && remote == "remote-1"
						if wantFailure && (item.Done || item.Sync != "uncertain" || item.Problem == "") ||
							!wantFailure && (!item.Done || item.Sync != "synced" || item.Problem != "") {
							t.Fatal("incorrect independent result", item)
						}
					} else if remote == "remote-1" && (item.Done || item.Sync != "pending") {
						t.Fatal("other task lost its reservation", item)
					}
				}
			}
			if strings.Count(h.log(), `"done"`) != 2 {
				t.Fatal("duplicate remote completion", h.log())
			}
			if mode == "concurrent" {
				_, err := h.Pull(t.Context(), account)
				requireOK(t, err)
				for _, item := range h.view(t).Tasks {
					if _, ok := items[item.Remote]; ok && !item.Done {
						t.Fatal("pull reopened completed task", item)
					}
				}
			}
		})
	}
}
