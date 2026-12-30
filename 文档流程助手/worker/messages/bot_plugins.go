package messages

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
)

// Only the summary goes in messages.body. Plugin fields stay out of model
// history, and are rendered as literal text rather than assistant Markdown.
type BotPluginResult struct {
	Source  string          `json:"source"`
	Scope   string          `json:"scope"`
	Partial bool            `json:"partial"`
	Items   []BotPluginItem `json:"items"`
}
type BotPluginItem struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Status    string `json:"status"`
	Owner     string `json:"owner"`
	Priority  string `json:"priority"`
	Iteration string `json:"iterationName"`
}
type pluginQuestion struct {
	key, hash, name, panel, id, kind, problem string
}

func questionText(body string) string {
	return strings.ToLower(strings.TrimRight(strings.Join(strings.Fields(body), ""), "。！!？?"))
}

var tapdQuestion = regexp.MustCompile(`^(?:请)?(?:帮我|给我)?(?:查一下|查下|看一下|看看|查询|查看|列出|汇总|整理)?(?:一下)?(?:在|用|通过)?tapd(?:插件)?(?:中|里|上|内)?[,，:：]?(?:目前|现在|当前)?(?:帮我)?(?:查一下|查下|查看|查询|列出|看看)?(?:有哪些|有什么|哪些|所有|全部)?(?:(?:和我有关|与我有关|跟我有关|和我相关|跟我相关|与我相关|我相关|我参与|我的)(?:的)?(需求|bug|缺陷)(?:有哪些|有什么|列表)?|(需求|bug|缺陷)(?:中|里)?(?:有哪些|哪些)?(?:和我|与我|跟我)(?:相关|有关)(?:的)?)$`)

func (b *BotService) pluginQuestion(ctx context.Context, post BotPost, speaker BotProfile, eligible bool) *pluginQuestion {
	if !eligible || speaker.ID != workBot || len(post.Sessions) != 0 || len(post.Mentions) > 1 {
		return nil
	}
	body := post.Body
	if len(post.Mentions) == 1 {
		m := post.Mentions[0]
		if m.Kind != "profile" || m.ID != workBot || m.Start != 0 {
			return nil
		}
		body = strings.TrimPrefix(body, "@"+m.Label)
	}
	q := questionText(body)
	if q == "" || len(q) > 512 {
		return nil
	}
	var route *pluginQuestion
	if match := tapdQuestion.FindStringSubmatch(q); match != nil {
		kind := "story"
		if match[1]+match[2] != "需求" {
			kind = "bug"
		}
		route = &pluginQuestion{name: "TAPD", panel: "tapd", kind: kind, problem: "请先安装并启用 TAPD 插件，再查询与我相关的工单。"}
	}
	var catalog []queryPlugin
	if b.app.host.Call(ctx, "plugins.queries", nil, &catalog) != nil {
		return route
	}
	if route != nil {
		for _, p := range catalog {
			if p.ID == "tapd" {
				route.key, route.hash, route.problem, route.id = p.Key, p.Hash, "", "related"
				return route
			}
		}
		return route
	}
	for _, p := range catalog {
		for _, qv := range p.Queries {
			title := questionText(qv.Title)
			if q != p.Key+title && q != p.ID+title && q != questionText(p.Name)+title {
				continue
			}
			if route != nil {
				return &pluginQuestion{name: "Work Bot", problem: "多个插件提供该查询，请用完整插件标识加查询标题重试。"}
			}
			route = &pluginQuestion{key: p.Key, hash: p.Hash, name: p.Name, panel: qv.Panel, id: qv.ID}
		}
	}

	return route
}

var errQueryUnavailable = errors.New("插件已变化或不可用，请检查插件、面板和 Work Bot 查询是否已启用。")
var errQueryRead = errors.New("未能读取插件结果，请检查插件连接和项目权限后重新提问。")

type queryPlugin struct {
	Key, Hash, ID, Name string
	Queries             []struct{ ID, Title, Panel string }
}
type pluginRead func(string, any, any) error

func (b *BotService) answerPluginQuestion(ctx context.Context, r pluginQuestion) (string, *BotPluginResult) {
	if r.problem != "" {
		return r.problem, nil
	}
	prefix := r.name + " 插件 · "
	read := func(method string, input, out any) error {
		return b.app.host.Call(ctx, "plugins.query", map[string]any{"key": r.key, "hash": r.hash, "query": r.id, "method": method, "input": input}, out)
	}
	var result BotPluginResult
	var e error
	if r.kind != "" {
		result, e = readTapd(read, "auto", r.kind)
	} else {
		e = read("work.bot."+r.id, struct{}{}, &result)
	}
	if e != nil {
		return prefix + errQueryRead.Error(), nil
	}
	result.Source = r.key
	result.Scope = pluginField(result.Scope, 240)
	if len(result.Items) > 100 {
		result.Items = result.Items[:100]
		result.Partial = true
	}
	for i := range result.Items {
		v := &result.Items[i]
		v.ID = pluginField(v.ID, 64)
		v.Title = pluginField(v.Title, 320)
		v.Status = pluginField(v.Status, 80)
		v.Owner = pluginField(v.Owner, 120)
		v.Priority = pluginField(v.Priority, 48)
		v.Iteration = pluginField(v.Iteration, 100)
	}
	label := "共"
	if result.Partial {
		label = "结果不完整，已读取"
	}
	return fmt.Sprintf("%s%s %d 项", prefix, label, len(result.Items)), &result
}

func pluginField(s string, n int) string { return workerText(strings.Join(strings.Fields(s), " "), n) }
