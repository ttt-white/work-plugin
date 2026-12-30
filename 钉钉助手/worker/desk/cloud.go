package desk

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	bolt "go.etcd.io/bbolt"
)

// Personal tasks never use a message sender as the executor. Require the actual
// user record for the selected profile. Cross-organization IDs are rejected.
type identity struct{ user, open string }

func self(ctx context.Context, cli, account string) (identity, error) {
	data, e := runJSON(ctx, cli, account, "contact", "user", "get-self")
	if e != nil {
		return identity{}, e
	}
	items, ok := rows(data, "users")
	if !ok {
		items = []any{data}
	}
	corp, user, _ := strings.Cut(account, ":")
	var matches []identity
	for _, v := range items {
		employee := object(object(v)["orgEmployeeModel"])
		id := field(employee, "userId")
		org := field(employee, "corpId")
		if id != "" && id == user && (org == "" || org == corp) && !strings.ContainsAny(id, ",\r\n") {
			matches = append(matches, identity{id, field(employee, "openDingTalkId")})
		}
	}
	if len(matches) != 1 {
		return identity{}, errors.New("无法核对当前账号的本人身份，未写入钉钉")
	}
	return matches[0], nil
}
func remoteObject(v any) obj {
	m := object(v)
	for _, k := range []string{"todoDetailModel", "todo", "task"} {
		if detail := object(m[k]); detail != nil {
			return detail
		}
	}
	return m
}
func remoteID(m obj) string { return field(m, "taskId", "todoTaskId", "id") }
func doneFlag(m obj) (bool, bool) {
	for _, k := range []string{"done", "isDone", "status", "finished", "isFinished"} {
		if v, ok := m[k].(bool); ok {
			return v, true
		}
		if v := strings.ToLower(asString(m[k])); v != "" {
			switch v {
			case "done", "true", "completed", "finished":
				return true, true
			case "undone", "false", "unfinished", "todo":
				return false, true
			}
		}
	}
	return false, false
}
func remoteDraft(m obj, prev Draft) Draft {
	prev.Title = first(field(m, "subject", "title"), prev.Title)
	if v := field(m, "dueTime", "planFinishDate", "due"); v != "" {
		prev.Due = timestamp(v)
	}
	if p, _ := strconv.Atoi(field(m, "priority")); slices.Contains([]int{10, 20, 30, 40}, p) {
		prev.Priority = p
	}
	return prev
}
func getRemote(ctx context.Context, cli, account, id string) (obj, error) {
	if id == "" {
		return nil, errStale
	}
	raw, e := runJSON(ctx, cli, account, "todo", "task", "get", "--task-id", id)
	if e != nil {
		return nil, e
	}
	detail := remoteObject(raw)
	if remoteID(detail) != id || field(detail, "subject", "title") == "" {
		return nil, errors.New("钉钉返回的任务编号或标题无法核对")
	}
	return detail, nil
}

// Apply is an explicit user action. The revision binds the action to the same
// account, title and task state that the user selected.
func (s *Service) Apply(ctx context.Context, account, id string, revision int, action string, confirmed bool) error {
	if action != "check" && !confirmed {
		return errors.New("需要先确认这次个人待办操作")
	}
	active, release, err := s.hold(ctx, account)
	if err != nil {
		return err
	}
	defer release()
	return s.apply(active, account, id, revision, action, false)
}
func (s *Service) enqueueLocked(run *session, tasks []Task) {
	// Bound outstanding work, serialize all remote writes, and re-check consent
	// when work reaches the head of the queue. Local capture always comes first.
	if s.writing >= 8 {
		s.warning = "同步队列繁忙，新增待办已留在本地，可稍后手动同步。"
		return
	}
	s.writing++
	s.wg.Go(func() {
		defer func() { s.mu.Lock(); s.writing--; s.mu.Unlock(); s.changed() }()
		for _, t := range tasks {
			if run.ctx.Err() != nil {
				return
			}
			_ = s.apply(run.ctx, run.account, t.ID, t.Revision, "publish", true)
		}
	})
}
func (s *Service) apply(ctx context.Context, account, id string, revision int, action string, automatic bool) error {
	// Completion changes on distinct tasks can run together. Pull and publication
	// stay exclusive so imports cannot overwrite pending state or create duplicates.
	// The transaction below reserves each task before any network call.
	if action == "done" || action == "reopen" {
		s.remoteMu.RLock()
		defer s.remoteMu.RUnlock()
	} else {
		s.remoteMu.Lock()
		defer s.remoteMu.Unlock()
	}
	cli, e := s.connection(account)
	if e != nil {
		return e
	}
	if e = ctx.Err(); e != nil {
		return e
	}
	var t Task
	e = s.mutate(account, func(p *bolt.Bucket) error {
		b := p.Bucket(jobs)
		if e := get(b, []byte(id), &t); e != nil {
			return e
		}
		if t.Test || t.Revision != revision || t.Sync == "pending" {
			return errStale
		}
		if automatic {
			var prefs Preferences
			if err := get(p, prefsKey, &prefs); err != nil {
				return err
			}
			if !prefs.AutoSync || s.running == nil || s.stopping {
				return errStale
			}
		}
		switch action {
		case "publish":
			if t.Remote != "" || t.Done || t.Sync != "local" && t.Sync != "failed" {
				return errors.New("该记录不能重复创建，请先核对钉钉待办")
			}
		case "done", "reopen":
			if t.Remote == "" || t.Sync != "synced" {
				return errStale
			}
		case "check":
			if t.Remote == "" && t.Sync != "uncertain" {
				return errStale
			}
		case "reset":
			if t.Sync != "uncertain" || t.Remote != "" {
				return errStale
			}
			t.Sync = "local"
			t.Problem = ""
			t.Revision++
			return put(b, []byte(id), t)
		default:
			return errors.New("无效的同步操作")
		}
		t.Sync = "pending"
		t.Problem = ""
		t.Revision++
		if e := put(b, []byte(id), t); e != nil {
			return e
		}
		return nil
	})
	if e != nil || action == "reset" {
		return e
	}
	s.changed()
	// The ledger is durable before any non-idempotent command starts. An unknown
	// result is never replayed, including after application restart.
	opErr := transfer(ctx, cli, account, &t, action, func() bool {
		if ctx.Err() != nil {
			return false
		}
		if !automatic {
			return true
		}
		s.mu.Lock()
		defer s.mu.Unlock()
		var pref Preferences
		return s.running != nil && !s.stopping && !s.closing && s.active == account &&
			s.db.View(func(tx *bolt.Tx) error { return get(tx.Bucket([]byte(account)), prefsKey, &pref) }) == nil && pref.AutoSync
	})
	if opErr != nil {
		t.Problem = opErr.Error()
	} else {
		t.Sync = "synced"
		t.Problem = ""
	}
	t.Revision++
	s.mu.Lock()
	e = s.update(account, func(p *bolt.Bucket) error { return put(p.Bucket(jobs), []byte(id), t) })
	s.mu.Unlock()
	s.changed()
	if e != nil {
		return e
	}
	return opErr
}
func transfer(ctx context.Context, cli, account string, t *Task, action string, mayCreate func() bool) error {
	t.Sync = "uncertain"
	if action == "publish" {
		me, e := self(ctx, cli, account)
		if !mayCreate() {
			t.Sync = "local"
			return errors.New("同步已取消，待办保存在本机。")
		}
		if e != nil {
			t.Sync = "failed"
			return e
		}
		args := []string{"todo", "task", "create", "--title", t.Draft.Title, "--executors", me.user, "--priority", strconv.Itoa(t.Draft.Priority)}
		if t.Draft.Due > 0 {
			args = append(args, "--due", time.UnixMilli(t.Draft.Due).Format(time.RFC3339))
		}
		res, e := runJSON(ctx, cli, account, args...)
		if e != nil {
			return fmt.Errorf("可能已创建，请核对后再操作。%w", e)
		}
		t.Remote = field(remoteObject(res), "taskId", "todoTaskId")
		if t.Remote == "" {
			return errors.New("钉钉未返回稳定任务编号，可能已创建。请先核对。")
		}
	}
	if t.Remote == "" {
		// Search is evidence for reconciliation only. Even a single title match is
		// not proof of identity. Do not bind to it or mutate the remote task.
		res, e := runJSON(ctx, cli, account, "todo", "+search", "--query", t.Draft.Title)
		if e != nil {
			return e
		}
		m := object(res)
		items, ok := rows(res, "todos")
		if !ok || m["complete"] != true {
			return errors.New("无法完整核对，请打开钉钉检查")
		}
		count := 0
		for _, item := range items {
			if field(remoteObject(item), "title", "subject") == t.Draft.Title {
				count++
			}
		}
		if count > 0 {
			return fmt.Errorf("发现 %d 条同名钉钉待办，请在钉钉核对。不会重复创建。", count)
		}
		return errors.New("没有发现同名待办。请在钉钉确认没有创建后，再恢复为本地待办。")
	}
	detail, e := getRemote(ctx, cli, account, t.Remote)
	if e != nil {
		return e
	}
	done, known := doneFlag(detail)
	if action == "publish" && field(detail, "subject", "title") != t.Draft.Title {
		return errors.New("已返回任务编号，但标题不一致。请核对钉钉待办。")
	}
	if action == "done" || action == "reopen" {
		if !known || field(detail, "subject", "title") != t.Draft.Title {
			return errors.New("云端状态或标题已变化，请先核对再操作")
		}
		want := action == "done"
		if done != want {
			if _, e = runJSON(ctx, cli, account, "todo", "task", "done", "--task-id", t.Remote, "--status", strconv.FormatBool(want)); e != nil {
				return e
			}
			detail, e = getRemote(ctx, cli, account, t.Remote)
			if e != nil {
				return e
			}
			done, known = doneFlag(detail)
			if !known || done != want {
				return errors.New("钉钉完成状态未能核实，请稍后核对")
			}
		}
	}
	if known {
		t.Done = done
	} else if action != "publish" {
		return errors.New("未能核实钉钉任务的完成状态")
	}
	t.Draft = remoteDraft(detail, t.Draft)
	return nil
}

type PullResult struct {
	Count    int  `json:"count"`
	Complete bool `json:"complete"`
	Skipped  int  `json:"skipped"`
}

// Pull imports only the user's outstanding personal tasks on demand. A task
// disappearing from this set is never interpreted as a completed task.
func (s *Service) Pull(ctx context.Context, account string) (PullResult, error) {
	ctx, release, err := s.hold(ctx, account)
	if err != nil {
		return PullResult{}, err
	}
	defer release()
	s.remoteMu.Lock()
	defer s.remoteMu.Unlock()
	out := PullResult{}
	cli, e := s.connection(account)
	if e != nil {
		return out, e
	}
	res, e := runJSON(ctx, cli, account, "todo", "+get-my-tasks", "--status", "false", "--all")
	if e != nil {
		return out, e
	}
	items, ok := rows(res, "todos")
	if !ok {
		return out, errors.New("钉钉待办列表返回不完整")
	}
	out.Complete = object(res)["complete"] == true && object(res)["hasMore"] != true
	e = s.mutate(account, func(p *bolt.Bucket) error {
		b := p.Bucket(jobs)
		index := map[string]Task{}
		if e := each(b, func(t Task) error {
			if t.Remote != "" {
				index[t.Remote] = t
			}
			return nil
		}); e != nil {
			return e
		}
		seenIDs := map[string]bool{}
		for _, raw := range items {
			m := remoteObject(raw)
			id := remoteID(m)
			if done, _ := doneFlag(m); id == "" || field(m, "subject", "title") == "" || done {
				out.Skipped++
				continue
			}
			if seenIDs[id] {
				continue
			}
			seenIDs[id] = true
			t, ok := index[id]
			if !ok {
				t = makeTask("", Draft{Priority: 20}, false, time.Now().UnixMilli())
				t.Remote = id
			}
			t.Draft = remoteDraft(m, t.Draft)
			t.Done = false
			t.Sync = "synced"
			t.Problem = ""
			t.Revision++
			if e := put(b, []byte(t.ID), t); e != nil {
				return e
			}
			out.Count++
		}
		return nil
	})
	return out, e
}
