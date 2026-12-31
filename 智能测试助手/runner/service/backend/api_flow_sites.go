package main

import (
	"errors"
	"fmt"
	"slices"
	"strings"
)

// An optional per-case allowlist for applications with a separate backend.
// Scope belongs to the local desktop, never to imported or agent-supplied cases.
type APIFlowSites struct {
	CaseID    string   `json:"caseID"`
	ProjectID string   `json:"projectID"`
	Origin    string   `json:"origin"`
	Sites     []string `json:"sites"`
}

func (s Workspace) additionalSites(id string) []string {
	for _, scope := range s.FlowSites {
		if scope.CaseID == id {
			return scope.Sites
		}
	}
	return nil
}
func (s *Workspace) pruneFlowSites() {
	if len(s.FlowSites) == 0 {
		return
	}
	rows := make(map[string]TestCase, len(s.Cases))
	for _, c := range s.Cases {
		rows[c.ID] = c
	}
	s.FlowSites = slices.DeleteFunc(slices.Clone(s.FlowSites), func(item APIFlowSites) bool {
		c, ok := rows[item.CaseID]
		return !ok || c.Mode == "api" || c.ProjectID != item.ProjectID || loginSite(c.URL) != item.Origin
	})
}
func (w *Workbench) saveAPIFlowSites(in APIFlowSites) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	s := w.state
	row, ok := s.caseByID(in.CaseID)
	if !ok || row.Mode == "api" || in.ProjectID != row.ProjectID || in.Origin != loginSite(row.URL) || in.Origin == "" {
		return fmt.Errorf("%w，请重新打开来源用例", errConflict)
	}
	var sites []string
	for _, raw := range in.Sites {
		if strings.Contains(raw, "*") {
			return errors.New("请填写具体站点，不能包含通配符")
		}
		site, err := siteOrigin(strings.TrimSpace(raw))
		if err != nil {
			return fmt.Errorf("请检查附加站点 · %w", err)
		}
		if site != in.Origin && !slices.Contains(sites, site) {
			sites = append(sites, site)
		}
	}
	if len(sites) > 16 {
		return errors.New("每条用例最多设置 16 个附加站点")
	}
	slices.Sort(sites)
	s.FlowSites = slices.DeleteFunc(slices.Clone(s.FlowSites), func(item APIFlowSites) bool { return item.CaseID == in.CaseID })
	if len(sites) > 0 {
		in.Sites = sites
		s.FlowSites = append(s.FlowSites, in)
	}
	return w.save(s)
}

type browserInput struct {
	Profile *RunProfile `json:"profile,omitempty"`
	TestCase
	Sites []string `json:"sites,omitempty"`
}

func (s Workspace) browserInputs(cases []TestCase, enabled bool) []browserInput {
	inputs := make([]browserInput, len(cases))
	for i, row := range cases {
		inputs[i].TestCase = row
		if enabled {
			inputs[i].Sites = s.additionalSites(row.ID)
		}
	}
	return inputs
}
