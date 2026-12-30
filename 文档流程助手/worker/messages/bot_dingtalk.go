package messages

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Offer a local view only for single-purpose queries. Matching text alone
// never reads account data, even when a request came from pasted content.
var botTodoQuery = regexp.MustCompile(`^(?:请)?(?:帮我)?(?:查询|查一下|查看|读取|列出|整理|汇总|收集并汇总)?(?:当前)?(?:与我相关的|我的)?钉钉(?:未完成的?)?待办(?:事项)?(?:[（(]未完成、今天到期、已逾期[）)])?(?:，输出清晰清单)?[。！!？?]?$`)

// Only the local, explicit UI action can read this view. Never add the
// response to a model prompt, message history or orchestration snapshot.
type BotTodoView struct {
	CheckedAt int64        `json:"checkedAt"`
	Partial   bool         `json:"partial"`
	Items     []BotTodoRow `json:"items"`
}
type BotTodoRow struct {
	Title   string `json:"title"`
	Due     int64  `json:"due"`
	Unknown bool   `json:"unknown"`
}

var errBotTodo = errors.New("无法核实钉钉待办，请检查 dws 版本、当前账号登录状态和待办读取权限")

type todoBuffer struct{ buf bytes.Buffer }

func (b *todoBuffer) Write(p []byte) (int, error) {
	if b.buf.Len()+len(p) > 8<<20 {
		return 0, errBotTodo
	}
	return b.buf.Write(p)
}

func (b *BotService) ReadDingTalkTodos(ctx context.Context) (BotTodoView, error) {
	if err := b.local(ctx); err != nil {
		return BotTodoView{}, err
	}
	home, e := os.UserHomeDir()
	if e != nil || !filepath.IsAbs(home) {
		return BotTodoView{}, errBotTodo
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmd := agentCommand(ctx, "dws", home, "todo", "+get-related-tasks", "--status", "undone", "--format", "json")
	if cmd.Err != nil || !filepath.IsAbs(cmd.Path) {
		return BotTodoView{}, errors.New("未找到 dws，请先安装钉钉 CLI 并登录")
	}
	var buf todoBuffer
	cmd.Stdout = &buf
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return BotTodoView{}, errors.New("钉钉查询已中断或超时，可重新读取")
		}
		return BotTodoView{}, errBotTodo
	}
	return parseDingTalkTodos(buf.buf.Bytes())
}

type todoPayload struct {
	Data                  *todoPayload
	OK, Success, Complete *bool
	Error                 json.RawMessage
	HasMore, Partial      bool
	StopReason            string
	Warnings              []string
	Failures              []json.RawMessage
	Count                 *int
	Tasks                 []struct {
		TaskID, ID, TodoTaskID, Subject, Title string
		DueTime, PlanFinishDate, Due           json.RawMessage
		Done, IsDone, Status                   json.RawMessage
	}
}

func (p *todoPayload) failed() bool {
	return p.OK != nil && !*p.OK || p.Success != nil && !*p.Success || len(p.Error) > 0 && string(p.Error) != "null"
}
func (p *todoPayload) incomplete() bool {
	switch strings.ToLower(strings.TrimSpace(p.StopReason)) {
	case "", "complete", "completed", "exhausted", "no_more", "no_more_data":
	default:
		return true
	}
	return p.HasMore || p.Partial || len(p.Warnings) > 0 || len(p.Failures) > 0 || p.Complete != nil && !*p.Complete
}
func todoValue(vals ...json.RawMessage) string {
	for _, v := range vals {
		if len(v) == 0 || string(v) == "null" {
			continue
		}
		s := string(v)
		if v[0] == '"' {
			if json.Unmarshal(v, &s) != nil {
				continue
			}
		}
		if s != "" {
			return s
		}
	}
	return ""
}
func parseDingTalkTodos(data []byte) (BotTodoView, error) {
	var p todoPayload
	if json.Unmarshal(data, &p) != nil || p.failed() {
		return BotTodoView{}, errBotTodo
	}
	view := BotTodoView{CheckedAt: time.Now().UnixMilli(), Items: []BotTodoRow{}, Partial: p.incomplete()}
	if p.Data != nil {
		p = *p.Data
	}
	if p.failed() || p.Count == nil || p.Tasks == nil {
		return BotTodoView{}, errBotTodo
	}
	view.Partial = view.Partial || p.incomplete() || p.Complete == nil || *p.Count != len(p.Tasks)
	seen := map[string]bool{}
	for _, t := range p.Tasks {
		id := strings.TrimSpace(cmp.Or(t.TaskID, t.ID, t.TodoTaskID))
		if id == "" {
			view.Partial = true
			continue
		}
		switch strings.ToLower(todoValue(t.Done, t.IsDone, t.Status)) {
		case "false", "undone", "todo", "0":
		default:
			view.Partial = true
			continue
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		row := BotTodoRow{Title: workerText(cmp.Or(t.Subject, t.Title, "无标题待办"), 256)}
		if s := todoValue(t.DueTime, t.PlanFinishDate, t.Due); s != "" && s != "0" {
			if ms, e := strconv.ParseInt(s, 10, 64); e == nil && ms >= 100000000000 && ms < 253402300800000 {
				row.Due = ms
			} else if d, e := time.Parse(time.RFC3339, s); e == nil {
				row.Due = d.UnixMilli()
			} else {
				row.Unknown = true
				view.Partial = true
			}
		}
		view.Items = append(view.Items, row)
	}
	slices.SortStableFunc(view.Items, func(a, b BotTodoRow) int { return cmp.Compare(a.Due, b.Due) })
	return view, nil
}
