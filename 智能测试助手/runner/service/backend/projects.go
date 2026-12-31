package main

import (
	"crypto/rand"
	"errors"
	"maps"
	"slices"
	"strings"
)

type Project struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	ParentID string `json:"parentID"`
}

func (s Workspace) projectIndex(id string) int {
	return slices.IndexFunc(s.Projects, func(p Project) bool { return p.ID == id })
}

var errNoProject = errors.New("项目组已不存在，请重新选择")

// A new group can wrap an existing group in the same atomic update.
func (w *Workbench) SaveProject(p Project, wrapID string) (Project, error) {
	return w.saveProject(p, wrapID, nil)
}

func (w *Workbench) saveProject(p Project, wrapID string, sources *SourceRule) (Project, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	next.Projects = slices.Clone(next.Projects)
	p.Name = strings.TrimSpace(p.Name)
	if p.Name == "" {
		return Project{}, errors.New("请填写项目组名称")
	}
	if p.ID == "" {
		p.ID = rand.Text()
		if wrapID != "" {
			i := next.projectIndex(wrapID)
			if i < 0 {
				return Project{}, errNoProject
			}
			p.ParentID = next.Projects[i].ParentID
			next.Projects[i].ParentID = p.ID
		}
		next.Projects = append(next.Projects, p)
	} else {
		i := next.projectIndex(p.ID)
		if i < 0 || wrapID != "" {
			return Project{}, errNoProject
		}
		next.Projects[i] = p
	}
	parents := make(map[string]string, len(next.Projects))
	for _, other := range next.Projects {
		if other.ID != p.ID && other.ParentID == p.ParentID && strings.EqualFold(other.Name, p.Name) {
			return Project{}, errors.New("同一层级的项目组不能重名")
		}
		parents[other.ID] = other.ParentID
	}
	seen := map[string]bool{p.ID: true}
	for id := p.ParentID; id != ""; id = parents[id] {
		if _, ok := parents[id]; !ok {
			return Project{}, errNoProject
		}
		if seen[id] {
			return Project{}, errors.New("不能将项目组移到自身或子组下")
		}
		seen[id] = true
	}
	if sources != nil {
		rule, err := w.validateSources(next.Sources[p.ID], *sources)
		if err != nil {
			return Project{}, err
		}
		next.Sources = maps.Clone(next.Sources)
		if rule.Mode == "inherit" {
			delete(next.Sources, p.ID)
		} else {
			if next.Sources == nil {
				next.Sources = make(map[string]SourceRule)
			}
			next.Sources[p.ID] = rule
		}
	}
	if err := w.save(next); err != nil {
		return Project{}, err
	}
	if sources != nil {
		for _, f := range next.Sources[p.ID].Folders {
			delete(w.source.choices, f.ID)
		}
	}
	w.refreshSourceAccess()
	return p, nil
}

func (w *Workbench) DeleteProject(id string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	i := next.projectIndex(id)
	if i < 0 {
		return errNoProject
	}
	if slices.ContainsFunc(next.Cases, func(c TestCase) bool { return c.ProjectID == id }) || slices.ContainsFunc(next.Projects, func(p Project) bool { return p.ParentID == id }) {
		return errors.New("请先移出组内的用例和子组，再删除空组")
	}
	next.Projects = slices.Delete(slices.Clone(next.Projects), i, i+1)
	next.Catalogs = slices.DeleteFunc(slices.Clone(next.Catalogs), func(doc APICatalog) bool { return doc.ProjectID == id })
	next.Sources = maps.Clone(next.Sources)
	delete(next.Sources, id)
	next.Agent.Grants = slices.DeleteFunc(slices.Clone(next.Agent.Grants), func(g ProjectGrant) bool { return g.ProjectID == id })
	if err := w.save(next); err != nil {
		return err
	}
	w.refreshSourceAccess()
	return nil
}

func (w *Workbench) MoveCases(ids []string, projectID string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	if projectID != "" && next.projectIndex(projectID) < 0 {
		return errNoProject
	}
	pending := make(map[string]bool, len(ids))
	for _, id := range ids {
		pending[id] = true
	}
	if len(pending) == 0 {
		return errors.New("请先选择用例")
	}
	next.Cases = slices.Clone(next.Cases)
	for i, c := range next.Cases {
		if pending[c.ID] {
			next.Cases[i].ProjectID = projectID
			delete(pending, c.ID)
		}
	}
	if len(pending) > 0 {
		return errors.New("部分用例已不存在，请刷新后重试")
	}
	return w.save(next)
}
