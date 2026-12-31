package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"
)

// Playwright owns worker replacement, browser fixtures and reporting. A worker
// requests a slot before setting up the page, and onTestEnd returns it. All
// scheduling and the corresponding case transitions are guarded by runMu.
type scheduler struct {
	limit, used int
	last        string
}

type ticket struct {
	index, worker int
	ready         chan struct{}
}

func (w *Workbench) dispatch() { w.dispatchSlot(false) }

// Never block runMu on another project's slot. A pending request competes
// once per workspace, then the existing round robin chooses the next batch.
func (w *Workbench) dispatchSlot(reserved bool) {
 defer func(){ if reserved { <-w.work.server.slots } }()
	for w.slots.used < w.slots.limit && len(w.tasks) > 0 {
		start := slices.IndexFunc(w.tasks, func(t *task) bool { return t.run.ID == w.slots.last }) + 1
		var next *task
		for i := range w.tasks {
			t := w.tasks[(start+i)%len(w.tasks)]
			if t.run.Status == "running" && len(t.queue) > 0 && len(t.held) < t.run.Workers {
				next = t
				break
			}
		}
		if next == nil {
			return
		}
		if w.work != nil {
 if !reserved {
 if !w.work.waiting {
 w.work.waiting=true
 go func(){
 w.work.server.slots<-struct{}{}
 w.runMu.Lock()
 defer w.runMu.Unlock()
 w.work.waiting=false
 w.dispatchSlot(true)
 }()
 }
 return
 }
 reserved=false
 }
 q := next.queue[0]
		next.queue = next.queue[1:]
		w.slots.last = next.run.ID
		w.slots.used++
		next.held[q.index] = true
		msg := next.apply(event{Type: "begin", Index: q.index, EgoSpace: q.worker})
		next.checkpoint(q.index)
		if next.logLine != nil {
			next.logLine(msg)
		}
		close(q.ready)
	}
}

func (w *Workbench) release(t *task, index int) {
	w.boardVersion++
	if t.held[index] {
		delete(t.held, index)
		w.slots.used--
 if w.work!=nil {<-w.work.server.slots}
	}
	t.queue = slices.DeleteFunc(t.queue, func(q *ticket) bool { return q.index == index })
	w.dispatch()
}

func (w *Workbench) enqueue(t *task, q *ticket) bool {
	w.runMu.Lock()
	defer w.runMu.Unlock()
	if t.run.Status != "running" || q.index < 0 || q.index >= len(t.run.Cases) || t.run.Cases[q.index].Status != "pending" || slices.ContainsFunc(t.queue, func(other *ticket) bool { return other.index == q.index }) {
		return false
	}
	if t.run.Browser == "ego" {
		if q.worker < 1 || q.worker > t.run.Workers {
			return false
		}
	} else {
		q.worker = 0
	}
	w.boardVersion++
	t.queue = append(t.queue, q)
	w.dispatch()
	return true
}

// A separate, private per-batch endpoint means workers cannot take slots on
// behalf of another batch. The reporter remains the sole source of completion.
func (w *Workbench) gate(ctx context.Context, t *task) (string, func(), error) {
	l, err := listenLocal("slots", "gate")
	if err != nil {
		return "", nil, errors.New("无法创建并行调度通道")
	}
	ctx, cancel := context.WithCancel(ctx)
	var workers sync.WaitGroup
	workers.Go(func() {
		for {
			conn, err := l.Accept()
			if err != nil {
				return
			}
			workers.Go(func() {
				defer conn.Close()
				_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
				var req struct{ Index, Worker int }
				if json.NewDecoder(io.LimitReader(conn, 256)).Decode(&req) != nil {
					return
				}
				q := &ticket{index: req.Index, worker: req.Worker, ready: make(chan struct{})}
				if !w.enqueue(t, q) {
					return
				}
				select {
				case <-ctx.Done():
					return
				case <-q.ready:
					if ctx.Err() == nil {
						_, _ = io.WriteString(conn, "go\n")
					}
				}
			})
		}
	})
	return l.Addr().String(), func() {
		cancel()
		l.Close()
		workers.Wait()
		w.runMu.Lock()
		t.queue = nil
		w.boardVersion++
		w.slots.used -= len(t.held)
 if w.work!=nil { for range t.held {<-w.work.server.slots} }
		clear(t.held)
		w.dispatch()
		w.runMu.Unlock()
	}, nil
}

func (w *Workbench) setLimit(n int) {
	w.runMu.Lock()
	defer w.runMu.Unlock()
	w.boardVersion++
	w.slots.limit = n
	w.dispatch()
}

// Called once by the process holding the workspace lock, before accepting
// clients. Completed cases keep their original status, even after a crash.
func (w *Workbench) recoverRuns() error {
	root := filepath.Join(w.home, "runs")
	dirs, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	for _, d := range dirs {
		if !d.IsDir() {
			continue
		}
		dir := filepath.Join(root, d.Name())
		path := filepath.Join(dir, "progress.json")
		if !fileExists(path) {
			continue
		}
		if fileExists(filepath.Join(dir, "result.json")) {
			clearProgress(dir)
			continue
		}
		var run Run
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if json.Unmarshal(data, &run) != nil || run.ID != d.Name() {
			return errors.New("工作台进度文件已损坏，请检查运行记录")
		}
		if err := readCheckpoints(dir, &run); err != nil {
			return err
		}
		run.Status = "interrupted"
		run.Error = "后台服务异常退出，未完成的用例已中断，不会自动重试"
		if info, e := os.Stat(path); e == nil {
			run.Duration = max(run.Duration, info.ModTime().UnixMilli()-run.Started)
		}
		for i, c := range run.Cases {
			_ = os.Remove(filepath.Join(dir, fmt.Sprintf("flow-%d.json", i)))
			if c.Status == "running" || c.Status == "pending" {
				run.Cases[i].Status = "interrupted"
			}
			run.Cases[i].closeSteps()
			run.Cases[i].Screenshot = fileExists(filepath.Join(dir, shotName(i)))
		}
		if run.Browser == "ego" && egoBinary() != "" {
			if e := newEgoPool(run.ID, run.Workers).finish(); e != nil {
				run.Error += "。" + e.Error()
			}
		}
		_ = os.Remove(filepath.Join(dir, "checks.json"))
		_ = os.Remove(filepath.Join(dir, "input.json"))
		run.Report = makeReport(dir, run) == nil
		if err = writeJSON(filepath.Join(dir, "result.json"), run); err != nil {
			return err
		}
		clearProgress(dir)
	}
	return nil
}
