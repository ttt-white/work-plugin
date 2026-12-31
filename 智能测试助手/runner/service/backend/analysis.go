package main

import (
	"cmp"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

type TaskBoard struct {
	HasTimed    bool          `json:"hasTimed,omitempty"`
	Notices     []TimedNotice `json:"notices,omitempty"`
	Active      []Run         `json:"active"`
	Used        int           `json:"used"`
	Limit       int           `json:"limit"`
	Connections int64         `json:"connections"`
	Revision    uint64        `json:"revision"`
	Pending     int           `json:"pending"`
}

type BoardUpdate struct {
	Version     string            `json:"version"`
	RunVersions map[string]uint64 `json:"runVersions,omitempty"`
	Board       *TaskBoard        `json:"board,omitempty"`
}

func (w *Workbench) board() TaskBoard { return *w.boardChanges("").Board }
func (w *Workbench) boardChanges(previous string) BoardUpdate {
	w.mu.Lock()
	s := w.state
	rev := w.revision.Load()
	w.mu.Unlock()
	w.runMu.Lock()
	defer w.runMu.Unlock()
	activity := w.boardVersion
	for _, t := range w.tasks {
		activity += t.changes
	}
	clients := w.clients.Load()
	version := fmt.Sprintf("%s:%d:%d:%d", w.boardEpoch, rev, activity, clients)
	if version == previous {
		return BoardUpdate{Version: version}
	}
	b := TaskBoard{HasTimed: slices.ContainsFunc(s.Timed, func(x TimedSuite) bool { return x.Paused == "" }), Notices: slices.Clone(w.timedNotices), Active: []Run{}, Used: w.slots.used, Limit: w.slots.limit, Connections: clients, Revision: rev}
	for _, d := range s.Drafts {
		if d.Status == "pending" {
			b.Pending++
		}
	}
	// The token covers the whole board. Per-run counters let the UI retain
	// unchanged batches when other tasks update or clients connect.
	var versions map[string]uint64
	if len(w.tasks) > 0 {
		versions = make(map[string]uint64, len(w.tasks))
	}
	for i := len(w.tasks) - 1; i >= 0; i-- {
		task := w.tasks[i]
		versions[task.run.ID] = task.changes
		b.Active = append(b.Active, task.run.snapshot())
	}
	return BoardUpdate{Version: version, Board: &b, RunVersions: versions}
}
func (w *Workbench) findRun(id string) (Run, error) {
	w.runMu.Lock()
	for _, t := range w.tasks {
		if t.run.ID == id {
			r := t.run.snapshot()
			w.runMu.Unlock()
			return r, nil
		}
	}
	w.runMu.Unlock()
	if filepath.IsLocal(id) && filepath.Base(id) == id && id != "." {
		dir := filepath.Join(w.home, "runs", id)
		if st, err := os.Lstat(dir); err == nil && st.IsDir() {
			if r, ok := readHistoryRow(dir, false); ok {
				return r, nil
			}
		}
	}
	return Run{}, errors.New("未找到该批次")
}
func (w *Workbench) allRuns() ([]Run, error) {
	active := w.board().Active
	history, err := w.summaries()
	if err != nil {
		return nil, err
	}
	// A batch may finish while the index is being loaded. Compare only
	// against the live IDs, not every historical row appended so far.
	live := make(map[string]bool, len(active))
	for _, r := range active {
		live[r.ID] = true
	}
	for _, r := range history {
		if !live[r.ID] {
			active = append(active, r)
		}
	}
	slices.SortStableFunc(active, func(a, b Run) int { return cmp.Compare(b.Started, a.Started) })
	return active, nil
}
func complete(r Run) bool { return r.Status != "running" && r.Status != "stopping" }
func (w *Workbench) retryOptions(r Run, source string) (launchOptions, error) {
	return w.retrySelection(r, source, nil)
}
func (w *Workbench) retrySelection(r Run, source string, ids []string) (launchOptions, error) {
	if !complete(r) || r.Smoke {
		return launchOptions{}, errors.New("请选择已结束的用例批次")
	}
	s := w.Library()
	opts := launchOptions{SuiteID: r.SuiteID, SuiteName: r.SuiteName, EnvironmentID: r.EnvironmentID, EnvironmentName: r.EnvironmentName, PreviousModel: r.Model, PreviousModelKey: r.ModelKey, RetryCases: map[string]CaseResult{}, Source: source, Browser: r.Browser, Workers: max(1, r.Workers), ParentID: r.ID}
	if r.ChecksHash != "" {
		suite, e := s.suite(r.SuiteID)
		if agentSource(source) || e != nil || suite.Checks.hash() != r.ChecksHash {
			return opts, errors.New("原批次页面检查配置已改变或不可用，请在桌面端重新预览套件")
		}
		opts.Checks = suite.Checks
	}
	for _, result := range r.Cases {
		if result.Status != "failed" || len(ids) > 0 && !slices.Contains(ids, result.ID) {
			continue
		}
		opts.RetryOrder = append(opts.RetryOrder, result.ID)
		if result.Flow != nil {
			if source != "desktop" {
				return opts, denied("动线仅支持桌面端运行")
			}
			if !slices.Contains(opts.FlowRefs, result.Flow.Ref) {
				opts.FlowRefs = append(opts.FlowRefs, result.Flow.Ref)
			}
			opts.RetryCases[result.ID] = result
			continue
		}
		c, ok := s.caseByID(result.subject())
		if !ok {
			return opts, errors.New("失败用例已删除或来自临时文件，无法重跑")
		}
		if agentSource(source) && (c.ProjectID != result.ProjectID || c.Mode != result.Mode) {
			return opts, errors.New("用例所属项目或模式已更改，请重新查询后运行")
		}
		opts.RetryCases[result.ID] = result
		if !slices.Contains(opts.IDs, c.ID) {
			opts.IDs = append(opts.IDs, c.ID)
		}
	}
	if len(ids) > 0 && len(opts.RetryCases) != len(ids) {
		return opts, errors.New("只能选择原批次中失败的用例")
	}
	if len(opts.IDs) == 0 && len(opts.FlowRefs) == 0 {
		return opts, errors.New("没有可重跑的失败用例")
	}
	return opts, nil
}

type Finding struct {
	ModelChanged    bool   `json:"modelChanged,omitempty"`
	CaseID          string `json:"caseId"`
	Name            string `json:"name"`
	Status          string `json:"status"`
	Failure         string `json:"failure"`
	Advice          string `json:"advice"`
	Change          string `json:"change"`
	PreviousID      string `json:"previousId"`
	PreviousStatus  string `json:"previousStatus"`
	LastPassedID    string `json:"lastPassedId"`
	LastPassedAt    int64  `json:"lastPassedAt"`
	Duration        int64  `json:"duration"`
	Delta           int64  `json:"delta"`
	Version         string `json:"version"`
	PreviousVersion string `json:"previousVersion"`
	Changed         bool   `json:"changed"`
}

func classify(c CaseResult, batchError string) (string, string) {
	if c.Status != "failed" {
		return "", ""
	}
	if c.Mode == "api" {
		advice := map[string]string{
			"变量绑定": "检查变量和来源步骤、数据列及目标站点是否匹配。",
			"变量提取": "核对来源步骤的响应字段路径和标量类型。",
			"接口契约": "对照 OpenAPI 定义检查状态码、媒体类型、字段和必填项。",
			"接口认证": "检查目标环境、项目和" + credentialStore + "中的认证配置。", "网络异常": "检查实际站点、网络和 TLS 证书。", "超时": "检查服务响应时间与请求超时设置。", "HTTP 状态": "核对接口地址、请求方法和预期状态码。", "接口断言": "逐项核对响应 JSON 的字段、类型与耗时。", "响应过大": "缩小请求范围，或使用分页获取响应。", "请求配置": "检查接口参数和 JSON 请求体。"}
		if tip := advice[c.FailureKind]; tip != "" {
			return c.FailureKind, tip
		}
		return "接口请求", "在桌面端查看请求记录和失败步骤。"
	}
	if c.FailureKind == "视觉回归" {
		return "视觉回归", "在运行报告中核对当前截图、基线和差异，确认变更后再批准。"
	}
	if c.FailureKind == "网络模拟" {
		return "网络模拟", "检查模拟规则与实际请求的方法、站点和路径。"
	}
	if c.FailureKind == "可访问性" {
		return "可访问性", "检查可见控件的名称、键盘操作和文字对比度。"
	}
	msg := strings.ToLower(c.Error)
	if msg == "" || msg == "测试未正常完成" {
		msg = strings.ToLower(batchError)
	}
	// Recorded phases win over legacy text matching. Ignore unknown codes.
	if slices.Contains([]string{"登录", "页面加载", "模型", "断言", "定位", "超时", "规划上限", "脚本"}, c.FailureKind) {
		msg = c.FailureKind
	}
	matches := func(words ...string) bool {
		for _, word := range words {
			if strings.Contains(msg, word) {
				return true
			}
		}
		return false
	}
	switch {
	case matches("planning cycle limit", "规划上限", "replanningcyclelimit"):
		return "规划上限", "检查是否反复操作同一控件。可以拆分步骤，也可以在「运行设置」或「提示词试跑」调整每步重新规划上限。"
	case matches("登录", "钥匙串", "凭据管理器", "login"):
		return "登录", "检查登录页、账号配置和同源跳转，避免重复提交。"
	case matches("页面加载", "页面返回 http", "net::err_", "page.goto", "navigation failed"):
		return "页面加载", "检查目标地址、网络和响应状态。"
	case matches("断言", "expect(", "expected:", "assert", "tobevisible", "tohave"):
		return "断言", "对照最后一个验证步骤和页面状态，检查预期是否仍然成立。"
	case matches("模型", "api key", "model ", "openai") && (c.Mode != "script" || c.FailureKind == "模型"):
		return "模型", "检查模型能力、接口授权和可用额度。"
	case matches("定位", "locator", "locate", "element not found", "strict mode", "找不到元素"):
		return "定位", "核对元素名称、选择器和可见时机。"
	case matches("超时", "timeout", "timed out"):
		return "超时", "查看最后完成的步骤，排查等待条件和页面响应。"
	case matches("syntaxerror", "typeerror", "referenceerror", "脚本", "javascript") || c.Mode == "script":
		return "脚本", "检查脚本语法、所选浏览器和 API 调用。"
	default:
		return "未知", "在桌面端检查执行日志和对应回放。"
	}
}

// A nil/legacy origin matches only other legacy records. Never guess a
// historical target from the current editable URL. Positional YAML IDs from
// old clients cannot identify a file across batches.
type comparisonKey struct{ id, mode, origin string }

func (c CaseResult) comparison() comparisonKey { return comparisonKey{c.ID, c.Mode, c.Origin} }
func (c CaseResult) comparable() bool {
	return c.ID != "" && !strings.HasPrefix(c.ID, "yaml-file-") && (c.Status == "passed" || c.Status == "failed")
}
func comparisonIndex(r Run) map[comparisonKey]int {
	m := make(map[comparisonKey]int, len(r.Cases))
	for i, c := range r.Cases {
		m[c.comparison()] = i
	}
	return m
}
func analyze(target Run, history []Run, baseID string) []Finding {
	results := make([]Finding, len(target.Cases))
	pending := comparisonIndex(target)
	for i, c := range target.Cases {
		f := Finding{CaseID: c.ID, Name: c.Name, Status: c.Status, Duration: c.Duration, Version: c.Version, Change: "首次执行"}
		f.Failure, f.Advice = classify(c, target.Error)
		if baseID != "" {
			f.Change = "无可比记录"
		}
		if c.Status != "failed" && c.Status != "passed" {
			f.Change = "未完成"
		}
		results[i] = f
	}
	// Summaries are sorted by descending start time. Visit each old row once,
	// even when many cases have never passed and require a long search.
	for _, old := range history {
		if len(pending) == 0 {
			break
		}
		if old.ID == target.ID || old.Browser != target.Browser || old.Smoke != target.Smoke || !complete(old) {
			continue
		}
		before := old.Started < target.Started
		if !before && old.ID != baseID {
			continue
		}
		for _, x := range old.Cases {
			key := x.comparison()
			i, ok := pending[key]
			if !ok || !x.comparable() {
				continue
			}
			c, f := target.Cases[i], &results[i]
			if before && f.LastPassedID == "" && x.Status == "passed" {
				f.LastPassedID = old.ID
				f.LastPassedAt = old.Started
			}
			if f.PreviousID == "" && (baseID == "" || old.ID == baseID) {
				f.PreviousID = old.ID
				f.ModelChanged = (c.UsesAI || x.UsesAI || c.Mode == "ai") && modelDiffers(target.Model, old.Model, target.ModelKey, old.ModelKey)
				f.PreviousStatus = x.Status
				f.PreviousVersion = x.Version
				f.Delta = c.Duration - x.Duration
				f.Changed = c.Version != "" && x.Version != "" && c.Version != x.Version
				switch {
				case c.Status == "failed" && x.Status == "passed":
					f.Change = "新增失败"
				case c.Status == "failed":
					f.Change = "持续失败"
				case c.Status == "passed" && x.Status == "failed":
					f.Change = "恢复通过"
				case c.Status == "passed":
					f.Change = "持续通过"
				}
			}
			if f.PreviousID != "" && f.LastPassedID != "" {
				delete(pending, key)
			}
		}
	}
	return results
}
func (w *Workbench) diagnose(id, baseID string, agent bool) ([]Finding, error) {
	target, err := w.findRun(id)
	if err != nil {
		return nil, err
	}
	history, err := w.summaries()
	if err != nil {
		return nil, err
	}
	if agent {
		s := w.Library()
		if !s.canRead(target) {
			return nil, denied("批次项目授权")
		}
		history = slices.DeleteFunc(history, func(r Run) bool { return !s.canRead(r) })
	}
	if baseID != "" && (id == baseID || !slices.ContainsFunc(history, func(r Run) bool { return r.ID == baseID })) {
		return nil, errors.New("请指定另一条可访问的历史批次作为基准")
	}
	return analyze(target, history, baseID), nil
}
