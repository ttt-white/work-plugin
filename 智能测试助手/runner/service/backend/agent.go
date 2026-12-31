package main

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
)

// This is the entire public Agent request vocabulary. It deliberately has no
// provider, login, model override, file path, shell command or raw RPC field.
type agentInput struct {
	Op        string       `json:"operation"`
	ProjectID string       `json:"projectId,omitempty"`
	CaseID    string       `json:"caseId,omitempty"`
	CaseIDs   []string     `json:"caseIds,omitempty"`
	Search    string       `json:"search,omitempty"`
	Query     string       `json:"query,omitempty"`
	Kind      string       `json:"kind,omitempty"`
	Status    string       `json:"status,omitempty"`
	RunID     string       `json:"runId,omitempty"`
	BaseID    string       `json:"baseRunId,omitempty"`
	RequestID string       `json:"requestId,omitempty"`
	Workers   int          `json:"workers,omitempty"`
	Browser   string       `json:"browser,omitempty"`
	Headless  bool         `json:"headless,omitempty"`
	Drafts    []draftInput `json:"drafts,omitempty"`
	Limit     int          `json:"limit,omitempty"`
	Offset    int          `json:"offset,omitempty"`
}

type agentReply map[string]any

var sensitive = regexp.MustCompile(`(?i)(?:bearer\s+|sk-|gh[pousr]_|(?:api[ _-]?key|secret|token|password|authorization|passwd|密码|口令|密钥)["']?\s*[:=：]?\s*["']?)[^\n,，;；]+|https?://[^\s]+[?#][^\s]*|[a-zA-Z0-9_./+-]{42,}|/(?:Users|home|private|var/folders|tmp)/\S+`)

func mask(s string) string { return sensitive.ReplaceAllString(s, "[已隐藏]") }
func label(s string) string {
	text := []rune(mask(s))
	if len(text) > 140 {
		return string(text[:140]) + "…"
	}
	return string(text)
}
func caseInfo(c TestCase, detail bool) agentReply {
	info := agentReply{"caseId": c.ID, "projectId": c.ProjectID, "name": label(c.Name), "mode": c.Mode, "version": caseVersion(c), "hasLogin": c.HasLogin, "hasPlaywright": c.Script != "", "hasEgo": c.EgoScript != ""}
	if detail {
		if u, err := url.Parse(c.URL); err == nil {
			u.RawQuery = ""
			u.Fragment = ""
			u.User = nil
			info["url"] = mask(u.String())
		}
		switch c.Mode {
		case "ai":
			info["steps"] = mask(c.Steps)
			info["expected"] = mask(c.Expected)
		case "script":
			info["script"] = mask(c.Script)
			info["egoScript"] = mask(c.EgoScript)
		case "yaml":
			info["yaml"] = mask(c.YAML)
		}
	}
	return info
}
func draftInfo(d Draft) agentReply {
	return agentReply{"draftId": d.ID, "caseId": d.Case.ID, "projectId": d.Case.ProjectID, "name": label(d.Case.Name), "mode": d.Case.Mode, "status": d.Status, "created": d.Created, "baseVersion": d.BaseVersion}
}
func runInfo(r Run, detailed bool) agentReply {
	summary := agentReply{"runId": r.ID, "status": r.Status, "started": r.Started, "duration": r.Duration, "browser": r.Browser, "workers": r.Workers, "source": r.Source, "smoke": r.Smoke, "total": len(r.Cases)}
	if r.ParentID != "" {
		summary["parentId"] = r.ParentID
	}
	counts := map[string]int{"passed": 0, "failed": 0, "canceled": 0, "running": 0, "pending": 0, "interrupted": 0}
	var cases []agentReply
	if detailed {
		cases = make([]agentReply, 0, len(r.Cases))
	}
	for _, c := range r.Cases {
		counts[c.Status]++
		if !detailed {
			continue
		}
		info := agentReply{"caseId": c.ID, "projectId": c.ProjectID, "name": label(c.Name), "status": c.Status, "duration": c.Duration, "mode": c.Mode, "version": c.Version, "stepCount": len(c.Steps)}
		if c.BaseID != "" {
			info["baseCaseId"] = c.BaseID
		}
		if c.Status == "failed" {
			info["failure"], info["advice"] = classify(c, r.Error)
		}
		cases = append(cases, info)
	}
	if detailed {
		summary["cases"] = cases
	}
	summary["counts"] = counts
	if r.Error != "" || r.HasError {
		summary["notice"] = "批次有异常，请在桌面端查看完整报告"
	}
	return summary
}

// Only known step categories cross the Agent boundary. Raw Playwright,
// browser, AI, login and assertion messages may contain private page values.
func safeStep(text string) string {
	for _, prefix := range []string{"网站登录", "打开", "使用独立待办列表打开", "验证", "填写输入框", "按键", "点击", "悬停", "勾选", "取消勾选", "选择下拉选项", "保存截图", "执行页面脚本", "等待", "输入文字", "YAML", "ego lite", "可视化", "原生下拉选择", "AI 重新规划", "执行 ego lite 脚本及断言", "视口"} {
		if strings.HasPrefix(text, prefix) {
			return prefix
		}
	}
	return "执行操作"
}
func logsFor(r Run) []agentReply {
	var logs []agentReply
	for _, c := range r.Cases {
		for i, step := range c.Steps {
			logs = append(logs, agentReply{"at": step.At, "caseId": c.ID, "step": i + 1, "text": safeStep(step.Text), "order": step.Order})
		}
	}
	slices.SortStableFunc(logs, func(a, b agentReply) int {
		return cmp.Or(cmp.Compare(a["order"].(int), b["order"].(int)), cmp.Compare(a["at"].(int64), b["at"].(int64)))
	})
	return logs
}
func pageOf(items []agentReply, in agentInput, key string) agentReply {
	n := in.Limit
	if n == 0 {
		n = 100
	}
	start := min(len(items), in.Offset)
	end := min(len(items), start+n)
	return agentReply{key: append([]agentReply{}, items[start:end]...), "total": len(items), "nextOffset": end, "hasMore": end < len(items)}
}
func (w *Workbench) environmentForAgent(s Workspace) agentReply {
	node, version, _ := w.selectNode(context.Background())
	p := w.paths(node)
	ready := compareVersions(version, "24") >= 0
	if ready && w.external() {
		p.locateNPM(context.Background(), w.home)
	}
	b := w.board()
	return agentReply{"enabled": s.Agent.Enabled, "service": "local", "node": ready, "playwright": ready && p.playwright != "" && fileExists(p.cli()) && compareVersions(packageVersion(p.playwright), verified.Playwright) >= 0, "ego": egoBinary() != "", "globalWorkers": b.Limit, "protocol": "stdio", "tools": len(toolNames), "modelConfigured": s.Selected != "env" || w.Environment().Ready}
}
func (w *Workbench) agent(source string, in agentInput) (out agentReply, err error) {
	if !agentSource(source) {
		return nil, denied("来源")
	}
	s := w.Library()
	projects := []string{}
	addProject := func(id string) {
		if id != "" && s.projectIndex(id) >= 0 {
			projects = append(projects, id)
		}
	}
	addProject(in.ProjectID)
	defer func() {
		var pathErr *os.PathError
		if errors.As(err, &pathErr) {
			err = errors.New("无法读写工作台文件，请在桌面端检查数据目录和权限")
		}
		// Only known operation names and project IDs enter the bounded audit log.
		op := in.Op
		if !slices.Contains(toolNames, op) {
			op = "unknown"
		}
		w.record(source, op, projects, err)
	}()
	if in.Op == "get_environment" {
		return w.environmentForAgent(s), nil
	}
	if !s.Agent.Enabled {
		return nil, denied("总开关")
	}
	if in.Limit < 0 || in.Limit > 500 || in.Offset < 0 {
		return nil, errors.New("offset 不能小于 0，limit 范围为 1 到 500")
	}
	if in.ProjectID != "" && !s.grant(in.ProjectID).Read {
		return nil, denied("项目查询授权")
	}
	var items []agentReply
	switch in.Op {
	case "search_workbench":
		page, e := w.search(SearchQuery{Query: in.Query, Kind: in.Kind, Status: in.Status, ProjectID: in.ProjectID, Offset: in.Offset, Limit: in.Limit}, true)
		if e != nil {
			return nil, e
		}
		for _, hit := range page.Hits {
			addProject(hit.ProjectID)
		}
		return agentReply{"hits": page.Hits, "total": page.Total, "nextOffset": page.NextOffset, "hasMore": page.HasMore}, nil
	case "list_projects":
		for _, p := range s.Projects {
			g := s.grant(p.ID)
			if !g.Read {
				continue
			}
			parent := ""
			if s.grant(p.ParentID).Read {
				parent = p.ParentID
			}
			count := 0
			for _, c := range s.Cases {
				if c.Mode != "api" && s.within(c.ProjectID, p.ID) && s.grant(c.ProjectID).Read {
					count++
				}
			}
			g.ProjectID = p.ID
			items = append(items, agentReply{"projectId": p.ID, "name": label(p.Name), "parentId": parent, "count": count, "permissions": g})
			addProject(p.ID)
		}
		return pageOf(items, in, "projects"), nil
	case "list_cases":
		search := strings.ToLower(strings.TrimSpace(in.Search))
		for _, c := range s.Cases {
			if c.Mode != "api" && s.grant(c.ProjectID).Read && s.within(c.ProjectID, in.ProjectID) && strings.Contains(strings.ToLower(label(c.Name)+" "+c.ID), search) {
				items = append(items, caseInfo(c, false))
				addProject(c.ProjectID)
			}
		}
		return pageOf(items, in, "cases"), nil
	case "get_case":
		c, ok := s.caseByID(in.CaseID)
		if !ok || c.Mode == "api" || !s.grant(c.ProjectID).Read {
			return nil, denied("用例查询授权")
		}
		addProject(c.ProjectID)
		return caseInfo(c, true), nil
	case "submit_draft":
		for _, item := range in.Drafts {
			addProject(item.ProjectID)
		}
		drafts, e := w.submitDrafts(source, in.Drafts)
		if e != nil {
			return nil, e
		}
		for _, d := range drafts {
			items = append(items, draftInfo(d))
		}
		return agentReply{"drafts": items, "status": "pending"}, nil
	case "list_drafts":
		for _, d := range s.Drafts {
			if !s.canReadDraft(d) || !s.within(d.Case.ProjectID, in.ProjectID) {
				continue
			}
			items = append(items, draftInfo(d))
			addProject(d.Case.ProjectID)
		}
		return pageOf(items, in, "drafts"), nil
	case "list_runs":
		rows, e := w.allRuns()
		if e != nil {
			return nil, e
		}
		for _, r := range rows {
			if !s.canRead(r) || !slices.ContainsFunc(r.Cases, func(c CaseResult) bool { return s.within(c.ProjectID, in.ProjectID) }) {
				continue
			}
			for _, c := range r.Cases {
				addProject(c.ProjectID)
			}
			items = append(items, runInfo(r, false))
		}
		return pageOf(items, in, "runs"), nil
	case "run_tests", "run_smoke", "retry_failed":
		result, e := w.submitAgent(source, in, addProject)
		if e != nil {
			return nil, e
		}
		return runInfo(result, false), nil
	}
	r, e := w.findRun(in.RunID)
	if e != nil || !s.canRead(r) {
		return nil, denied("批次所属项目")
	}
	for _, c := range r.Cases {
		addProject(c.ProjectID)
	}
	switch in.Op {
	case "get_run":
		return runInfo(r, true), nil
	case "get_run_logs":
		out = pageOf(logsFor(r), in, "logs")
		out["runId"] = r.ID
		out["status"] = r.Status
		return out, nil
	case "stop_run":
		if e = s.canStop(r); e != nil {
			return nil, e
		}
		if e = w.StopRun(r.ID); e != nil {
			return nil, e
		}
		return agentReply{"runId": r.ID, "status": "stopping"}, nil
	case "diagnose_run", "compare_runs":
		if in.Op == "compare_runs" && in.BaseID == "" {
			return nil, errors.New("请提供基准批次 baseRunId")
		}
		findings, e := w.diagnose(r.ID, in.BaseID, true)
		if e != nil {
			return nil, e
		}
		for i := range findings {
			findings[i].Name = label(findings[i].Name)
		}
		return agentReply{"runId": r.ID, "findings": findings}, nil
	case "get_screenshot":
		for index, c := range r.Cases {
			if c.ID == in.CaseID && c.Screenshot && s.grant(c.ProjectID).Screenshot {
				if current, ok := s.caseByID(c.subject()); ok && !s.grant(current.ProjectID).Screenshot {
					break
				}
				path, e := w.artifact(r.ID, "screenshot", index)
				if e != nil {
					return nil, errors.New("没有可用截图")
				}
				if st, e := os.Stat(path); e != nil || st.Size() > 16<<20 {
					return nil, errors.New("截图不可用或超过 16 MB，请在桌面端查看")
				}
				image, e := w.Screenshot(r.ID, index)
				if e != nil {
					return nil, errors.New("截图读取失败")
				}
				return agentReply{"runId": r.ID, "caseId": c.ID, "image": image}, nil
			}
		}
		return nil, denied("截图授权及用例截图状态")
	}
	return nil, errors.New("不支持的 Agent 操作")
}
func (w *Workbench) submitAgent(source string, in agentInput, addProject func(string)) (Run, error) {
	if len(in.RequestID) > 128 {
		return Run{}, errors.New("requestId 不能超过 128 字节")
	}
	if in.RequestID != "" {
		w.requests.Lock()
		defer w.requests.Unlock()
	}
	s := w.Library()
	var o launchOptions
	if in.Op == "retry_failed" {
		r, e := w.findRun(in.RunID)
		if e != nil || !s.canRead(r) {
			return Run{}, denied("批次所属项目")
		}
		o, e = w.retryOptions(r, source)
		if e != nil {
			return Run{}, e
		}
	} else {
		o = launchOptions{Source: source, Smoke: in.Op == "run_smoke", Browser: in.Browser, Workers: in.Workers, IDs: in.CaseIDs}
		if o.Browser == "" || o.Browser == "chromium" {
			o.Browser = "headed"
		}
		if in.Headless {
			if o.Browser != "headed" && o.Browser != "headless" {
				return Run{}, errors.New("仅 Chromium 支持无头模式")
			}
			o.Browser = "headless"
		}
		if o.Workers < 0 {
			return Run{}, errors.New("并行数应为正整数")
		}
		if o.Workers == 0 {
			o.Workers = s.Agent.limit()
		}
		if o.Smoke {
			o.SmokeProject = in.ProjectID
		} else {
			if (len(o.IDs) == 0) == (in.ProjectID == "") {
				return Run{}, errors.New("请选择一个项目 projectId 或一组用例 caseIds")
			}
			if in.ProjectID != "" {
				for _, c := range s.Cases {
					if c.Mode != "api" && s.within(c.ProjectID, in.ProjectID) {
						o.IDs = append(o.IDs, c.ID)
					}
				}
			}
		}
	}
	for _, id := range o.IDs {
		c, ok := s.caseByID(id)
		if !ok || c.Mode == "api" || !s.grant(c.ProjectID).Read {
			return Run{}, denied("所选全部用例的项目授权")
		}
		addProject(c.ProjectID)
	}
	if in.RequestID != "" {
		o.RequestHash = digest(in.RequestID)
		// --headless defaults to --browser chromium on the CLI. MCP may omit
		// browser or use "headless". Hash the same effective request for both.
		in.Browser, in.Headless = o.Browser, false
		o.InputHash = digest(in)
		runs, err := w.allRuns()
		if err != nil {
			return Run{}, err
		}
		for _, r := range runs {
			if r.RequestHash != o.RequestHash {
				continue
			}
			if !s.canRead(r) {
				return Run{}, denied("原批次项目授权")
			}
			if r.InputHash != o.InputHash {
				return Run{}, fmt.Errorf("%w，requestId 已用于不同参数", errConflict)
			}
			return r, nil
		}
	}
	r, err := w.submit(o)
	if err != nil {
		if errors.Is(err, errPermission) || errors.Is(err, errConflict) || errors.Is(err, errRuntime) || errors.Is(err, errRuntimeBusy) {
			return Run{}, err
		}
		return Run{}, errors.New(mask(err.Error()))
	}
	return r, nil
}
func (c *localClient) agentCall(source string, in agentInput) (agentReply, error) {
	return localCall[agentReply](c, source, in)
}
