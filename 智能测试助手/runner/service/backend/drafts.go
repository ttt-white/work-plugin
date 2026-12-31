package main

import (
	"crypto/rand"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

type Draft struct {
	RepairRun  string `json:"repairRun,omitempty"`
	RepairCase string `json:"repairCase,omitempty"`
	Advice     string `json:"advice,omitempty"`

	ID          string   `json:"id"`
	Source      string   `json:"source"`
	Created     int64    `json:"created"`
	Status      string   `json:"status"`
	BaseVersion string   `json:"baseVersion"`
	Case        TestCase `json:"case"`
}

// Submission fields intentionally omit credentials, hasLogin and all flags
// controlling execution. A modification must name the exact reviewed version.
type draftInput struct {
	ProjectID   string `json:"projectId" jsonschema:"必填，已授权项目组 ID"`
	CaseID      string `json:"caseId,omitempty" jsonschema:"修改已有用例时填写"`
	BaseVersion string `json:"baseVersion,omitempty" jsonschema:"修改时必填，来自 get_case 的 version"`
	Name        string `json:"name"`
	URL         string `json:"url"`
	Mode        string `json:"mode" jsonschema:"ai、yaml 或 script"`
	Steps       string `json:"steps,omitempty" jsonschema:"中文操作，一行一步"`
	Expected    string `json:"expected,omitempty"`
	YAML        string `json:"yaml,omitempty"`
	Script      string `json:"script,omitempty" jsonschema:"Playwright 测试函数体"`
	EgoScript   string `json:"egoScript,omitempty" jsonschema:"ego lite 测试函数体"`
}

func (s Workspace) validateBase(c TestCase, version string) error {
	if c.ProjectID == "" || s.projectIndex(c.ProjectID) < 0 {
		return errNoProject
	}
	if c.ID == "" {
		if version != "" {
			return errors.New("新增用例不能填写原版本")
		}
		return nil
	}
	existing, ok := s.caseByID(c.ID)
	if !ok || existing.ProjectID != c.ProjectID || caseVersion(existing) != version {
		return fmt.Errorf("%w，原用例已变更、移组或删除，请重新获取版本并提交新草稿", errConflict)
	}
	if existing.HasLogin && loginSite(existing.URL) != loginSite(c.URL) {
		return errSiteChanged
	}
	return nil
}
func (w *Workbench) validateDrafts(rows []TestCase) error {
	for i := range rows {
		c := &rows[i]
		if c.Mode == "api" || c.API != nil {
			return denied("不支持接口测试草稿")
		}
		if c.Mode == "" || strings.TrimSpace(c.Name) == "" || c.Mode == "yaml" && strings.TrimSpace(c.YAML) == "" {
			return errors.New("请填写草稿名称、执行模式和对应内容")
		}
		if err := c.validate(); err != nil {
			return err
		}
		if len(c.Name)+len(c.URL)+len(c.Steps)+len(c.Expected)+len(c.Script)+len(c.EgoScript)+len(c.YAML) > 1<<20 {
			return errors.New("单份草稿不能超过 1 MB")
		}
	}
	_, err := w.prepareYAML(rows)
	return err
}
func (w *Workbench) submitDrafts(source string, items []draftInput) ([]Draft, error) {
	if len(items) < 1 || len(items) > 100 {
		return nil, errors.New("请一次提交 1 到 100 份草稿")
	}
	s := w.Library()
	rows := make([]TestCase, len(items))
	for i, item := range items {
		g := s.grant(item.ProjectID)
		if !g.Read || !g.Draft {
			return nil, denied("项目草稿授权")
		}
		c := TestCase{ProjectID: item.ProjectID}
		if item.CaseID != "" {
			var ok bool
			c, ok = s.caseByID(item.CaseID)
			if !ok || c.Mode == "api" || c.ProjectID != item.ProjectID {
				return nil, denied("用例所属项目")
			}
		}
		c.Name = item.Name
		c.URL = item.URL
		c.Mode = item.Mode
		switch c.Mode {
		case "ai":
			c.Steps = item.Steps
			c.Expected = item.Expected
		case "yaml":
			c.YAML = item.YAML
		case "script":
			if item.Script == "" && item.EgoScript == "" {
				return nil, errors.New("请提供 Playwright 或 ego lite 脚本")
			}
			if item.Script != "" {
				c.Script = item.Script
			}
			if item.EgoScript != "" {
				c.EgoScript = item.EgoScript
			}
		}
		rows[i] = c
	}
	if err := w.validateDrafts(rows); err != nil {
		return nil, err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	drafts := make([]Draft, 0, len(rows))
	for i, c := range rows {
		if g := next.grant(c.ProjectID); !g.Read || !g.Draft {
			return nil, denied("项目草稿授权")
		}
		if err := next.validateBase(c, items[i].BaseVersion); err != nil {
			return nil, err
		}
		drafts = append(drafts, Draft{ID: rand.Text(), Status: "pending", Source: source, Created: time.Now().UnixMilli(), BaseVersion: items[i].BaseVersion, Case: c})
	}
	next.Drafts = append(slices.Clone(drafts), next.Drafts...)
	if err := w.save(next); err != nil {
		return nil, err
	}
	return drafts, nil
}

// Review is a single workspace transaction. The desktop may edit the content
// but never the original target, project, version or login configuration.
type ReviewItem struct {
	ID   string   `json:"id"`
	Case TestCase `json:"case"`
}

func (w *Workbench) review(items []ReviewItem, action string) error {
	if len(items) == 0 {
		return errors.New("请选择草稿")
	}
	if action != "accept" && action != "reject" && action != "save" {
		return errors.New("无效的审核操作")
	}
	rows := make([]TestCase, len(items))
	for i, it := range items {
		rows[i] = it.Case
	}
	if action != "reject" {
		if err := w.validateDrafts(rows); err != nil {
			return err
		}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	next.Cases = slices.Clone(next.Cases)
	next.Drafts = slices.Clone(next.Drafts)
	seen := map[string]bool{}
	for n, it := range items {
		i := slices.IndexFunc(next.Drafts, func(d Draft) bool { return d.ID == it.ID })
		if i < 0 || seen[it.ID] || next.Drafts[i].Status != "pending" {
			return errors.New("草稿不存在、重复或已审核，请刷新后重试")
		}
		seen[it.ID] = true
		d := &next.Drafts[i]
		if action == "reject" {
			d.Status = "rejected"
			continue
		}
		c := rows[n]
		if c.ID != d.Case.ID || c.ProjectID != d.Case.ProjectID {
			return errors.New("请勿变更草稿的原用例和项目组")
		}
		if err := next.checkDataset(c); err != nil {
			return err
		}
		if err := next.validateReview(c, d.BaseVersion, d.Source); err != nil {
			return err
		}
		c.HasLogin = d.Case.HasLogin
		d.Case = c
		if action == "save" {
			continue
		}
		if c.ID == "" {
			c.ID = rand.Text()
			c.HasLogin = false
			next.Cases = append([]TestCase{c}, next.Cases...)
		} else {
			j := slices.IndexFunc(next.Cases, func(row TestCase) bool { return row.ID == c.ID })
			next.Cases[j] = c
		}
		d.Status = "accepted"
		d.Case = c
	}
	return w.save(next)
}
