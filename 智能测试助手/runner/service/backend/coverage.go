package main

import (
	"cmp"
	"errors"
	"net/url"
	"slices"
	"strings"
)

// The optional local catalog holds method + route only, including unchecked
// operations. It is never used to construct or authorize a network request.
type APIRoute struct {
	Method string `json:"method"`
	URL    string `json:"url"`
}
type APICatalog struct {
	Name      string     `json:"name"`
	ProjectID string     `json:"projectID"`
	Routes    []APIRoute `json:"routes"`
}

func (s *Workspace) updateCatalog(in APIImport) error {
	if in.Catalog == nil {
		return nil
	}
	c := *in.Catalog
	c.Name = strings.TrimSpace(c.Name)
	if c.ProjectID != in.ProjectID || c.Name == "" || len(c.Name) > 512 || len(c.Routes) > 5000 {
		return errors.New("请检查接口覆盖清单")
	}
	seen := map[string]bool{}
	c.Routes = nil
	for _, r := range in.Catalog.Routes {
		u, e := apiURL(r.URL)
		if e != nil || u.RawQuery != "" || u.ForceQuery || len(r.URL) > 4096 || !slices.Contains(apiMethods, r.Method) {
			continue
		}
		key := routeID(r.Method, loginSite(r.URL), u.Path)
		if seen[key] {
			continue
		}
		seen[key] = true
		c.Routes = append(c.Routes, r)
	}
	if len(c.Routes) == 0 {
		return nil
	}
	s.Catalogs = slices.DeleteFunc(slices.Clone(s.Catalogs), func(old APICatalog) bool { return old.Name == c.Name && old.ProjectID == c.ProjectID })
	s.Catalogs = append(s.Catalogs, c)
	return nil
}
func routeID(method, origin, path string) string {
	if path == "" {
		path = "/"
	}
	return digest([3]string{method, origin, apiPlaceholder.ReplaceAllString(path, "{}")})[:32]
}

type CoverageItem struct {
	APIRoute
	Document  string `json:"document,omitempty"`
	ProjectID string `json:"projectID,omitempty"`
	Observed  bool   `json:"observed"`
	Cases     int    `json:"cases"`
	Business  bool   `json:"business"`
	Contract  bool   `json:"contract"`
	Last      string `json:"last"`
	RunID     string `json:"runID,omitempty"`
	CaseID    string `json:"caseID,omitempty"`
}

func (d *Desktop) Coverage(environment string) ([]CoverageItem, error) {
	return localCall[[]CoverageItem](d.client, "coverage", desktopArgs{ID: environment})
}
func (w *Workbench) coverage(environment string) ([]CoverageItem, error) {
	s := w.Library()
	runs, err := w.summaries()
	if err != nil {
		return nil, err
	}
	env, err := s.environment(environment)
	if err != nil {
		return nil, err
	}
	return coverageRows(s, runs, env), nil
}
func coverageRows(s Workspace, runs []Run, env SiteEnvironment) []CoverageItem {
	targets := map[string]string{}
	for _, m := range env.Mappings {
		targets[m.From] = m.To
	}
	type latestResult struct {
		run, id, status string
		at              int64
	}
	type resultKey struct{ id, version, origin string }
	latest := map[resultKey]latestResult{}
	// Project-level catalogs cover the owning group and its descendants.
	// The closest matching catalog wins when a backup is restored below a
	// workspace-wide document with the same name and routes.
	parents := map[string]string{}
	for _, p := range s.Projects {
		parents[p.ID] = p.ParentID
	}
	paths := map[string][]string{}
	ancestors := func(id string) []string {
		if path, ok := paths[id]; ok {
			return path
		}
		var path []string
		for project := id; project != "" && len(path) <= len(parents); project = parents[project] {
			path = append(path, project)
		}
		paths[id] = append(path, "")
		return paths[id]
	}
	type scopedRoute struct{ project, id string }
	observed := map[scopedRoute]bool{}
	for _, r := range runs {
		if r.Smoke || !complete(r) || r.EnvironmentID != env.ID {
			continue
		}
		for _, c := range r.Cases {
			for _, key := range c.ObservedIDs {
				for _, project := range ancestors(c.ProjectID) {
					observed[scopedRoute{project, key}] = true
				}
			}
			if c.Flow != nil || c.Mode != "api" || !c.comparable() {
				continue
			}
			key := resultKey{c.ID, c.Version, c.Origin}
			if _, ok := latest[key]; !ok {
				latest[key] = latestResult{r.ID, c.ID, c.Status, r.Started}
			}
		}
	}
	items := []CoverageItem{}
	routes := map[scopedRoute][]int{}
	manual := map[scopedRoute]int{}
	for _, doc := range s.Catalogs {
		for _, r := range doc.Routes {
			u, e := url.Parse(r.URL)
			if e != nil {
				continue
			}
			src := loginSite(r.URL)
			key := scopedRoute{doc.ProjectID, routeID(r.Method, src, u.Path)}
			routes[key] = append(routes[key], len(items))
			seen := observed[scopedRoute{doc.ProjectID, routeID(r.Method, cmp.Or(targets[src], src), u.Path)}]
			items = append(items, CoverageItem{APIRoute: r, Document: doc.Name, ProjectID: doc.ProjectID, Observed: seen})
		}
	}
	// An operation inherits the most recent failure of its current cases.
	// Newer passing siblings cannot hide a failure or an unexecuted row.
	type outcome struct {
		latest, failed latestResult
		missing        bool
	}
	byRoute := map[int]outcome{}
	for _, c := range s.Cases {
		if c.Mode != "api" || c.API == nil {
			continue
		}
		u, e := url.Parse(c.URL)
		if e != nil {
			continue
		}
		src := loginSite(c.URL)
		dest := cmp.Or(targets[src], src)
		id := routeID(c.API.Method, src, u.Path)
		var indexes []int
		for _, project := range ancestors(c.ProjectID) {
			for _, i := range routes[scopedRoute{project, id}] {
				if c.API.Document == "" || c.API.Document == items[i].Document {
					indexes = append(indexes, i)
				}
			}
			if len(indexes) > 0 {
				break
			}
		}
		if len(indexes) == 0 {
			key := scopedRoute{c.ProjectID, id}
			i, ok := manual[key]
			if !ok {
				i = len(items)
				manual[key] = i
				seen := observed[scopedRoute{c.ProjectID, routeID(c.API.Method, dest, u.Path)}]
				items = append(items, CoverageItem{APIRoute: APIRoute{c.API.Method, src + u.Path}, ProjectID: c.ProjectID, Observed: seen})
			}
			indexes = []int{i}
		}
		// A data-driven operation passes only once every current data row has a
		// matching result. A single-row retry replaces just that row's outcome.
		rows, err := s.expandRows([]TestCase{c}, launchOptions{Browser: "api"})
		var last, failed latestResult
		missing := err != nil || len(rows) == 0
		for _, row := range rows {
			x, ok := latest[resultKey{row.ID, row.Version, dest}]
			if !ok {
				missing = true
				continue
			}
			if last.run == "" || x.at > last.at {
				last = x
			}
			if x.status == "failed" && (failed.run == "" || x.at > failed.at) {
				failed = x
			}
		}
		for _, i := range indexes {
			item := &items[i]
			item.Cases++
			item.Business = item.Business || slices.ContainsFunc(c.API.Assertions, func(a APIAssertion) bool { return !a.Disabled && a.Kind != "status" && a.Kind != "time" })
			item.Contract = item.Contract || c.API.CheckContract
			result := byRoute[i]
			result.missing = result.missing || missing
			if result.latest.run == "" || last.at > result.latest.at {
				result.latest = last
			}
			if result.failed.run == "" || failed.at > result.failed.at {
				result.failed = failed
			}
			byRoute[i] = result
		}
	}
	for i, result := range byRoute {
		x := result.latest
		if result.failed.run != "" {
			x = result.failed
		} else if result.missing {
			continue
		}
		items[i].RunID, items[i].CaseID, items[i].Last = x.run, x.id, x.status
	}
	slices.SortStableFunc(items, func(a, b CoverageItem) int {
		return cmp.Or(cmp.Compare(a.Cases, b.Cases), cmp.Compare(a.URL, b.URL), cmp.Compare(a.Method, b.Method))
	})
	return items
}
