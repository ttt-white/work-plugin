package desk

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"
	bolt "go.etcd.io/bbolt"
)

func TestWorkbooks(t *testing.T) {
	names := sheetNames(Account{ID: account, Name: "程安"}, "安安，PA")
	for _, name := range []string{"@程安、李欣", "@程安 @李欣", "@李欣 @程安（开发）", "李欣 / 程安（前端）", "安安", "Ｐａ", "person"} {
		if !names.owns(name) {
			t.Error(name)
		}
	}
	for _, name := range []string{"我是程安", "程安平 @李欣", "程安平", "请程安确认", ""} {
		if names.owns(name) {
			t.Error(name)
		}
	}
	file := SheetFile{Name: "issues.xlsx", ID: "workbook"}
	p := filepath.Join("../../tests/fixture", "issues.xlsx")
	requireOK(t, readWorkbook(t.Context(), p, &file, names, 100))
	if file.Sheets != 3 || len(file.Issues) != 5 || file.Closed != 1 || file.Others != 1 {
		t.Fatal(file)
	}
	first := file.Issues[0]
	if first.Source.Row != 4 || first.Source.Sheet != "问题清单" || first.Source.Reference != "APP-021" || first.Draft.Priority != 30 || !first.Mine || time.UnixMilli(first.Draft.Due).Format(time.DateTime) != "2027-01-06 18:00:00" {
		t.Fatal(first)
	}
	if first.Source.Current != "全部月份，所有部门" || first.Source.Proposed != "保留当前选中的月份和部门" || file.Issues[1].Source.Proposed != "" {
		t.Fatal("comparison columns or blank cells not preserved")
	}
	if file.Issues[1].Mine || file.Issues[2].Mine || !file.Issues[3].Mine || !file.Issues[4].Mine || file.Issues[3].Draft.Priority != 40 || file.Issues[3].Draft.Due == 0 {
		t.Fatal("assignment, priority or date")
	}
	file = SheetFile{}
	if !errors.Is(readWorkbook(t.Context(), p, &file, names, 2), errBookLimit) || len(file.Issues) != 2 {
		t.Error("partial workbook must be marked incomplete")
	}
	file = SheetFile{}
	bad := filepath.Join(t.TempDir(), "bad.xlsx")
	requireOK(t, os.WriteFile(bad, []byte("not a spreadsheet"), 0600))
	if !errors.Is(readWorkbook(t.Context(), bad, &file, names, 22), errUnreadableBook) {
		t.Error("corrupt workbook")
	}
}
func TestSheetComparisonColumns(t *testing.T) {
	for _, pair := range [][2]string{{"当前渲染示例", "建议值（去技术细节版）"}, {"原文案", "期望文案"}, {"Current Value", "Proposed_Value"}, {"Original Value", "Suggested value"}} {
		c, ok := header([]string{"问题分类", "建议处理方式", "多语言键", "原表行数", "当前新模板", pair[0], pair[1], "人工核对结论"}, false)
		if !ok {
			t.Fatal(pair)
		}
		row := []string{"筛选条件", "保留范围", "selector.name", "65", "未展开模板", " 所有月份\n所有部门 ", " 所选月份 ", ""}
		it, ok := c.candidate(row, &SheetFile{}, "示例", 4, aliases{}, false)
		if !ok || it.Mine || it.Source.Current != "所有月份\n所有部门" || it.Source.Proposed != "所选月份" || it.Source.Reference != "selector.name" || it.Draft.Title != "筛选条件 · 保留范围" || it.Draft.Note != "保留范围" {
			t.Fatal(pair, it)
		}
	}
	if _, ok := header([]string{"当前值", "建议值", "状态"}, false); ok {
		t.Fatal("comparison alone is not an issue list")
	}
	c, ok := header([]string{"问题", "当前值", "当前渲染示例", "原值", "建议值"}, false)
	if !ok || c.current != 2 || c.proposed != 4 {
		t.Fatal("use the rendered value when present")
	}
	if comparisonText([]string{strings.Repeat("字", 481)}, 0) != strings.Repeat("字", 479)+"…" || comparisonText([]string{""}, 3) != "" {
		t.Fatal("unsafe truncation or missing column")
	}
}

func TestSheetConflictingValues(t *testing.T) {
	f := excelize.NewFile()
	defer f.Close()
	set := func(cell string, row ...any) { requireOK(t, f.SetSheetRow("Sheet1", cell, &row)) }
	set("A1", "问题编号", "问题描述", "负责人", "状态", "当前值", "建议值")
	set("A2", "A", "修复选项", "程安", "待处理", "全部", "按月")
	set("A3", "A", "修复选项", "程安", "待处理", "全部", "按月")
	set("A4", "A", "修复选项", "程安", "待处理", "全部", "按周")
	set("A5", "B", "地区选项", "程安", "待处理", "全部", "上海")
	set("A6", "B", "地区选项", "程安", "待处理", "北京", "上海")
	path := filepath.Join(t.TempDir(), "conflict.xlsx")
	requireOK(t, f.SaveAs(path))
	file := SheetFile{ID: "compare"}
	requireOK(t, readWorkbook(t.Context(), path, &file, aliases{"程安": true}, 100))
	if len(file.Issues) != 4 {
		t.Fatal("identical rows should collapse, conflicting values must remain", file)
	}
	seen := map[string]bool{}
	for idx, it := range file.Issues {
		if it.Mine || it.Reason != "编号或标题重复" || seen[it.ID] || it.Source.Row != []int{2, 4, 5, 6}[idx] {
			t.Fatal(it)
		}
		seen[it.ID] = true
	}
}

func TestPreventIncidentalColumnAndRepeat(t *testing.T) {
	f := excelize.NewFile()
	defer f.Close()
	set := func(cell string, row ...any) { requireOK(t, f.SetSheetRow("Sheet1", cell, &row)) }
	set("A1", "表名", "类型", "描述", "备注")
	set("A1862", "记录", "列", "故障描述", "文字")
	set("A1863", "其他内容", "列", "不能收集")
	set("A1864", "问题编号", "问题标题", "负责人", "是否完成")
	set("A1865", "a", "回归测试", "程安", "否")
	set("A1866", "a", "另一个标题", "程安", "否")
	set("A1867", "b", "已完成的任务", "程安", "是")
	path := filepath.Join(t.TempDir(), "schema.xlsx")
	requireOK(t, f.SaveAs(path))
	file := SheetFile{}
	requireOK(t, readWorkbook(t.Context(), path, &file, aliases{"程安": true}, 100))
	if len(file.Issues) != 2 || file.Issues[0].Mine || file.Issues[1].Mine || file.Closed != 1 || file.Issues[0].ID == file.Issues[1].ID {
		t.Fatal(file)
	}
}
func TestRollingMonth(t *testing.T) {
	for date, want := range map[string]string{"2026-12-27": "2026-11-27", "2026-03-31": "2026-02-28", "2024-03-31": "2024-02-29", "2026-01-30": "2025-12-30"} {
		now, err := time.ParseInLocation(time.DateTime, date+" 08:44:30", time.Local)
		requireOK(t, err)
		if previousMonth(now).Format(time.DateTime) != want+" 00:00:00" || previousMonth(now) != previousMonth(now.Add(8*time.Hour)) {
			t.Error(date)
		}
	}
}
func (h *harness) scan(t *testing.T, mode string, opt SheetOptions) SheetReport {
	t.Helper()
	h.mode(t, mode)
	requireOK(t, h.StartSheetScan(account, opt))
	snap := h.wait(t, func(s Snapshot) bool { return !s.SheetProgress.Busy })
	if snap.SheetProgress.Error != "" {
		t.Fatal(snap.SheetProgress.Error)
	}
	report, err := h.SheetResults(account)
	requireOK(t, err)
	return report
}
func TestSheetCollection(t *testing.T) {
	h := setup(t)
	h.connect(t)
	pref := h.view(t).Prefs
	pref.AutoSync = true
	requireOK(t, h.Preferences(account, pref, true))
	opt := SheetOptions{Auto: true}
	before := time.Now().UnixMilli()
	r := h.scan(t, "sheets", opt)
	if r.End < before || r.End > time.Now().UnixMilli() {
		t.Fatal("scan boundary does not reflect when the collection started")
	}
	if len(r.Files) != 3 || r.Created != 2 || len(r.Warnings) != 0 || len(h.view(t).Tasks) != 2 {
		t.Fatal(r, h.log())
	}
	i := slices.IndexFunc(r.Files, func(f SheetFile) bool { return f.Name == "新版体验问题汇总.XLSX" })
	if i < 0 {
		t.Fatal(r)
	}
	file := r.Files[i]
	if file.Origin != "最近访问" || len(file.Issues) != 4 || file.Issues[0].TaskID == "" || file.Closed != 1 || file.Others != 2 {
		t.Fatal(file)
	}
	calls := sheetCalls(t, h.log())
	if calls["+recent"] != 3 || calls["+inspect"] != 5 || calls["+download"] != 4 || strings.Contains(h.log(), "安安") {
		t.Fatal(h.log())
	}
	if !r.within(file.Time) || slices.ContainsFunc(r.Files, func(f SheetFile) bool {
		return f.Origin != "最近访问" || f.Name == "旧文件名.xlsx" || f.Name == "相同的副本.xlsx"
	}) {
		t.Fatal("wrong source, date or deduplication")
	}
	original := h.view(t).Tasks[0]
	if original.Spreadsheet == nil || original.Sync != "local" {
		t.Fatal(original)
	}
	requireOK(t, h.ChangeTask(account, original.ID, original.Revision, "done"))
	id := file.Issues[1].ID
	if _, e := h.ImportSheetIssues(account, r.ID, []string{id, "untrusted"}); !errors.Is(e, errStale) || len(h.view(t).Tasks) != 2 {
		t.Fatal("must roll back the entire invalid batch")
	}
	for _, want := range []int{1, 0} {
		n, e := h.ImportSheetIssues(account, r.ID, []string{id, id})
		requireOK(t, e)
		if n != want {
			t.Fatal(n)
		}
	}
	next := h.scan(t, "sheets", opt)
	if next.Created != 0 || len(h.view(t).Tasks) != 3 || !slices.ContainsFunc(h.view(t).Tasks, func(a Task) bool { return a.Done && a.ID == original.ID }) {
		t.Fatal("rescan modified tasks")
	}
	if _, e := h.ImportSheetIssues(account, r.ID, []string{id}); !errors.Is(e, errStale) {
		t.Fatal("accepted stale import")
	}
	requireOK(t, h.Choose(second))
	r2, e := h.SheetResults(second)
	requireOK(t, e)
	if r2.ID != "" || len(h.view(t).Tasks) != 0 {
		t.Fatal("profile isolation")
	}
	if _, e := h.SheetResults(account); !errors.Is(e, errStale) {
		t.Fatal("foreign profile")
	}
	requireOK(t, h.Choose(account))
	requireOK(t, h.ClearSheetResults(account, next.ID))
	if len(h.view(t).Tasks) != 3 {
		t.Fatal("clearing preview removed tasks")
	}
	h.shutdown()
	other := reopen(t, h.dir)
	other.connect(t)
	after := other.scan(t, "sheets", SheetOptions{Auto: true, Aliases: "安安"})
	if after.Created != 1 || len(other.view(t).Tasks) != 4 || len(after.Files) != 3 {
		t.Fatal(after)
	}
}
func TestSheetErrorsAndCancellation(t *testing.T) {
	h := setup(t)
	h.connect(t)
	r := h.scan(t, "sheets-fail", SheetOptions{})
	if len(r.Files) != 3 || !slices.ContainsFunc(r.Files, func(f SheetFile) bool {
		return strings.Contains(f.Problem, "权限") && !strings.Contains(f.Problem, "secret")
	}) || len(h.view(t).Tasks) != 0 {
		t.Fatal(r)
	}
	h.mode(t, "sheets-wait")
	requireOK(t, h.StartSheetScan(account, SheetOptions{Auto: true}))
	if h.StartSheetScan(account, SheetOptions{}) == nil || h.Choose(second) == nil || h.ClearSheetResults(account, r.ID) == nil {
		t.Fatal("mutations allowed while scanning")
	}
	requireOK(t, h.CancelSheetScan(account))
	h.wait(t, func(s Snapshot) bool { return strings.Contains(s.SheetProgress.Error, "取消") })
	after, e := h.SheetResults(account)
	requireOK(t, e)
	if after.ID != r.ID {
		t.Fatal("cancel lost previous scan")
	}
	h.mode(t, "sheets-offline")
	requireOK(t, h.StartSheetScan(account, SheetOptions{}))
	h.wait(t, func(s Snapshot) bool { return strings.Contains(s.SheetProgress.Error, "保留") })
	after, e = h.SheetResults(account)
	requireOK(t, e)
	if after.ID != r.ID {
		t.Fatal("error lost previous scan")
	}
	r = h.scan(t, "sheets-loop", SheetOptions{})
	if len(r.Warnings) == 0 || len(r.Files) == 0 {
		t.Fatal("missing partial result")
	}
	r = h.scan(t, "sheets-partial", SheetOptions{})
	if len(r.Files) != 1 || len(r.Warnings) == 0 || r.Files[0].Name != "新版体验问题汇总.XLSX" {
		t.Fatal("partial page is not visit filtered")
	}
	sheetCalls(t, h.log())
}

func TestSheetForwardedCopiesAndDeletedTask(t *testing.T) {
	h := setup(t)
	h.connect(t)
	persist := func(fileID, content string, expect int) SheetReport {
		t.Helper()
		file := SheetFile{ID: fileID, Name: fileID + ".xlsx", Content: content}
		requireOK(t, readWorkbook(t.Context(), filepath.Join("../../tests/fixture", "issues.xlsx"), &file, aliases{"程安": true}, 100))
		r := SheetReport{ID: newID(), Files: []SheetFile{file}}
		requireOK(t, h.mutate(account, func(p *bolt.Bucket) error {
			n, err := addIssues(p, r, nil, true)
			if err != nil {
				return err
			}
			if n != expect {
				t.Errorf("new tasks %d, want %d", n, expect)
			}
			return put(p, sheetReportKey, r)
		}))
		saved, err := h.SheetResults(account)
		requireOK(t, err)
		return saved
	}
	first := persist("attachment", "body-1", 2)
	id := first.Files[0].Issues[0].TaskID
	requireOK(t, h.ChangeTask(account, id, 1, "done"))
	requireOK(t, h.ClearSheetResults(account, first.ID))
	copy := persist("forwarded", "body-1", 0)
	if copy.Files[0].Issues[0].TaskID != id {
		t.Fatal("forwarded copy lost task link")
	}
	revised := persist("forwarded", "body-2", 0)
	if revised.Files[0].Issues[0].TaskID != id {
		t.Fatal("revised file lost task link")
	}
	requireOK(t, h.ChangeTask(account, id, 2, "delete"))
	deleted := persist("another copy", "body-2", 0)
	issue := deleted.Files[0].Issues[0]
	if !issue.Deleted || issue.TaskID != "" || len(h.view(t).Tasks) != 1 {
		t.Fatal("automatic scan recreated a deleted item")
	}
	n, err := h.ImportSheetIssues(account, deleted.ID, []string{issue.ID})
	requireOK(t, err)
	if n != 1 || len(h.view(t).Tasks) != 2 {
		t.Fatal("explicit restore failed")
	}
	persist("forwarded", "body-2", 0)
}

// Validate the actual subprocess arguments, not only the visible rows. A
// filtered-out preview would be too late to prevent an unwanted download.
func sheetCalls(t *testing.T, log string) map[string]int {
	t.Helper()
	calls := map[string]int{}
	for _, line := range strings.Split(strings.TrimSpace(log), "\n") {
		var args []string
		requireOK(t, json.Unmarshal([]byte(line), &args))
		if len(args) >= 2 && args[0] == "profile" && args[1] == "list" {
			continue
		}
		if len(args) < 6 || args[0] != "--profile" || args[1] != account || args[2] != "drive" {
			t.Fatalf("unexpected command %v", args)
		}
		calls[args[3]]++
		switch args[3] {
		case "+recent":
			if args[4] != "--operate-type" || args[5] != "0" {
				t.Fatalf("not a personal visit lookup %v", args)
			}
		case "+inspect", "+download":
			if args[4] != "--node" || !slices.Contains([]string{"issues", "drive", "extra", "copy", "doc", "macro", "no-ext", "mismatch", "missing"}, args[5]) {
				t.Fatalf("unvisited node accessed %v", args)
			}
			if args[3] == "+download" && !slices.Contains([]string{"issues", "drive", "extra", "copy"}, args[5]) {
				t.Fatalf("unverified download %v", args)
			}
		default:
			t.Fatalf("unexpected file source %v", args)
		}
	}
	return calls
}

func TestSheetVisitScope(t *testing.T) {
	for _, mode := range []string{"sheets-unvisited", "sheets-empty", "sheets-types", "sheets-no-issues"} {
		t.Run(mode, func(t *testing.T) {
			h := setup(t)
			h.connect(t)
			r := h.scan(t, mode, SheetOptions{Auto: true, Aliases: "安安"})
			calls := sheetCalls(t, h.log())
			if calls["+recent"] != 1 {
				t.Fatal(calls)
			}
			switch mode {
			case "sheets-unvisited", "sheets-empty":
				if len(r.Files) != 0 || r.Created != 0 || calls["+inspect"] != 0 || calls["+download"] != 0 || (mode == "sheets-unvisited") != (len(r.Warnings) > 0) {
					t.Fatal("missing, stale, edited or unverified visit triggered file access", calls, r)
				}
			case "sheets-types":
				if calls["+download"] != 1 || len(r.Files) != 1 || len(r.Warnings) != 2 || r.Files[0].Name != "新版体验问题汇总.XLSX" {
					t.Fatal("non-XLSX or unverified file ID downloaded", r, calls)
				}
			case "sheets-no-issues":
				if calls["+download"] != 1 || len(r.Files) != 1 || r.Created != 0 || r.Files[0].Sheets != 1 || len(r.Files[0].Issues) != 0 {
					t.Fatal("keep valid visits with no issues", r, calls)
				}
			}
		})
	}
}
func TestSheetVisitRangeAndDownloadGuard(t *testing.T) {
	h := setup(t)
	h.connect(t)
	h.mode(t, "sheets-edge")
	now := time.Date(2026, 12, 27, 15, 0, 0, 83*int(time.Millisecond), time.Local)
	s := sheetReader{cli: h.Service.cli, account: Account{ID: account}, now: now}
	r, err := s.collect(t.Context())
	requireOK(t, err)
	if len(r.Files) != 2 || r.Files[0].Time != r.End || r.Files[1].Time != r.Start || r.Start != previousMonth(now).UnixMilli() {
		t.Fatal("wrong visit window", r)
	}
	for _, ref := range []visitedWorkbook{{id: "old", name: "a.xlsx", accessed: r.Start - 1}, {id: "future", name: "b.xlsx", accessed: r.End + 1}, {id: "future", name: "c.xlsm", accessed: r.End}, {id: "none", name: "d.xlsx"}} {
		if _, _, e := s.fetch(t.Context(), ref, t.TempDir()); e == nil {
			t.Fatal("accepted ineligible download")
		}
	}
	calls := sheetCalls(t, h.log())
	if calls["+inspect"] != 2 || calls["+download"] != 2 {
		t.Fatal(calls)
	}
}
func TestSheetRejectLegacyPreview(t *testing.T) {
	h := setup(t)
	h.connect(t)
	stale := SheetReport{ID: "legacy", Files: []SheetFile{{Name: "收到但未打开.xlsx", Origin: "聊天附件", Issues: []SheetIssue{{ID: "stale", Draft: Draft{Title: "旧问题"}}}}}}
	requireOK(t, h.mutate(account, func(p *bolt.Bucket) error { return put(p, []byte("sheetReport.v1"), stale) }))
	r, err := h.SheetResults(account)
	requireOK(t, err)
	if r.ID != "" || len(r.Files) != 0 {
		t.Fatal("legacy preview visible")
	}
	if _, err = h.ImportSheetIssues(account, stale.ID, []string{"stale"}); !errors.Is(err, errStale) {
		t.Fatal("legacy preview accepted")
	}
	current := h.scan(t, "sheets-empty", SheetOptions{})
	if current.ID == "" || current.ID == stale.ID {
		t.Fatal("expected a fresh report")
	}
	if _, err = h.ImportSheetIssues(account, current.ID, []string{"stale"}); !errors.Is(err, errStale) {
		t.Fatal("report accepted an issue from another source")
	}
	requireOK(t, h.mutate(account, func(p *bolt.Bucket) error {
		var original SheetReport
		if err := get(p, []byte("sheetReport.v1"), &original); err != nil || original.ID != stale.ID {
			return errors.New("unrelated preview modified")
		}
		return nil
	}))
}
