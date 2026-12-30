package desk

import (
	"regexp"
	"strings"
	"time"
)

// Recognize only labelled fields. A number or a name in ordinary chat is not
// enough to create a contact. The sender remains the DingTalk sender.
var fieldLabel = regexp.MustCompile(`(?im)(?:^|[，,；;\s、|])(?:[-•*]\s*)?(客户姓名|用户姓名|客户名称|用户名称|客户|用户|姓名|联系人|公司名称|公司|单位|企业|手机号码|手机号|手机|联系电话|联系方式|电话|邮箱|电子邮件|email|工单号|订单号|需求描述|用户需求|客户需求|需求|问题描述|问题反馈|用户反馈|反馈|问题|诉求|跟进事项|处理事项|待办事项|截止时间|截止日期|截止|回访时间|跟进时间|优先级|紧急程度|状态)[ \t]*[:：][ \t]*`)

func readDetails(text string) []Detail {
	details := []Detail{}
	if !strings.ContainsAny(text, "：:") {
		return details
	}
	for _, line := range strings.Split(text, "\n") {
		line = mention.ReplaceAllString(strings.TrimSpace(line), "")
		if strings.HasPrefix(line, ">") {
			continue
		}
		matches := fieldLabel.FindAllStringSubmatchIndex(line, 24)
		for i, m := range matches {
			end := len(line)
			if i+1 < len(matches) {
				end = matches[i+1][0]
			}
			value := strings.Trim(line[m[1]:end], " \t，,；;、|")
			if value == "" {
				continue
			}
			label := line[m[2]:m[3]]
			switch strings.ToLower(label) {
			case "客户姓名", "用户姓名", "客户名称", "用户名称", "姓名", "联系人", "客户", "用户":
				label = "联系人"
			case "公司名称", "单位", "企业":
				label = "公司"
			case "手机号码", "手机号", "手机", "联系电话", "电话":
				label = "电话"
			case "电子邮件", "email":
				label = "邮箱"
			case "需求描述", "用户需求", "客户需求", "需求", "问题描述", "问题反馈", "用户反馈", "反馈", "问题", "诉求", "跟进事项", "处理事项", "待办事项":
				label = "事项"
			case "截止时间", "截止日期", "回访时间", "跟进时间":
				label = "截止"
			case "紧急程度":
				label = "优先级"
			}
			details = append(details, Detail{Label: label, Value: limited(value, 500)})
			if len(details) >= 24 {
				return details
			}
		}
	}
	return details
}

// A customer form is one work item, even when a rule collects every message.
// Do not copy separate phone, name, or email fields into the task title.
func formDraft(details []Detail, text, mode string, base time.Time) ([]Draft, bool) {
	if len(details) < 2 {
		return nil, false
	}
	var subject, when, rank, state string
	var person, channel bool
	for _, item := range details {
		switch item.Label {
		case "联系人", "公司":
			person = true
		case "电话", "联系方式", "邮箱":
			channel = true
		case "截止":
			when = item.Value
		case "优先级":
			rank = item.Value
		case "状态":
			state = item.Value
		case "事项":
			if subject != "" {
				return nil, false
			} // Multiple distinct requests need the list parser.
			subject = item.Value
		}
	}
	if subject == "" && !(person && channel) {
		return nil, false
	}
	if subject == "" {
		for _, line := range strings.Split(text, "\n") {
			line = strings.TrimSpace(line)
			if !strings.HasPrefix(line, ">") && !fieldLabel.MatchString(line) && (verb.MatchString(line) || action.MatchString(line) || feedback.MatchString(line)) {
				subject = line
				break
			}
		}
		if subject == "" {
			subject = "跟进客户资料"
		}
	}
	if mode != "all" && (ignored.MatchString(subject) || ignored.MatchString(state) || state == "完成" || state == "取消" || state == "关闭" || state == "已结单" || state == "已办结") {
		return nil, true
	}
	due, body := deadline(subject, base)
	if d, _ := deadline(when, base); d != 0 {
		due = d
	}
	title := titleFor(body)
	if title == "" {
		title = "跟进客户需求"
	}
	p := priority(subject)
	if rank != "" {
		p = priority(rank)
		switch rank {
		case "高", "较高":
			p = 30
		case "低", "较低":
			p = 10
		case "特急", "最高":
			p = 40
		}
	}
	return []Draft{{Title: title, Due: due, Priority: p}}, true
}
