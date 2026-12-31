package main

import (
	"crypto/rand"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// The source is always a saved local case. Error text and page evidence are
// presented for review, never copied into runnable code by the workbench.
type RepairSuggestion struct {
	Case        TestCase `json:"case"`
	BaseVersion string   `json:"baseVersion"`
	Browser     string   `json:"browser"`
	Field       string   `json:"field"`
	Advice      string   `json:"advice"`
	Earlier     string   `json:"earlier,omitempty"`
	Changed     bool     `json:"changed"`
}

func repairField(c *TestCase, browser string) *string {
	switch c.Mode {
	case "script":
		if browser == "ego" {
			return &c.EgoScript
		}
		return &c.Script
	case "yaml":
		return &c.YAML
	case "ai":
		return &c.Steps
	}
	return nil
}
func (w *Workbench) suggestRepair(runID, caseID string) (RepairSuggestion, error) {
	var out RepairSuggestion
	r, err := w.findRun(runID)
	if err != nil {
		return out, err
	}
	i := slices.IndexFunc(r.Cases, func(c CaseResult) bool { return c.ID == caseID && c.Status == "failed" })
	if i < 0 || r.Smoke || !complete(r) || r.Browser == "api" {
		return out, errors.New("请选择已完成的网页失败用例")
	}
	result := r.Cases[i]
	s := w.Library()
	c, ok := s.caseByID(result.subject())
	if !ok || c.Mode != result.Mode || c.ProjectID != result.ProjectID || repairField(&c, r.Browser) == nil {
		return out, errors.New("用例已删除、移组、改变执行模式或来自临时文件，请检查当前用例")
	}
	out.Case = c
	out.Browser = r.Browser
	out.BaseVersion = caseVersion(c)
	out.Changed = result.Version == "" || out.BaseVersion != result.Version
	if result.BaseID != "" || strings.Contains(*repairField(&c, r.Browser), "{{step:") {
		rows, e := s.expandRows([]TestCase{c}, launchOptions{Browser: r.Browser, ParentID: r.ID, RetryCases: map[string]CaseResult{result.ID: result}})
		if e != nil {
			return out, e
		}
		out.Changed = len(rows) != 1 || rows[0].Version != result.Version
	}
	out.Field = map[string]string{"ai": "中文操作", "script": "Playwright 脚本", "yaml": "YAML"}[c.Mode]
	if c.Mode == "script" && r.Browser == "ego" {
		out.Field = "ego lite 脚本"
	}
	kind, advice := classify(result, r.Error)
	where := "没有可靠的失败步骤，先核对日志。"
	if step := result.failedStep(); step != nil {
		where = fmt.Sprintf("第 %d 步耗时 %d 毫秒。", result.FailedStep, step.Duration)
		if kind == "断言" {
			advice = "先核对失败页面上的实际结果。确认业务预期没有变化后，检查操作是否完成、断言对象是否正确。请保留原有验证。"
		}
		if kind == "定位" {
			advice = "对照页面中的控件名称和可见时机，优先使用唯一的角色、标签或测试标识定位。"
		}
		if kind == "超时" {
			advice = "检查上一操作后页面应出现的内容，改用明确的等待条件，避免重复提交。"
		}
	}
	if result.Screenshot {
		where += "请对照页面截图。"
	} else if result.Video != "" {
		where += "请查看失败前的录屏。"
	}
	out.Advice = where + advice
	history, err := w.summaries()
	if err != nil {
		return out, err
	}
	ref := r
	ref.Cases = []CaseResult{result}
	f := analyze(ref, history, "")[0]
	if f.LastPassedID != "" {
		for _, run := range history {
			if run.ID != f.LastPassedID {
				continue
			}
			for _, passed := range run.Cases {
				if passed.ID != caseID || passed.Version == "" || passed.Version == out.BaseVersion {
					continue
				}
				for _, version := range s.Versions {
					prior := version.Case
					if prior.ID != c.ID || prior.Mode != c.Mode || version.Version != passed.Version || prior.URL != c.URL || prior.Data != c.Data {
						continue
					}
					text := *repairField(&prior, r.Browser)
					if text != "" && text != *repairField(&c, r.Browser) {
						out.Earlier = text
					}
					break
				}
			}
			break
		}
	}
	return out, nil
}
func (w *Workbench) repairDraft(runID, caseID, version, body string) (Draft, error) {
	p, err := w.suggestRepair(runID, caseID)
	if err != nil {
		return Draft{}, err
	}
	if version == "" || version != p.BaseVersion {
		return Draft{}, errConflict
	}
	c := p.Case
	field := repairField(&c, p.Browser)
	if strings.TrimSpace(body) == "" || strings.TrimSpace(*field) == strings.TrimSpace(body) {
		return Draft{}, errors.New("请修改建议内容后提交草稿")
	}
	*field = body
	items := []TestCase{c}
	if err = w.validateDrafts(items); err != nil {
		return Draft{}, err
	}
	c = items[0]
	if c.URL != p.Case.URL {
		return Draft{}, errors.New("修复草稿不能更改入口网址")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	s := w.state
	if err = s.validateReview(c, version, "repair"); err != nil {
		return Draft{}, err
	}
	if _, err = s.expandShared(c, p.Browser); err != nil {
		return Draft{}, err
	}
	d := Draft{ID: rand.Text(), Case: c, Source: "repair", Status: "pending", Created: time.Now().UnixMilli(), BaseVersion: version, RepairRun: runID, RepairCase: caseID, Advice: p.Advice}
	s.Drafts = append([]Draft{d}, s.Drafts...)
	return d, w.save(s)
}
func (d *Desktop) SuggestRepair(runID, caseID string) (RepairSuggestion, error) {
	return localCall[RepairSuggestion](d.client, "suggestRepair", desktopArgs{ID: runID, BaseID: caseID})
}
func (d *Desktop) RepairDraft(runID, caseID, version, body string) (Draft, error) {
	return localCall[Draft](d.client, "repairDraft", desktopArgs{ID: runID, BaseID: caseID, Key: version, Action: body})
}

// Local repair can also target an existing ungrouped case. External drafts
// continue to require a scoped project grant and an existing project.
func (s Workspace) validateReview(c TestCase, version, source string) error {
	if source != "repair" || c.ProjectID != "" {
		return s.validateBase(c, version)
	}
	saved, ok := s.caseByID(c.ID)
	if !ok || saved.ProjectID != "" || caseVersion(saved) != version {
		return errConflict
	}
	if saved.HasLogin && loginSite(saved.URL) != loginSite(c.URL) {
		return errSiteChanged
	}
	return nil
}
