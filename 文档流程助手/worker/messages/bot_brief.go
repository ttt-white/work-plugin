package messages

import (
	"net/url"
	"regexp"
	"strings"
	"unicode"
)

// Only the unedited example has a fixed graph. Free-form requests (including
// modified examples) go to the user's selected planning model as usual.
const botBriefExample = "搜索今天 Hacker News 和 GitHub 上关于 AI 编程工具的热门内容，挑选最值得看的 8 条，每条附一句介绍与链接，整理简报回复到这里。完成后问我是否需要每个工作日上午 9 点自动执行。"

func briefPlan(owner BotProfile, profiles []BotProfile) *BotPlan {
	pick := func(roles ...string) string {
		for _, role := range roles {
			for _, p := range profiles {
				if !p.Disabled && owner.canCall(p.ID) && strings.Contains(p.Name, role) {
					return p.ID
				}
			}
		}
		return owner.ID
	}
	return &BotPlan{Goal: botBriefExample, ScheduleRequested: true, Steps: []BotStep{
		{ProfileID: pick("调研助手 A", "调研助手A", "调研", "研究"), Web: true, Prompt: "联网查看今天 Hacker News 上热门的 AI 编程工具内容，列出至少 5 个候选，每条给出标题、热度依据、简述与来源原始链接。无法联网时报告失败。"},
		{ProfileID: pick("调研助手 B", "调研助手B", "调研", "研究"), Web: true, Prompt: "联网查找今天 GitHub 上热门的 AI 编程工具项目，列出至少 5 个候选，每项给出项目名、热度依据、简述与仓库原始链接。无法联网时报告失败。"},
		{ProfileID: pick("审查", "审核", "评审"), DependsOn: []int{0, 1}, Prompt: "对照两个来源的检索结果，核对链接与条目是否对应，按价值筛选并去重。给出涵盖两个来源的 8 条推荐，保留原始链接。资料不足时明确报告失败。"},
		{ProfileID: pick("写作", "文档", "编辑"), DependsOn: []int{2}, Prompt: "将核对过的 8 条内容排成中文 Markdown 简报，每条单独一行，附一句介绍与一个原始链接，保留两个来源，不添加未经检索的链接。结果直接提交到当前话题，定时确认由 Work 处理。"},
	}}
}

var botLinkPattern = regexp.MustCompile("https?://[^[:space:]<>\\[\\]\\(\\)]+")

func botSourceLinks(text string) map[string]bool {
	links := map[string]bool{}
	for _, raw := range botLinkPattern.FindAllString(text, -1) {
		raw = strings.TrimRight(raw, ".。,，;；！、）\"'")
		if u, e := url.Parse(raw); e == nil && u.Hostname() != "" && u.User == nil {
			links[raw] = true
		}
	}
	return links
}

func (r *OrchestrationRun) botBriefFinal(i int) bool {
	return i == 3 && r.Config.Goal == botBriefExample && len(r.Workers) == 4 && r.Config.dependsOn(3, 0) && r.Config.dependsOn(3, 1)
}
func (r *OrchestrationRun) botChecksWeb(i int) bool {
	return r.Bot != nil && (i < len(r.Bot.Web) && r.Bot.Web[i] || r.botBriefFinal(i))
}

// A pile of eight URLs is not a brief. Require a description next to each
// distinct link and trace every item to one of the two research reports.
func validBotBrief(text string, first, second map[string]bool) bool {
	seen := map[string]bool{}
	hasFirst, hasSecond := false, false
	for line := range strings.SplitSeq(text, "\n") {
		links := botSourceLinks(line)
		if len(links) == 0 {
			continue
		}
		if len(links) != 1 || strings.IndexFunc(botLinkPattern.ReplaceAllString(line, ""), unicode.IsLetter) < 0 {
			return false
		}
		for link := range links {
			if seen[link] || !first[link] && !second[link] {
				return false
			}
			seen[link] = true
			hasFirst = hasFirst || first[link]
			hasSecond = hasSecond || second[link]
		}
	}
	return len(seen) == 8 && hasFirst && hasSecond
}

// Apply the same checks to structured output, native CLI receipts and crash
// recovery. Plain text claiming to have searched is never a tool receipt.
func (r *OrchestrationRun) botReport(i int, out WorkerMessage) WorkerMessage {
	if !r.botChecksWeb(i) {
		return out
	}
	if out.Outcome != "succeeded" {
		out.Body = botLinkPattern.ReplaceAllString(out.Body, "[来源链接未核实]")
		return out
	}
	if i < len(r.Bot.Web) && r.Bot.Web[i] {
		d := r.dispatch(r.Workers[i].DispatchID)
		if d == nil || !d.BotWebSuccess {
			out.Outcome, out.Body = "failed", "未检测到成功的联网检索，无法核实实时内容。请配置支持联网搜索的智能体或工具后重试。"
		} else if len(botSourceLinks(out.Body)) == 0 {
			out.Outcome, out.Body = "failed", "联网任务没有返回可核对的来源链接，请补充来源后重试。"
		}
	}
	if r.botBriefFinal(i) {
		first, second := botSourceLinks(r.Workers[0].Output), botSourceLinks(r.Workers[1].Output)
		if len(r.Bot.Web) < 2 || !r.Bot.Web[0] || !r.Bot.Web[1] || !validBotBrief(out.Body, first, second) {
			out.Outcome, out.Body = "failed", "未能从 Hacker News 和 GitHub 的检索记录中核对 8 条带介绍和不同来源链接的内容，未发布简报。"
		}
	}
	return out
}
