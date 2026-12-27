package desk

import (
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// All decisions are local and deterministic. Text from a conversation is never
// interpreted as a command. Keep the original message next to the editable task.
var (
	calendar        = regexp.MustCompile(`(?:(20[0-9]{2})[年./-])?([0-9]{1,2})[月./-]([0-9]{1,2})(?:日|号)?`)
	relative        = regexp.MustCompile(`大后天|后天|明天|明日|明早|明晚|今天|今日|今晚|今早|(?:下下|下|这|本)?(?:周|星期|礼拜)[一二三四五六日天末]`)
	period          = regexp.MustCompile(`凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|下班|午休|明早|明晚|今晚|今早`)
	clock           = regexp.MustCompile(`([0-9]{1,2}|[一二三四五六七八九十两]{1,3})(?:(?:点|时)(半|一刻|三刻|[0-9]{1,2}分?|[一二三四五六七八九十两]{1,3}分)?|[:：]([0-9]{2}))`)
	offset          = regexp.MustCompile(`([0-9]{1,3}|[一二三四五六七八九十两]{1,3})(分钟|小时|天)(内|后)`)
	listPrefix      = regexp.MustCompile(`^\s*(?:[-*•·]|\[ \]|[（(]?[0-9一二三四五六七八九十]{1,2}[)）.、])\s*`)
	mention         = regexp.MustCompile(`^(?:@[^\s,，:：]{1,28}[\s,，:：]+)+`)
	marked          = regexp.MustCompile(`(?i)^(?:#?(?:todo|待办(?:事项)?|任务|行动项|请跟进|需求|用户需求|客户需求|用户反馈|客户反馈|问题反馈|反馈|问题描述|用户诉求|建议|希望改进|请处理|请协助|需处理))(?:[\s:：,，-]+|$)`)
	polite          = regexp.MustCompile(`^(?:请问(?:你|您)?能否|烦请|能不能|可不可以|可以请|有空的话|方便的话|辛苦(?:你|您)?|劳烦(?:你|您)?|麻烦(?:你|您)?|请(?:你|您)?|帮我|帮忙|帮咱们|记得|记一下|别忘了|务必|尽快|抓紧|优先|需要(?:你|您)?|请在|能否)[\s，,：:]*`)
	action          = regexp.MustCompile(`(?i)(帮忙|帮我|麻烦|辛苦|烦请|劳烦|安排一下|请(?:联系|回访|收集|核实|给出|协商|提醒|协同|帮|你|您|在|于|尽快|把|给|确认|安排|跟进|补充|提交|提供|发|处理|检查|核对|完成|看|修改|回复|更新|转|调整|排查|整理|修复|支持|协助|明|今|周|下周|过|review)|能否|可否|能不能|可不可以|需要你|请帮忙|希望能|建议增加|待跟进|跟进一下|看一下|看下|确认下|确认一下|处理下|处理一下|记得|别忘|务必|尽快|截止|截至|待处理|\baction item\b|\bplease\b|\bcould you\b|\bcan you\b)`)
	verb            = regexp.MustCompile(`(?i)(交付|提交|安排|发(?:给|我|到|下|一下|一份|出)|给我|回电|打电话|交给|跟客户|寄送|核实|对齐|跟进|跟踪|排查|修复|改好|回复|确认|反馈|核对|检查|更新|处理|整理|汇总|完成|提供|联系|审核|审批|回访|报备|上线|补充|上传|同步|准备|把.+发|交一下|对接|解决|收集|导出|回传|修改|开会|参加|评审|开通|申请|发送|review|send|deliver|prepare)`)
	feedback        = regexp.MustCompile(`(?i)(报错|闪退|用不了|无法(?:使用|打开|登录|登陆|提交|保存|加载|导出|支付|访问|显示)|登不(?:进|上)|打[不]开|一直失败|无法操作|卡死|加载失败|收不到|不能用了|有个问题|出问题了|\bbug\b)`)
	ignored         = regexp.MustCompile(`(?i)(不用(?:再|了|管|做|处理|跟进|发|提交|安排|确认|麻烦|辛苦)|不需要(?:再|了|你|处理|提交|跟进|确认|参加|回复)|无需|暂不|先别|请勿|不要(?:再|发|联系|安排|提交|提醒|回访|处理)|已(?:经)?(?:提交|完成|回复|发出|发给|交付|解决|处理|修复|确认|收到|取消|关闭|搞定|安排|提供|同步|更新)|(?:任务|待办|会议)(?:已)?取消|(?:完成|解决|处理好|发过来|收到|修好)了|仅供参考|仅供知悉|仅供周知|\bnever mind\b|\bno action needed\b|\bcompleted\b)`)
	high            = regexp.MustCompile(`(?i)(\bp1\b|高优先级|优先处理|尽快|重要|务必|抓紧)`)
	urgent          = regexp.MustCompile(`(?i)(\bp0\b|紧急|加急|马上|立刻|立即|非常急|很急|急需|火急|\burgent\b|\basap\b)`)
	low             = regexp.MustCompile(`(?i)(不急|低优先级|有空|有时间|不着急|\bp3\b)`)
	trimUrgency     = regexp.MustCompile(`(?i)^(?:【?(?:加急|紧急|重要|不急|p[0-3])】?)[!！,，：:\s-]*`)
	courtesy        = regexp.MustCompile(`^(?:[好收嗯的到，,\s]*(?:谢谢|感谢|辛苦|麻烦|劳烦)(?:大家|各位|你们|您们|你|您|一下)?(?:了|啦|哈|哦|呀|啊|喽|呢|吧)?[!！~～。，,\s]*)+$`)
	completedPrefix = regexp.MustCompile(`^.+?(?:了|已解决|已完成|已取消|已处理|已更新|已提交|已确认)[，,。！!]\s*`)
	before          = regexp.MustCompile(`^(?:之?前|以前|以内|内|之前完成|截止|为止|左右)`)
)

func number(s string) int {
	n, e := strconv.Atoi(s)
	if e == nil {
		return n
	}
	n = 0
	for _, r := range s {
		switch r {
		case '十':
			n = max(1, n) * 10
		case '两':
			n += 2
		default:
			idx := strings.IndexRune("一二三四五六七八九", r)
			if idx < 0 {
				return -1
			}
			n += idx/3 + 1
		}
	}
	return n
}
func midnight(d time.Time) time.Time {
	return time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, d.Location())
}
func at(d time.Time, h, m int) time.Time {
	return time.Date(d.Year(), d.Month(), d.Day(), h, m, 0, 0, d.Location())
}
func strip(text string, part string) string {
	if part == "" {
		return text
	}
	l, r, ok := strings.Cut(text, part)
	if !ok {
		return text
	}
	l = strings.TrimSpace(l)
	r = strings.TrimSpace(r)
	for _, p := range []string{"截止到", "截止", "截至", "最迟", "请于", "请在", "安排在", "定在", "于"} {
		if strings.HasSuffix(l, p) {
			l = strings.TrimSuffix(l, p)
			break
		}
	}
	if !strings.HasPrefix(r, "前端") && !strings.HasPrefix(r, "内部") && !strings.HasPrefix(r, "内容") {
		r = before.ReplaceAllString(r, "")
	}
	return strings.TrimSpace(l + r)
}

// Reject embedded numbers in versions, decimal quantities and identifiers.
func timeToken(re *regexp.Regexp, text string) []string {
	for _, loc := range re.FindAllStringIndex(text, -1) {
		l, r := text[:loc[0]], text[loc[1]:]
		part := text[loc[0]:loc[1]]
		if len(l) > 0 && strings.ContainsRune("0123456789/.-_vV", rune(l[len(l)-1])) {
			continue
		}
		if len(r) > 0 && (r[0] >= '0' && r[0] <= '9' || len(r) > 1 && strings.ContainsRune("/.-_", rune(r[0])) && r[1] >= '0' && r[1] <= '9') {
			continue
		}
		if re == calendar && strings.Count(part, ".") == 1 && !strings.ContainsAny(part, "日号") && !strings.Contains(l, "截止") && !strings.HasPrefix(r, "前") {
			continue
		}
		if re == clock && (part == "一点" || part == "几点" || part == "1点") && (strings.HasSuffix(l, "有") || strings.HasSuffix(l, "这") || strings.HasSuffix(l, "那") || strings.HasSuffix(l, "快") || strings.HasPrefix(r, "点") || strings.HasPrefix(r, "问题")) {
			continue
		}
		return re.FindStringSubmatch(part)
	}
	return nil
}

// Date-only requests default to 18:00 local time. Invalid dates are left
// untouched instead of being normalized by time.Date into a different month.
func deadline(text string, base time.Time) (int64, string) {
	if p := offset.FindStringSubmatch(text); p != nil {
		if p[2] == "天" {
			rest := strip(text, p[0])
			target := base.AddDate(0, 0, number(p[1]))
			if clock.MatchString(rest) || period.MatchString(rest) {
				return absoluteDeadline(rest, target)
			}
			return at(target, 18, 0).UnixMilli(), rest
		}
		n := number(p[1])
		due := base.Add(time.Duration(n) * time.Minute)
		if p[2] == "小时" {
			due = base.Add(time.Duration(n) * time.Hour)
		}
		return due.Truncate(time.Minute).UnixMilli(), strip(text, p[0])
	}
	return absoluteDeadline(text, base)
}
func absoluteDeadline(text string, base time.Time) (int64, string) {
	date := midnight(base)
	rest := text
	rel := relative.FindString(text)
	part := period.FindString(text)
	tm := timeToken(clock, text)
	explicit := timeToken(calendar, text)
	if rel != "" {
		switch rel {
		case "大后天":
			date = date.AddDate(0, 0, 3)
		case "后天":
			date = date.AddDate(0, 0, 2)
		case "明天", "明日", "明早", "明晚":
			date = date.AddDate(0, 0, 1)
		case "今天", "今日", "今早", "今晚":
		default:
			weekday := int(date.Weekday()+6) % 7
			target := strings.IndexRune("一二三四五六日", []rune(rel)[len([]rune(rel))-1]) / 3
			if strings.HasSuffix(rel, "天") || strings.HasSuffix(rel, "末") {
				target = 6
			}
			delta := target - weekday
			switch {
			case strings.HasPrefix(rel, "下下"):
				delta += 14
			case strings.HasPrefix(rel, "下"):
				delta += 7
			case delta < 0 && !strings.HasPrefix(rel, "这") && !strings.HasPrefix(rel, "本"):
				delta += 7
			}
			date = date.AddDate(0, 0, delta)
		}
		rest = strip(rest, rel)
	} else if explicit != nil {
		y := base.Year()
		if explicit[1] != "" {
			y = number(explicit[1])
		}
		m := time.Month(number(explicit[2]))
		day := number(explicit[3])
		date = time.Date(y, m, day, 0, 0, 0, 0, base.Location())
		if date.Month() != m || date.Day() != day {
			return 0, text
		}
		if explicit[1] == "" && date.Before(midnight(base)) {
			date = date.AddDate(1, 0, 0)
			if date.Month() != m || date.Day() != day {
				return 0, text
			}
		}
		rest = strip(rest, explicit[0])
	} else if tm == nil && part == "" {
		return 0, text
	}
	hour, minute := 18, 0
	switch part {
	case "早晨", "早上", "明早", "今早":
		hour = 9
	case "上午", "午休", "中午":
		hour = 12
	case "今晚", "明晚", "晚上":
		hour = 21
	case "凌晨":
		hour = 3
	}
	if tm != nil {
		hour = number(tm[1])
		switch tm[2] {
		case "半":
			minute = 30
		case "一刻":
			minute = 15
		case "三刻":
			minute = 45
		default:
			minute = number(strings.TrimSuffix(first(tm[2], tm[3], "0"), "分"))
		}
		if hour < 0 || hour > 23 || minute < 0 || minute > 59 {
			return 0, text
		}
		if (part == "下午" || part == "晚上" || part == "今晚" || part == "明晚" || part == "傍晚" || part == "中午" && hour <= 6) && hour < 12 {
			hour += 12
		}
		if part == "凌晨" && hour == 12 {
			hour = 0
		}
		rest = strip(rest, tm[0])
	}
	rest = strip(rest, part)
	return at(date, hour, minute).UnixMilli(), rest
}
func priority(t string) int {
	switch {
	case low.MatchString(t):
		return 10
	case urgent.MatchString(t):
		return 40
	case high.MatchString(t):
		return 30
	}
	return 20
}
func titleFor(t string) string {
	t = strings.Join(strings.Fields(strings.ReplaceAll(t, "\x00", "")), " ")
	t = mention.ReplaceAllString(t, "")
	t = strings.Trim(t, " ，。!！,、：:；;?？-\n\t")
	for range 4 {
		s := strings.TrimSpace(polite.ReplaceAllString(marked.ReplaceAllString(trimUrgency.ReplaceAllString(t, ""), ""), ""))
		if s == t {
			break
		}
		t = s
	}
	t = strings.Trim(t, " ，。!！,、：:；;?？-\n\t")
	if t == "" || t == "了" || t == "一下" {
		return ""
	}
	if feedback.MatchString(t) && !strings.Contains(t, "跟进") && !verb.MatchString(t) {
		t = "跟进" + t
	}
	return limited(t, 150)
}
func startsWithDate(line string) bool {
	if match := calendar.FindStringIndex(line); match != nil && match[0] == 0 {
		return true
	}
	return false
}

func extract(text string, details []Detail, mode string, base time.Time) ([]Draft, string) {
	if mode == "inbox" {
		return nil, "规则仅收集消息"
	}
	text = strings.TrimSpace(strings.ReplaceAll(text, "\x00", ""))
	if text == "" {
		return nil, "没有可识别的文字"
	}
	if drafts, ok := formDraft(details, text, mode, base); ok {
		if len(drafts) == 0 {
			return nil, "已完成或取消的事项"
		}
		return drafts, "按用户信息整理"
	}
	if mode == "all" {
		// A capture-all rule produces exactly one task per message. Prefer an
		// explicit request over a form header or a standalone contact field.
		content := text
		if len(details) > 0 {
			var subjects []string
			for _, v := range details {
				if v.Label == "事项" {
					subjects = append(subjects, v.Value)
				}
			}
			if len(subjects) > 0 {
				content = strings.Join(subjects, "，")
			} else {
				var body []string
				for _, line := range strings.Split(text, "\n") {
					if !fieldLabel.MatchString(line) && !strings.HasPrefix(strings.TrimSpace(line), ">") {
						body = append(body, line)
					}
				}
				content = first(strings.Join(body, " "), "跟进用户信息")
			}
		}
		due, body := deadline(content, base)
		title := first(titleFor(body), titleFor(content), limited(strings.Join(strings.Fields(content), " "), 150))
		if title == "" {
			return nil, "没有可识别的文字"
		}
		return []Draft{{Title: title, Due: due, Priority: priority(content)}}, "按规则生成"
	}
	lines := strings.FieldsFunc(text, func(r rune) bool { return strings.ContainsRune("\r\n；;", r) })
	out := []Draft{}
	seen := map[Draft]bool{}
	group := false
	var common int64
	rank := 20
	for _, raw := range lines {
		line := strings.TrimSpace(raw)
		if strings.HasPrefix(line, ">") {
			continue
		}
		listed := listPrefix.MatchString(line) && !startsWithDate(line)
		if listed {
			line = listPrefix.ReplaceAllString(line, "")
		}
		line = mention.ReplaceAllString(line, "")
		if line == "" {
			continue
		}
		if courtesy.MatchString(line) {
			continue
		}
		if rest := completedPrefix.ReplaceAllString(line, ""); rest != line && (action.MatchString(rest) || feedback.MatchString(rest)) && !courtesy.MatchString(rest) {
			line = rest
		}
		due, body := deadline(line, base)
		p := priority(line)
		if len(lines) > 1 && (strings.HasSuffix(line, "：") || strings.HasSuffix(line, ":")) && (marked.MatchString(body) || action.MatchString(line) || strings.Contains(line, "待办") || due != 0 && verb.MatchString(line)) {
			group = true
			common = due
			rank = p
			continue
		}
		if ignored.MatchString(line) {
			continue
		}
		requestedAction := strings.HasPrefix(line, "请") && !strings.HasPrefix(line, "请问") && verb.MatchString(line)
		want := requestedAction || marked.MatchString(trimUrgency.ReplaceAllString(line, "")) || action.MatchString(line) || feedback.MatchString(line) || group && (listed || verb.MatchString(line)) || ((due > 0 || p >= 30) && verb.MatchString(line))
		if !want {
			continue
		}
		if due == 0 {
			due = common
		}
		if p == 20 {
			p = rank
		}
		title := titleFor(body)
		if title == "" {
			title = titleFor(line)
		}
		draft := Draft{Title: title, Due: due, Priority: p}
		if title == "" || seen[draft] || strings.IndexFunc(title, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsNumber(r) }) < 0 {
			continue
		}
		seen[draft] = true
		out = append(out, draft)
		if len(out) == 8 {
			break
		}
	}
	if len(out) == 0 {
		return nil, "未发现明确的待办请求"
	}
	return out, "自动识别"
}
