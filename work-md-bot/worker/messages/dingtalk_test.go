package messages

import (
	"strings"
	"testing"
)

func TestBotTodoParsing(t *testing.T) {
	v, e := parseDingTalkTodos([]byte(`{"data":{"complete":true,"count":3,"tasks":[{"taskId":"1","subject":"A","done":false,"dueTime":"1798499269814"},{"taskId":"1","done":false},{"id":"2","title":"B","status":"undone"}]}}`))
	if e != nil || v.Partial || len(v.Items) != 2 || v.Items[1].Due != 1798499269814 || v.Items[0].Title != "B" {
		t.Fatal(v, e)
	}
	for _, s := range []string{`{"error":{},"tasks":[],"count":0}`, `{"success":false,"data":{"tasks":[],"count":0}}`, `{}`, `{"tasks":null,"count":0}`, `{"data":{"ok":false}}`} {
		if _, e := parseDingTalkTodos([]byte(s)); e == nil {
			t.Fatal(s)
		}
	}
	for _, s := range []string{`{"count":0,"tasks":[]}`, `{"count":1,"complete":true,"tasks":[{"taskId":"a"}]}`, `{"complete":false,"count":0,"tasks":[]}`, `{"complete":true,"count":0,"tasks":[],"hasMore":true}`, `{"complete":true,"count":1,"tasks":[{"id":"1","done":false,"dueTime":"bad"}]}`} {
		if v, e := parseDingTalkTodos([]byte(s)); e != nil || !v.Partial {
			t.Fatal(s, v, e)
		}
	}
	var buf todoBuffer
	if _, e := buf.Write([]byte(strings.Repeat("a", 8<<20+1))); e == nil {
		t.Fatal("oversize response")
	}
}

func TestBotTodoQuery(t *testing.T) {
	for _, s := range []string{"查询钉钉待办", "请帮我查看我的钉钉未完成待办", "收集并汇总当前与我相关的钉钉待办事项（未完成、今天到期、已逾期），输出清晰清单。"} {
		if !botTodoQuery.MatchString(s) {
			t.Error(s)
		}
	}
	for _, s := range []string{"新增钉钉待办", "删除钉钉待办", "不要查询钉钉待办", "查询钉钉待办并发送给他", "查询钉钉已完成待办"} {
		if botTodoQuery.MatchString(s) {
			t.Error(s)
		}
	}
}

func TestBotTodoInterrupted(t *testing.T) {
	v, err := parseDingTalkTodos([]byte(`{"complete":true,"stopReason":"page_limit","count":1,"tasks":[{"id":"x","done":false}]}`))
	if err != nil || !v.Partial || len(v.Items) != 1 {
		t.Fatal(v, err)
	}
}
