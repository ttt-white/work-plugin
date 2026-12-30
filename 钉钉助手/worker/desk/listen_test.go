package desk

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestListenerLifecycle(t *testing.T) {
	h := setup(t)
	h.connect(t)
	for _, mode := range []string{"smart", "inbox", "all"} {
		bad := Rule{Kind: "group", Name: "群聊", Mode: mode, Enabled: true}
		if h.SaveRule(account, bad) == nil {
			t.Fatal("missing stable id")
		}
	}
	dup := h.view(t).Rules[0]
	dup.ID = ""
	if h.SaveRule(account, dup) == nil {
		t.Fatal("duplicate rule")
	}
	extra := Rule{Name: "订单", Kind: "at-me", Keywords: "报价，订单", Mode: "smart", Enabled: true}
	requireOK(t, h.SaveRule(account, extra))
	requireOK(t, h.Start(account))
	if e := h.Start(account); e == nil {
		t.Fatal("double start")
	}
	if !errors.Is(h.SaveRule(account, extra), errBusy) || !errors.Is(h.Choose(second), errBusy) || !errors.Is(h.Demo(true), errBusy) {
		t.Fatal("modified account or rules while listening")
	}
	v := h.wait(t, func(v Snapshot) bool { return len(v.Messages) == 2 && v.Streams[0].Skipped == 2 })
	if len(v.Streams) != 1 || v.Streams[0].State != "ready" || v.Streams[0].Received != 2 || v.Streams[0].Last == 0 || len(v.Tasks) != 1 || v.Tasks[0].Sync != "local" {
		t.Fatal(v)
	}
	if v.Messages[1].Rule != "订单" || v.Messages[1].Person != "person01" || v.Messages[1].Read || v.Tasks[0].Draft.Priority != 40 {
		t.Error(v.Messages)
	}
	requireOK(t, h.Stop(t.Context(), account))
	if h.view(t).Running || strings.Contains(h.log(), "todo") || strings.Contains(h.log(), "messages-send") {
		t.Fatal(h.log())
	}
	stops, e := os.ReadFile(filepath.Join(h.dir, "stops"))
	requireOK(t, e)
	if string(stops) != "at-me\n" {
		t.Fatal(string(stops))
	}
	requireOK(t, h.Start(account))
	v = h.wait(t, func(v Snapshot) bool { return v.Streams[0].Skipped == 4 })
	if len(v.Messages) != 2 || len(v.Tasks) != 1 || v.Streams[0].Received != 0 {
		t.Fatal("replay not suppressed", v)
	}
	requireOK(t, h.Stop(t.Context(), account))
	requireOK(t, h.Stop(t.Context(), account))
	for _, r := range v.Rules {
		requireOK(t, h.DeleteRule(account, r.ID))
	}
	if h.Start(account) == nil {
		t.Fatal("started without enabled rules")
	}
}
func TestOwnMessagesFollowRules(t *testing.T) {
	for _, mode := range []string{"smart", "all", "inbox"} {
		t.Run(mode, func(t *testing.T) {
			h := setup(t)
			h.connect(t)
			h.mode(t, "self-message")
			atMe := h.view(t).Rules[0]
			atMe.Keywords, atMe.Mode = "看一下", mode
			requireOK(t, h.SaveRule(account, atMe))
			requireOK(t, h.SaveRule(account, Rule{Name: "指定群请求", Kind: "group", Target: "group-1", Label: "测试群", Keywords: "看一下", Mode: mode, Enabled: true}))
			requireOK(t, h.Start(account))
			v := h.wait(t, func(v Snapshot) bool {
				return len(v.Streams) == 2 && v.Streams[0].Received+v.Streams[0].Skipped == 4 && v.Streams[1].Received+v.Streams[1].Skipped == 4
			})
			requireOK(t, h.Stop(t.Context(), account))
			if len(v.Messages) != 1 || v.Messages[0].Person != "self-open" || v.Messages[0].Rule != "指定群请求" || !strings.Contains(v.Messages[0].Body, "看一下 cps") {
				t.Fatal("own keyword message was filtered or duplicated", v.Messages, v.Streams)
			}
			want := 1
			if mode == "inbox" {
				want = 0
			}
			if len(v.Tasks) != want {
				t.Fatal("own message did not follow task mode", v.Tasks)
			}
			if want > 0 && (v.Tasks[0].Source != v.Messages[0].ID || v.Tasks[0].Sync != "local" || v.Tasks[0].Draft.Title != "看一下 cps 的 工位为啥不能 创建成功") {
				t.Fatal(v.Tasks[0])
			}
			requireOK(t, h.Start(account))
			v = h.wait(t, func(v Snapshot) bool { return v.Streams[0].Skipped == 4 && v.Streams[1].Skipped == 4 })
			requireOK(t, h.Stop(t.Context(), account))
			if len(v.Messages) != 1 || len(v.Tasks) != want || v.Streams[0].Received+v.Streams[1].Received != 0 {
				t.Fatal("own message replay created duplicates", v)
			}
			if strings.Contains(h.log(), "messages-send") || strings.Contains(h.log(), `"create"`) {
				t.Fatal("listener sent a reply or published without auto sync", h.log())
			}
		})
	}
}

func TestListenPermissionsAndCancellation(t *testing.T) {
	for mode, expected := range map[string]string{"early-error": "登录", "fail": "权限"} {
		t.Run(mode, func(t *testing.T) {
			h := setup(t)
			h.connect(t)
			h.mode(t, mode)
			requireOK(t, h.Start(account))
			v := h.wait(t, func(v Snapshot) bool { return !v.Running })
			if len(v.Messages) != 0 || len(v.Streams) != 1 || v.Streams[0].State != "error" || !strings.Contains(v.Streams[0].Problem, expected) {
				t.Fatal(v)
			}
		})
	}
	h := setup(t)
	h.connect(t)
	h.mode(t, "wait")
	requireOK(t, h.Start(account))
	h.wait(t, func(v Snapshot) bool { return strings.Contains(h.log(), "+listen-im") })
	requireOK(t, h.Stop(t.Context(), account))
	if v := h.view(t); v.Running || v.Stopping || len(v.Messages) > 0 || v.Streams[0].State != "stopped" {
		t.Fatal(v)
	}
}
func TestConcurrentListenersAndClose(t *testing.T) {
	h := setup(t)
	h.connect(t)
	for _, r := range []Rule{
		{Name: "A", Kind: "group", Target: "group-1", Label: "设计组"},
		{Name: "B", Kind: "sender", Target: "person01", Label: "小冯"},
		{Name: "C", Kind: "all-direct"}, {Name: "D", Kind: "all-group"},
	} {
		r.Mode = "smart"
		r.Enabled = true
		requireOK(t, h.SaveRule(account, r))
	}
	requireOK(t, h.Start(account))
	v := h.wait(t, func(v Snapshot) bool { return len(v.Messages) == 10 && len(v.Tasks) == 5 })
	if len(v.Streams) != 5 {
		t.Fatal(v.Streams)
	}
	for _, m := range v.Messages {
		if m.Rule != "B" {
			t.Error(m.Rule)
		}
	}
	h.shutdown()
	stops, e := os.ReadFile(filepath.Join(h.dir, "stops"))
	requireOK(t, e)
	if n := len(strings.Fields(string(stops))); n != 5 {
		t.Fatal(n, string(stops))
	}
}
func TestMessageFilters(t *testing.T) {
	origin := Rule{Kind: "group", Target: "g1", Name: "主群", Label: "用户讨论", Mode: "inbox", Enabled: true}
	sender := Rule{Kind: "sender", Target: "o1", Name: "我的同事", Mode: "all", Keywords: "SaaS, 销售", Enabled: true}
	data := obj{"conversation_id": "g1", "message_id": "m1", "sender": "示例人", "sender_open_dingtalk_id": "o1", "content": obj{"text": "saas 续费"}, "create_time": "2026-12-31T15:00:00+08:00"}
	wrap := func(typ string) []byte {
		inner, _ := json.Marshal(data)
		raw, _ := json.Marshal(obj{"event_type": typ, "type": "event", "data": string(inner)})
		return raw
	}
	parse := func(typ string) (Message, string, string) {
		return parseEvent(wrap(typ), origin, []Rule{origin, sender})
	}
	const group = "user_im_message_receive_group"
	m, k, mode := parse(group)
	if k != "g1\x00m1" || m.Rule != "我的同事" || m.Origin != "用户讨论" || m.Time != dateAt(1, 15, 0) || mode != "all" {
		t.Fatal(m, k, mode)
	}
	data["content"] = "你好"
	m, _, mode = parse(group)
	if m.Rule != "主群" || mode != "inbox" {
		t.Fatal(m, mode)
	}
	if _, key, _ := parse("user_im_message_receive_user"); key != "" {
		t.Fatal("accepted event from a different scope")
	}
	if _, key, _ := parse("user_im_message_recall_group"); key != "" {
		t.Fatal("recall collected")
	}
	data["conversation_id"] = "g2"
	if _, key, _ := parse(group); key != "" {
		t.Fatal("wrong group")
	}
	data["conversation_id"] = "g1"
	delete(data, "message_id")
	if _, key, _ := parse(group); key != "" {
		t.Fatal("missing message id")
	}
	if !slices.Equal(argsFor(account, origin), []string{"--profile", account, "event", "+listen-im", "--kind", "group", "--events", "message", "--chat-id", "g1", "--format", "ndjson"}) {
		t.Fatal(argsFor(account, origin))
	}
	if got := argsFor(account, sender); !slices.Contains(got, "--open-dingtalk-id") || !slices.Contains(got, "o1") {
		t.Fatal(got)
	}
	if timestamp("1798272000") != 1798272000000 || timestamp("not a timestamp") != 0 {
		t.Fatal("timestamp")
	}
}
func TestStreamFraming(t *testing.T) {
	var lines []string
	dst := &lineSink{line: func(p []byte) { lines = append(lines, string(p)) }}
	for _, part := range [][]byte{[]byte("a\nb"), []byte("c\n"), bytes.Repeat([]byte{'x'}, (2<<20)+1), []byte("d\ne\n\n")} {
		n, e := dst.Write(part)
		requireOK(t, e)
		if n != len(part) {
			t.Fatal(n)
		}
	}
	if !slices.Equal(lines, []string{"a", "bc", "", "e"}) {
		t.Fatal(len(lines))
	}
}
func TestDiscoveryAndAuthorization(t *testing.T) {
	h := setup(t)
	h.connect(t)
	for _, kind := range []string{"sender", "group"} {
		for _, q := range []string{"", "示例"} {
			r, e := h.FindTargets(t.Context(), account, kind, q, "")
			requireOK(t, e)
			if len(r.Items) != 2 || r.More || r.Items[0].ID == "" || r.Items[0].Name == "" {
				t.Fatal(r)
			}
		}
	}
	requireOK(t, h.CheckLogin(t.Context(), account))
	h.mode(t, "expired")
	if h.CheckLogin(t.Context(), account) == nil {
		t.Fatal("expired status passed")
	}
	requireOK(t, h.Login(t.Context(), account, true))
	if !strings.Contains(h.log(), "--intl") {
		t.Fatal("missing international region")
	}
	if _, e := h.FindTargets(t.Context(), second, "group", "", ""); !errors.Is(e, errStale) {
		t.Fatal(e)
	}
	if strings.Contains(problem("denied secret: private-value"), "private-value") {
		t.Fatal("raw data exposed")
	}
	ctx := t.Context()
	start := time.Now()
	if _, e := runJSON(ctx, "", account, "test"); e == nil || time.Since(start) > time.Second {
		t.Fatal(e)
	}
}
