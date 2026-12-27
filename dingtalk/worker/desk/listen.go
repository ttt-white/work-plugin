package desk

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	bolt "go.etcd.io/bbolt"
)

type session struct {
	ctx          context.Context
	cancel       context.CancelFunc
	done         chan struct{}
	account, cli string
	selfOpenID   string
	rules        []Rule
}

var messageEvents = map[string]string{
	"at-me":      "user_im_message_receive_at",
	"sender":     "user_im_message_receive_user",
	"group":      "user_im_message_receive_group",
	"all-direct": "user_im_message_receive_o2o_all",
	"all-group":  "user_im_message_receive_group_all",
}

func argsFor(account string, r Rule) []string {
	args := []string{"--profile", account, "event", "+listen-im", "--kind", r.Kind, "--events", "message"}
	switch r.Kind {
	case "group":
		args = append(args, "--chat-id", r.Target)
	case "sender":
		args = append(args, "--open-dingtalk-id", r.Target)
	}
	return append(args, "--format", "ndjson")
}

// A group may have several keyword rules, but needs only one consumer.
// Never broaden an explicit group selection to all-group.
func planListeners(rules []Rule) (enabled, sources []Rule, err error) {
	seen := map[string]bool{}
	for _, rule := range rules {
		if !rule.Enabled {
			continue
		}
		if e := rule.normalize(); e != nil {
			return nil, nil, e
		}
		for _, r := range rule.sources() {
			enabled = append(enabled, r)
			if !seen[r.scope()] {
				seen[r.scope()] = true
				sources = append(sources, r)
				if len(sources) > maxStreams {
					return nil, nil, fmt.Errorf("最多同时监听 %d 个来源，请减少群聊或停用部分规则", maxStreams)
				}
			}
		}
	}
	return enabled, sources, nil
}
func (s *Service) Start(account string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e := s.check(account); e != nil {
		return e
	}
	if s.loggingIn {
		return errBusy
	}
	if s.running != nil {
		return errors.New("监听仍在运行")
	}
	if !s.connected(account) {
		return errors.New("请在设置中选择已登录的钉钉账号")
	}
	var rules []Rule
	if e := s.db.View(func(tx *bolt.Tx) error { return get(tx.Bucket([]byte(account)), rulesKey, &rules) }); e != nil {
		return e
	}
	enabled, sources, err := planListeners(rules)
	if err != nil {
		return err
	}
	streams := make([]Stream, len(sources))
	for i, r := range sources {
		streams[i] = Stream{Scope: r.scope(), State: "starting"}
	}
	if len(enabled) == 0 {
		return errors.New("请先启用至少一条监听规则")
	}
	ctx, cancel := context.WithCancel(s.ctx)
	run := &session{ctx: ctx, cancel: cancel, account: account, cli: s.cli, rules: enabled, done: make(chan struct{})}
	s.running = run
	s.streams = streams
	s.wg.Go(func() {
		// Some group feeds include outgoing messages. Prefer a verified OpenID,
		// without making contact permissions a prerequisite for listening.
		lookup, done := context.WithTimeout(ctx, 8*time.Second)
		me, _ := self(lookup, run.cli, account)
		done()
		run.selfOpenID = me.open
		var group sync.WaitGroup
		for i, r := range sources {
			if ctx.Err() != nil {
				s.status(run, i, "stopped", "")
				continue
			}
			group.Go(func() { s.stream(run, i, r) })
		}
		group.Wait()
		cancel()
		s.mu.Lock()
		if s.running == run {
			s.running = nil
			s.stopping = false
		}
		close(run.done)
		s.mu.Unlock()
		s.changed()
	})
	return nil
}
func (s *Service) Stop(ctx context.Context, account string) error {
	s.mu.Lock()
	if e := s.check(account); e != nil {
		s.mu.Unlock()
		return e
	}
	run := s.running
	if run == nil {
		s.mu.Unlock()
		return nil
	}
	s.stopping = true
	run.cancel()
	s.mu.Unlock()
	s.changed()
	select {
	case <-run.done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(8 * time.Second):
		return errors.New("正在等待 dws 清理本次订阅，请稍候")
	}
}
func (s *Service) status(run *session, i int, state, msg string) {
	s.mu.Lock()
	if s.running == run && !(state == "stopped" && s.streams[i].Problem != "") {
		s.streams[i].State = state
		s.streams[i].Problem = msg
	}
	s.mu.Unlock()
	s.changed()
}

// Discard only an oversized line and resume at the next delimiter. A broken
// envelope must never terminate a listener or poison subsequent events.
type lineSink struct {
	pending []byte
	drop    bool
	line    func([]byte)
}

func (l *lineSink) Write(data []byte) (int, error) {
	n := len(data)
	for len(data) > 0 {
		before, rest, ok := bytes.Cut(data, []byte{'\n'})
		data = rest
		if len(l.pending)+len(before) > 2<<20 {
			l.drop = true
			l.pending = nil
		}
		if !l.drop {
			l.pending = append(l.pending, before...)
		}
		if ok {
			if l.drop {
				l.line(nil)
			} else if len(l.pending) > 0 {
				l.line(l.pending)
			}
			l.drop = false
			l.pending = nil
		}
	}
	return n, nil
}
func (s *Service) stream(run *session, i int, rule Rule) {
	ctx, cancel := context.WithCancel(run.ctx)
	defer cancel()
	cmd := exec.CommandContext(ctx, run.cli, argsFor(run.account, rule)...)
	stdin, e := cmd.StdinPipe()
	if e != nil {
		s.status(run, i, "error", "无法连接 dws 输入流")
		return
	}
	defer stdin.Close()
	// Keep stdin alive during the subscription. The CLI removes only this
	// consumer on a graceful exit; never stop another application's dws bus.
	cmd.Cancel = func() error {
		_ = stdin.Close()
		if runtime.GOOS == "windows" {
			return nil
		}
		return cmd.Process.Signal(syscall.SIGTERM)
	}
	ready := make(chan struct{})
	// stderr and stdout are drained concurrently. Hold a small amount of raw
	// output until the ready marker, so an immediate exit with diagnostics
	// on stdout cannot block Wait. Never interpret pre-ready output on failure.
	var gate sync.Mutex
	started := false
	var pending [][]byte
	var held int
	var diag string
	cmd.Stderr = &lineSink{line: func(line []byte) {
		t := strings.TrimSpace(string(line))
		if strings.HasPrefix(t+" ", "[event] ready event_key="+messageEvents[rule.Kind]+" ") {
			gate.Lock()
			if !started {
				started = true
				s.status(run, i, "ready", "")
				close(ready)
				for _, data := range pending {
					s.receive(run, i, rule, data)
				}
				pending = nil
			}
			gate.Unlock()
		} else if t != "" {
			if message := problem(t); diag == "" || message != problem("") {
				diag = message
			}
		}
	}}
	cmd.Stdout = &lineSink{line: func(line []byte) {
		gate.Lock()
		defer gate.Unlock()
		if ctx.Err() != nil {
			return
		}
		if started {
			s.receive(run, i, rule, line)
			return
		}
		if len(pending) < 64 && held+len(line) <= 2<<20 {
			pending = append(pending, bytes.Clone(line))
			held += len(line)
		}
	}}
	if e = cmd.Start(); e != nil {
		if run.ctx.Err() != nil {
			s.status(run, i, "stopped", "")
			return
		}
		s.status(run, i, "error", "无法启动 dws，请刷新账号并检查安装路径")
		return
	}
	finished := make(chan error, 1)
	exited := make(chan struct{})
	go func() { finished <- cmd.Wait(); close(exited) }()
	timeout := time.NewTimer(45 * time.Second)
	defer timeout.Stop()
	timedOut := false
	select {
	case <-ready:
		select {
		case e = <-finished:
		case <-ctx.Done():
		}
	case e = <-finished:
	case <-timeout.C:
		timedOut = true
		cancel()
	case <-ctx.Done():
	}
	if ctx.Err() != nil {
		// Stop remains observable until the child has drained. On app exit bound
		// the wait without sending SIGKILL or stopping the shared event bus.
		select {
		case <-exited:
		case <-s.ctx.Done():
			select {
			case <-exited:
			case <-time.After(8 * time.Second):
				return
			}
		}
	}
	if run.ctx.Err() != nil {
		s.status(run, i, "stopped", "")
		return
	}
	if timedOut {
		diag = "等待 dws 就绪超时，请检查钉钉授权和网络。"
	} else if diag == "" && e != nil {
		diag = "dws 异常退出，请检查当前账号的消息订阅权限。"
	}
	s.status(run, i, "error", first(diag, "消息流已断开，请检查后重新启动监听。"))
}
func timestamp(raw string) int64 {
	if n, e := strconv.ParseInt(raw, 10, 64); e == nil && n > 0 {
		if n < 100000000000 {
			n *= 1000
		}
		if n < 32503680000000 {
			return n
		}
	}
	if t, e := time.Parse(time.RFC3339Nano, raw); e == nil {
		return t.UnixMilli()
	}
	return 0
}

// Select the narrowest matching source first, then keyword-specific rules.
// Identical messages received by overlapping subscriptions share a replay key.
func parseEvent(data []byte, origin Rule, rules []Rule) (Message, string, string) {
	empty := Message{}
	m := object(decode(data))
	if m == nil {
		return empty, "", ""
	}
	inner := m["data"]
	if raw, ok := inner.(string); ok {
		inner = decode([]byte(raw))
	}
	for k, v := range object(inner) {
		m[k] = v
	}
	typ := field(m, "type")
	if typ == "event" || typ == "" {
		typ = field(m, "event_type", "eventKey")
	}
	if typ == "" || typ != messageEvents[origin.Kind] {
		return empty, "", ""
	}
	id := field(m, "message_id", "messageId")
	sender := field(m, "sender_open_dingtalk_id", "senderOpenDingTalkId")
	cid := field(m, "conversation_id", "conversationId")
	body := field(m, "content", "text")
	if body == "" {
		body = field(object(m["content"]), "text", "content")
	}
	if id == "" || sender == "" || cid == "" || body == "" || len(cid)+len(id)+len(sender) > 2048 || strings.ContainsAny(cid+id+sender, "\x00\r\n") {
		return empty, "", ""
	}
	if origin.Kind == "group" && cid != origin.Target || origin.Kind == "sender" && sender != origin.Target {
		return empty, "", ""
	}
	best := -1
	var rule Rule
	chat := field(m, "conversation_name", "conversationName", "chat_name", "chatName")
	for _, r := range rules {
		if !r.Enabled {
			continue
		}
		weight := 0
		switch {
		case r.Kind == "group" && r.Target == cid:
			weight = 6
			chat = r.Label
		case r.Kind == "sender" && r.Target == sender:
			weight = 8
		case r.Kind == origin.Kind && r.Target == origin.Target:
			weight = 2
			if r.Kind == "at-me" {
				weight = 4
			}
		default:
			continue
		}
		if r.Keywords != "" {
			weight++
		}
		if weight > best && r.accepts(body) {
			rule = r
			best = weight
		}
	}
	if best < 0 {
		return empty, "", ""
	}
	name := field(m, "sender", "senderName", "sender_name")
	if rule.Kind == "sender" {
		name = first(name, rule.Label)
	}
	if strings.Contains(typ, "o2o") {
		chat = "单聊"
	} else if origin.Kind == "sender" && chat == "" {
		chat = "指定联系人"
	} else if chat == "" {
		chat = "群聊"
		if origin.Kind == "at-me" {
			chat = "群聊 · @我"
		}
	}
	when := timestamp(field(m, "create_time", "createTime", "event_time", "eventTime", "timestamp"))
	if when == 0 {
		when = time.Now().UnixMilli()
	}
	return Message{Time: when, Sender: limited(first(name, "未命名联系人"), 90), Person: sender, Chat: cid, Origin: limited(chat, 100), Rule: rule.Name, Body: limited(body, 8000)}, cid + "\x00" + id, rule.Mode
}
func (s *Service) receive(run *session, i int, origin Rule, line []byte) {
	m, key, mode := parseEvent(line, origin, run.rules)
	if run.selfOpenID != "" && m.Person == run.selfOpenID {
		key = ""
	}
	s.mu.Lock()
	if s.running != run || run.ctx.Err() != nil || s.closing {
		s.mu.Unlock()
		return
	}
	feed := &s.streams[i]
	var tasks []Task
	var pref Preferences
	if key != "" {
		err := s.update(run.account, func(p *bolt.Bucket) error {
			if err := get(p, prefsKey, &pref); err != nil {
				return err
			}
			var e error
			tasks, e = record(p, m, key, mode)
			return e
		})
		if err != nil {
			feed.State = "error"
			feed.Problem = "无法保存新消息，已停止监听。请检查磁盘空间。"
			run.cancel()
			s.mu.Unlock()
			s.changed()
			return
		}
	}
	if tasks == nil {
		feed.Skipped++
	} else {
		feed.Received++
		feed.Last = time.Now().UnixMilli()
	}
	if pref.AutoSync && len(tasks) > 0 {
		s.enqueueLocked(run, tasks)
	}
	s.mu.Unlock()
	s.changed()
	if len(tasks) > 0 && pref.Notify && s.alert != nil {
		s.alert(len(tasks))
	}
}
