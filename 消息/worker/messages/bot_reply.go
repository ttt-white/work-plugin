package messages

import (
	"slices"
	"time"
)

// Only these public milestones travel to the UI. Prompt fragments, model
// reasoning, command arguments, outputs and filenames never enter this log.
type BotReplyActivity struct {
	QuoteSeq  int64    `json:"quoteSeq"`
	Steps     []string `json:"steps"`
	Total     int      `json:"total"`
	Commands  int      `json:"commands"`
	Searches  int      `json:"searches"`
	ElapsedMS int64    `json:"elapsedMs"`
}

type botReplyRecorder struct {
	card     *BotCardSpec
	review   bool
	summary  bool
	store    *botStore
	started  time.Time
	activity BotReplyActivity
	seen     map[string]bool
	writing  bool
}

func (s *botStore) startReply(id string) *botReplyRecorder {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.sending[id] != nil {
		return nil
	}
	if s.sending == nil {
		s.sending = make(map[string]*botReplyRecorder)
	}
	r := &botReplyRecorder{store: s, started: time.Now(), seen: make(map[string]bool)}
	s.sending[id] = r
	return r
}
func (s *botStore) finishReply(id string) {
	s.mu.Lock()
	delete(s.sending, id)
	s.mu.Unlock()
	s.signal()
}
func (s *botStore) replySnapshot(id string) *BotReplyActivity {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.sending[id]
	if r == nil || r.activity.QuoteSeq == 0 {
		return nil
	}
	activity := r.activity
	activity.Steps = slices.Clone(activity.Steps)
	activity.ElapsedMS = time.Since(r.started).Milliseconds()
	return &activity
}
func (r *botReplyRecorder) begin(seq int64) {
	r.store.mu.Lock()
	r.activity.QuoteSeq = seq
	r.store.mu.Unlock()
	r.step("读取当前消息和对话记录")
}
func (r *botReplyRecorder) step(name string) {
	r.store.mu.Lock()
	a := &r.activity
	a.Total++
	if len(a.Steps) == 48 {
		a.Steps = a.Steps[1:]
	}
	a.Steps = append(a.Steps, name)
	r.store.mu.Unlock()
	r.store.signal()
}

func (r *botReplyRecorder) update(out backgroundResult) {
	r.store.mu.Lock()
	name := ""
	if e := out.tool; e != nil {
		// Each provider can emit start, output and end for the same call.
		if e.CallID != "" && r.seen[e.CallID] {
			r.store.mu.Unlock()
			return
		}
		if e.CallID != "" {
			r.seen[e.CallID] = true
		}
		switch e.Kind {
		case "run":
			name = "执行命令"
			r.activity.Commands++
		case "search", "web_search":
			name = "搜索资料"
			r.activity.Searches++
		case "read":
			name = "读取资料"
		default:
			name = "调用工具"
		}
	} else if out.output != "" && !r.writing {
		r.writing = true
		name = "整理回复"
	}
	r.store.mu.Unlock()
	if name != "" {
		r.step(name)
	}
}
