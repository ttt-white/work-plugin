package desk

import (
	"archive/zip"
	"context"
	"errors"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/xuri/excelize/v2"
	"golang.org/x/text/unicode/norm"
)

var (
	errUnreadableBook = errors.New("无法解析 XLSX，请检查文件是否已损坏、加密或超过解压上限。")
	errBookLimit      = errors.New("工作表较大，仅保留已读取的问题，请核对原表。")
	issueContext      = regexp.MustCompile(`(?i)问题|反馈|故障|缺陷|异常|待办|整改|工单|跟进|回归|排查|bug|issue|ticket|to[ -]?do`)
	closedStatus      = regexp.MustCompile(`^(?:(?:已|已经)?(?:完成|解决|修复|处理完毕|处理完成|处理|关闭|取消|验收通过|验证通过|优化|修正|上线|办结|归档|结案|确认解决|修复完成|通过|整改完成|撤销|作废|驳回)|无需处理|不处理|不修复|不予解决|非问题|重复|无效|不成立|暂不处理)(?:$|[（(，,。/、·-])|^(done|closed|fixed|resolved|verified|completed|cancelled|canceled|duplicate|rejected|won't fix|wontfix|invalid|archived|100%)$`)
	activeStatus      = regexp.MustCompile(`^(?:待处理|未处理|未解决|待解决|未完成|未开始|未修复|待修复|待开发|开发中|进行中|处理中|跟进中|修复中|新建|待跟进|待确认|待验证|待测试|待排查|待整改|已分配|已指派|重新打开|已重开|open|new|to do|todo|in progress|in-progress|assigned|pending|reopened|doing|active|backlog|未关闭)$`)
	columnSuffix      = regexp.MustCompile(`[（(\[【].*?[）)\]】]`)
)

type aliases map[string]bool

func folded(s string) string { return strings.ToLower(strings.TrimSpace(norm.NFKC.String(s))) }
func splitNames(s string) []string {
	return strings.FieldsFunc(s, func(r rune) bool { return strings.ContainsRune(",，;；、/|\n\r&", r) })
}
func sheetNames(a Account, extra string) aliases {
	matches := aliases{}
	_, user, _ := strings.Cut(a.ID, ":")
	for _, value := range append(splitNames(extra), a.Name, user) {
		key := strings.TrimPrefix(folded(value), "@")
		if key != "" && key != "钉钉用户" && key != "-" && key != "我" && key != "本人" {
			matches[key] = true
		}
	}
	return matches
}
func (a aliases) owns(value string) bool {
	for _, token := range splitNames(value) {
		v := folded(token)
		name := strings.TrimSpace(strings.TrimPrefix(v, "@"))
		if a[name] || a[strings.TrimSpace(columnSuffix.ReplaceAllString(name, ""))] {
			return true
		}
		// Multiple explicitly mentioned owners may also be space-separated.
		for _, part := range strings.Fields(v) {
			if strings.HasPrefix(part, "@") && a[strings.TrimPrefix(columnSuffix.ReplaceAllString(part, ""), "@")] {
				return true
			}
		}
	}
	return false
}
func cellText(s string) string {
	return strings.Join(strings.Fields(strings.ReplaceAll(s, "\x00", "")), " ")
}
func headerName(s string) string {
	s = columnSuffix.ReplaceAllString(folded(s), "")
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || strings.ContainsRune("_*-:：#", r) {
			return -1
		}
		return r
	}, s)
}

type issueColumns struct {
	title, description, owner, status, rank, due, ref int
	current, proposed                                 int
	explicit                                          bool
	doneFlag                                          bool
}

func header(row []string, contextual bool) (issueColumns, bool) {
	c := issueColumns{title: -1, description: -1, owner: -1, status: -1, rank: -1, due: -1, ref: -1, current: -1, proposed: -1}
	category, suggestion, locator := -1, -1, -1
	for idx, v := range row {
		if len(v) > 150 {
			continue
		}
		k := headerName(v)
		switch k {
		case "问题", "问题标题", "问题名称", "问题概述", "问题摘要", "缺陷名称", "缺陷标题", "缺陷", "故障", "故障名称", "反馈问题", "反馈标题", "bug", "bug标题", "bug名称", "issue", "issuetitle", "problem", "ticket", "task", "任务名称", "任务内容", "待办事项", "待办内容", "整改事项", "跟进事项", "需求标题", "需求名称":
			c.title = idx
			c.explicit = true
		case "问题描述", "问题详情", "问题明细", "问题点", "问题说明", "问题内容", "主要问题", "具体问题", "问题现象", "存在问题", "异常描述", "故障描述", "缺陷描述", "bug描述", "实际结果", "反馈内容", "用户反馈", "客户反馈", "需求描述", "需求内容", "issuedescription", "problemdescription", "bugdescription", "symptom":
			if c.description < 0 {
				c.description = idx
			}
			c.explicit = true
		case "标题", "事项", "任务", "摘要", "简述", "title", "summary", "subject":
			if c.title < 0 {
				c.title = idx
			}
		case "问题分类", "问题类型", "异常类型", "缺陷类型", "问题类别", "缺陷分类":
			category = idx
		case "建议处理方式", "处理建议", "修改建议", "整改要求", "解决建议", "修复建议", "改进建议", "建议方案", "整改建议":
			suggestion = idx
		case "当前值", "当前文案", "现有文案", "原文案", "原值", "现有值", "currentvalue", "originalvalue":
			if c.current < 0 {
				c.current = idx
			}
		case "当前渲染示例", "当前显示内容", "实际文案":
			c.current = idx
		case "建议值", "建议文案", "建议修改为", "目标值", "期望文案", "修改后文案", "proposedvalue", "suggestedvalue":
			c.proposed = idx
		case "多语言键", "记录键", "问题定位", "languagekey":
			locator = idx
		case "原表行数", "原表行号", "条目编号":
			if locator < 0 {
				locator = idx
			}
		case "描述", "现象", "内容", "详情", "description", "detail", "details":
			if c.description < 0 {
				c.description = idx
			}
		case "负责人", "责任人", "指派给", "指派", "处理人", "解决人", "经办人", "跟进人", "责任人员", "负责人姓名", "开发人员", "开发负责人", "开发人", "修复人", "执行人", "任务负责人", "问题负责人", "对接人", "主责人", "受理人", "当前处理人", "assignee", "assignedto", "owner", "responsible", "personincharge", "developer":
			c.owner = idx
		case "状态", "人工核对结论", "核对结果", "审核结果", "问题状态", "任务状态", "进度", "当前状态", "完成情况", "处理状态", "解决状态", "修复状态", "跟进状态", "处理进度", "解决进度", "status", "state", "progress", "resolution":
			c.status = idx
			c.doneFlag = false
		case "是否完成", "是否解决", "是否处理", "已完成", "是否关闭", "done", "completed", "closed":
			c.status = idx
			c.doneFlag = true
		case "优先级", "优先度", "级别", "严重程度", "紧急程度", "严重性", "问题等级", "priority", "severity", "level":
			c.rank = idx
		case "截止日期", "截止时间", "截止", "截至时间", "截至日期", "计划完成日期", "预计完成时间", "预计解决时间", "预计修复时间", "最晚完成时间", "计划完成时间", "要求完成时间", "期望完成时间", "到期时间", "限期", "deadline", "duedate", "due":
			c.due = idx
		case "问题序号", "问题id", "编号", "任务编号", "缺陷编号", "bugid", "issueid", "id", "issuekey", "key", "工单号", "问题编号", "缺陷id", "任务id", "ticketid", "问题号":
			c.ref = idx
		}
	}
	if c.title < 0 && c.description < 0 && category >= 0 && suggestion >= 0 {
		c.title = category
		c.description = suggestion
		c.explicit = true
	}
	if c.ref < 0 && c.explicit {
		c.ref = locator
	}
	if c.title < 0 {
		c.title = c.description
	}
	// Generic columns like 名称/状态/备注 are common in exports and catalogs.
	return c, c.title >= 0 && (c.explicit || contextual && (c.owner >= 0 || c.status >= 0 || c.rank >= 0 || c.ref >= 0 || c.due >= 0 || c.description >= 0) || c.owner >= 0 && (c.status >= 0 || c.due >= 0))
}
func atColumn(row []string, i int) string {
	if i < 0 || i >= len(row) {
		return ""
	}
	return cellText(row[i])
}

// Preserve meaningful line breaks in short UI copy without turning cell
// contents into commands, links or additional task titles.
func comparisonText(row []string, idx int) string {
	if idx < 0 || idx >= len(row) {
		return ""
	}
	v := strings.TrimSpace(strings.ReplaceAll(row[idx], "\x00", ""))
	if utf8.RuneCountInString(v) > 480 {
		return limited(v, 479) + "…"
	}
	return v
}
func sheetPriority(v string) int {
	switch folded(v) {
	case "严重", "最高", "紧急", "高危", "致命", "critical", "urgent", "blocker", "highest", "s0", "p0":
		return 40
	case "较高", "高", "high", "major", "s1", "p1":
		return 30
	case "较低", "低", "low", "minor", "lowest", "s3", "p3", "p4":
		return 10
	}
	return priority(v)
}
func sheetDeadline(v string, system1904 bool) int64 {
	if serial, e := strconv.ParseFloat(v, 64); e == nil && serial >= 20000 && serial < 100000 {
		t, e := excelize.ExcelDateToTime(serial, system1904)
		if e == nil {
			h := t.Hour()
			if h == 0 && t.Minute() == 0 {
				h = 18
			}
			return time.Date(t.Year(), t.Month(), t.Day(), h, t.Minute(), 0, 0, time.Local).UnixMilli()
		}
	}
	v = strings.NewReplacer("年", "-", "月", "-", "日", "", "/", "-", ".", "-").Replace(v)
	for _, pattern := range []string{"2006-1-2 15:04:05", "2006-1-2 15:04", "2006-1-2", "20060102", time.RFC3339} {
		if t, e := time.ParseInLocation(pattern, v, time.Local); e == nil && t.Year() >= 1970 && t.Year() <= 2999 {
			if pattern == "2006-1-2" || pattern == "20060102" {
				t = at(t, 18, 0)
			}
			return t.UnixMilli()
		}
	}
	return 0
}

func (c issueColumns) candidate(row []string, file *SheetFile, sheet string, line int, me aliases, system1904 bool) (SheetIssue, bool) {
	title, descr := atColumn(row, c.title), atColumn(row, c.description)
	if title == "" {
		title = descr
	}
	if utf8.RuneCountInString(title) < 2 || slices.Contains([]string{"合计", "总计", "汇总", "小计", "序号", "说明", "样例", "示例", "暂无", "无问题", "#n/a", "#ref!", "#value!", "null", "n/a", "--"}, folded(title)) || strings.HasPrefix(title, "=") {
		return SheetIssue{}, false
	}
	status := atColumn(row, c.status)
	state := folded(status)
	if closedStatus.MatchString(state) || c.doneFlag && slices.Contains([]string{"是", "yes", "y", "true", "1", "✓", "√"}, state) {
		file.Closed++
		return SheetIssue{}, false
	}
	owner := atColumn(row, c.owner)
	assigned := me.owns(owner)
	if !assigned && !slices.Contains([]string{"", "未指派", "待分配", "待定", "未分配", "暂无", "无", "-", "--", "/", "n/a", "待认领"}, folded(owner)) {
		file.Others++
		return SheetIssue{}, false
	}
	ref := atColumn(row, c.ref)
	id := first(ref, folded(title))
	d := Draft{Title: limited(title, 180), Priority: sheetPriority(atColumn(row, c.rank)), Due: sheetDeadline(atColumn(row, c.due), system1904)}
	if descr != "" && descr != title {
		d.Note = limited(descr, 1200)
	} else if utf8.RuneCountInString(title) > 180 {
		d.Note = limited(title, 1200)
	}
	if c.explicit && c.title != c.description && c.description >= 0 && c.owner < 0 && descr != "" && descr != title {
		d.Title = limited(title+" · "+descr, 180)
	}
	src := SheetSource{FileID: file.ID, File: file.Name, Sheet: limited(sheet, 80), Row: line, Reference: limited(ref, 96), Assignee: limited(owner, 96), Status: limited(status, 64)}
	src.Current = comparisonText(row, c.current)
	src.Proposed = comparisonText(row, c.proposed)
	open := activeStatus.MatchString(state) || c.doneFlag && slices.Contains([]string{"否", "no", "n", "false", "0"}, state)
	it := SheetIssue{ID: digest(file.ID, folded(sheet), id), Draft: d, Source: src, Mine: assigned && open}
	switch {
	case !assigned:
		it.Reason = "未注明负责人"
	case !open:
		it.Reason = "需确认处理状态"
	default:
		it.Reason = "本人负责"
	}
	return it, true
}

// Iterate rows instead of materializing all worksheets at once. Read cached
// values only. Never evaluate formulas or follow external workbook links.
func readWorkbook(ctx context.Context, path string, file *SheetFile, me aliases, limit int) (err error) {
	defer func() {
		if recover() != nil {
			err = errUnreadableBook
		}
	}()
	archive, e := zip.OpenReader(path)
	if e != nil {
		return errUnreadableBook
	}
	const maxExpanded = 128 << 20
	var total uint64
	for _, item := range archive.File {
		if len(archive.File) > 6000 || item.UncompressedSize64 > maxExpanded-total {
			archive.Close()
			return errUnreadableBook
		}
		total += item.UncompressedSize64
	}
	archive.Close()
	book, e := excelize.OpenFile(path, excelize.Options{TmpDir: filepath.Dir(path), RawCellValue: true, UnzipSizeLimit: maxExpanded, UnzipXMLSizeLimit: 8 << 20})
	if e != nil {
		return errUnreadableBook
	}
	defer book.Close()
	props, _ := book.GetWorkbookProps()
	system1904 := props.Date1904 != nil && *props.Date1904
	sheets := book.GetSheetList()
	if len(sheets) == 0 {
		return errUnreadableBook
	}
	seen := map[string]int{}
	lines := 0
	for i, sheet := range sheets {
		if i >= 200 {
			return errBookLimit
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		rows, e := book.Rows(sheet)
		if e != nil {
			err = errUnreadableBook
			continue
		}
		file.Sheets++
		contextual := issueContext.MatchString(sheet + " " + file.Name)
		var c issueColumns
		found := false
		for line := 1; rows.Next(); line++ {
			if ctx.Err() != nil {
				rows.Close()
				return ctx.Err()
			}
			lines++
			if lines > 150000 {
				rows.Close()
				return errBookLimit
			}
			data, e := rows.Columns(excelize.Options{RawCellValue: true})
			if e != nil {
				err = errUnreadableBook
				break
			}
			if len(data) == 0 {
				continue
			}
			// A data value can look exactly like a heading. A late header must
			// include a second independent column identifying an issue list.
			if cols, ok := header(data, contextual); ok && (line <= 30 && !found || cols.owner >= 0 || cols.status >= 0 || cols.ref >= 0 || cols.rank >= 0 || cols.due >= 0) {
				c = cols
				found = true
				continue
			}
			if !found {
				continue
			}
			issue, ok := c.candidate(data, file, sheet, line, me, system1904)
			if !ok {
				continue
			}
			if prev, exists := seen[issue.ID]; exists {
				if file.Issues[prev].Draft == issue.Draft && file.Issues[prev].Source.Status == issue.Source.Status && file.Issues[prev].Source.Assignee == issue.Source.Assignee && file.Issues[prev].Source.Current == issue.Source.Current && file.Issues[prev].Source.Proposed == issue.Source.Proposed {
					continue
				}
				// A repeated issue key with conflicting details is never auto-imported.
				file.Issues[prev].Mine = false
				file.Issues[prev].Reason = "编号或标题重复"
				issue.Mine = false
				issue.Reason = "编号或标题重复"
				issue.ID = digest(issue.ID, issue.Draft.Title, strconv.Itoa(line))
			}
			if len(file.Issues) >= limit {
				rows.Close()
				return errBookLimit
			}
			seen[issue.ID] = len(file.Issues)
			file.Issues = append(file.Issues, issue)
		}
		if rows.Error() != nil {
			err = errUnreadableBook
		}
		if rows.Close() != nil {
			err = errUnreadableBook
		}
	}
	return err
}
