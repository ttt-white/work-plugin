package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"time"
)

type ProjectGrant struct {
	ProjectID   string `json:"projectId"`
	Descendants bool   `json:"descendants"`
	Read        bool   `json:"read"`
	Run         bool   `json:"run"`
	Draft       bool   `json:"draft"`
	Paid        bool   `json:"paid"`
	Login       bool   `json:"login"`
	Script      bool   `json:"script"`
	Ego         bool   `json:"ego"`
	Screenshot  bool   `json:"screenshot"`
}
type AgentSettings struct {
	Enabled bool           `json:"enabled"`
	Workers int            `json:"workers"`
	Grants  []ProjectGrant `json:"grants"`
}

func (a AgentSettings) limit() int {
	if a.Workers <= 0 {
		return 4
	}
	return a.Workers
}
func digest(v any) string           { data, _ := json.Marshal(v); return fmt.Sprintf("%x", sha256.Sum256(data)) }
func caseVersion(c TestCase) string { return digest(c)[:16] }
func agentSource(s string) bool     { return s == "cli" || s == "mcp" }

var errPermission = errors.New("权限不足")
var errConflict = errors.New("版本冲突")

func denied(reason string) error {
	return fmt.Errorf("%w，请在桌面端「Agent 接入」检查%s", errPermission, reason)
}
func (s Workspace) caseByID(id string) (TestCase, bool) {
	for _, c := range s.Cases {
		if c.ID == id {
			return c, true
		}
	}
	return TestCase{}, false
}

// Nearest explicit rule wins, including a disabled subgroup. A rule applying
// only to the group itself is skipped when looking up its descendants.
func (s Workspace) grant(id string) ProjectGrant {
	if !s.Agent.Enabled || id == "" {
		return ProjectGrant{}
	}
	for parent, n := id, 0; parent != "" && n < len(s.Projects); n++ {
		i := s.projectIndex(parent)
		if i < 0 {
			return ProjectGrant{}
		}
		for _, g := range s.Agent.Grants {
			if g.ProjectID == parent && (g.Descendants || parent == id) {
				return g
			}
		}
		parent = s.Projects[i].ParentID
	}
	return ProjectGrant{}
}
func (s Workspace) within(id, project string) bool {
	if project == "" {
		return true
	}
	for n := 0; id != "" && n < len(s.Projects); n++ {
		if id == project {
			return true
		}
		i := s.projectIndex(id)
		if i < 0 {
			break
		}
		id = s.Projects[i].ParentID
	}
	return false
}
func (g ProjectGrant) checkRun(browser string, paid, login, script bool) error {
	switch {
	case !g.Read || !g.Run:
		return denied("项目查询与执行授权")
	case browser == "ego" && !g.Ego:
		return denied("ego lite 授权")
	case paid && !g.Paid:
		return denied("付费 AI 授权")
	case login && !g.Login:
		return denied("网站账号授权")
	case script && !g.Script:
		return denied("脚本与 JavaScript 授权")
	}
	return nil
}
func (s Workspace) authorizeCases(cases []TestCase, reqs map[string]caseRequirements, browser string, smoke bool) error {
	if !s.Agent.Enabled {
		return denied("总开关")
	}
	for _, c := range cases {
		if smoke && browser != "ego" && c.ProjectID == "" {
			continue
		}
		if c.Mode == "api" {
			return denied("接口用例仅支持本机执行")
		}
		if !smoke {
			current, ok := s.caseByID(c.ID)
			if !ok || current != c {
				return fmt.Errorf("%w，请刷新用例后重新提交", errConflict)
			}
		}
		req := reqs[c.ID]
		if err := s.grant(c.ProjectID).checkRun(browser, req.model, c.HasLogin, req.script); err != nil {
			return err
		}
	}
	return nil
}
func (s Workspace) canReadDraft(d Draft) bool {
	g := s.grant(d.Case.ProjectID)
	if !g.Read || !g.Draft {
		return false
	}
	// An accepted draft can refer to a case that has since moved. Do not
	// expose that link via either the draft list or global search.
	if d.Case.ID != "" {
		if c, ok := s.caseByID(d.Case.ID); ok && c.ProjectID != d.Case.ProjectID {
			now := s.grant(c.ProjectID)
			return now.Read && now.Draft
		}
	}
	return true
}

func (s Workspace) canRead(r Run) bool {
	if !s.Agent.Enabled || len(r.Cases) == 0 || r.Browser == "api" {
		return false
	}
	for _, c := range r.Cases {
		if r.Smoke && c.ProjectID == "" && agentSource(r.Source) && r.Browser != "ego" {
			continue
		}
		// Old records without a project snapshot cannot safely establish scope.
		if !s.grant(c.ProjectID).Read {
			return false
		}
		if !r.Smoke {
			if current, ok := s.caseByID(c.subject()); ok && !s.grant(current.ProjectID).Read {
				return false
			}
		}
	}
	return true
}
func (s Workspace) canStop(r Run) error {
	if !agentSource(r.Source) || !s.canRead(r) {
		return denied("批次来源及执行授权，仅可停止由 Agent 提交的批次")
	}
	for _, c := range r.Cases {
		if r.Smoke && c.ProjectID == "" {
			continue
		}
		if err := s.grant(c.ProjectID).checkRun(r.Browser, c.UsesAI, c.HasLogin, c.UsesScript); err != nil {
			return err
		}
		if current, ok := s.caseByID(c.subject()); ok && current.ProjectID != c.ProjectID {
			if err := s.grant(current.ProjectID).checkRun(r.Browser, c.UsesAI, c.HasLogin, c.UsesScript); err != nil {
				return err
			}
		}
	}
	return nil
}
func (w *Workbench) configure(a AgentSettings, onlyInitialize bool) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	if onlyInitialize {
		if next.Agent.Workers != 0 {
			return nil
		}
		a = AgentSettings{Workers: a.Workers, Grants: next.Agent.Grants, Enabled: next.Agent.Enabled}
	}
	if a.Workers < 1 {
		return errors.New("全局并行数必须是正整数")
	}
	seen := map[string]bool{}
	for _, g := range a.Grants {
		if next.projectIndex(g.ProjectID) < 0 || seen[g.ProjectID] {
			return errors.New("项目组已删除或授权重复，请刷新后重试")
		}
		seen[g.ProjectID] = true
	}
	next.Agent = a
	if err := w.save(next); err != nil {
		return err
	}
	w.setLimit(a.Workers)
	return nil
}

type AuditEntry struct {
	At        int64    `json:"at"`
	Source    string   `json:"source"`
	Operation string   `json:"operation"`
	Projects  []string `json:"projects"`
	Outcome   string   `json:"outcome"`
}

func (w *Workbench) loadAudit() {
	if w.audit == nil {
		data, _ := os.ReadFile(filepath.Join(w.home, "agent-audit.json"))
		_ = json.Unmarshal(data, &w.audit)
		if w.audit == nil {
			w.audit = []AuditEntry{}
		}
	}
}
func (w *Workbench) record(source, op string, projects []string, err error) {
	result := "通过"
	if errors.Is(err, errPermission) {
		result = "拒绝"
	} else if err != nil {
		result = "失败"
	}
	slices.Sort(projects)
	entry := AuditEntry{At: time.Now().UnixMilli(), Source: source, Operation: op, Projects: slices.Compact(projects), Outcome: result}
	w.auditMu.Lock()
	defer w.auditMu.Unlock()
	w.loadAudit()
	w.audit = append([]AuditEntry{entry}, w.audit[:min(len(w.audit), 499)]...)
	_ = writeJSON(filepath.Join(w.home, "agent-audit.json"), w.audit)
}
func (w *Workbench) auditEntries() []AuditEntry {
	w.auditMu.Lock()
	defer w.auditMu.Unlock()
	w.loadAudit()
	return slices.Clone(w.audit)
}
