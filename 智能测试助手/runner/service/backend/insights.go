package main

import (
	"cmp"
	"errors"
	"slices"
	"strings"
	"time"
)

type InsightQuery struct {
	Group  string `json:"group"`
	Days   int    `json:"days"`
	Offset int    `json:"offset"`
}
type InsightRow struct {
	MeteredPassed int    `json:"meteredPassed"`
	Name          string `json:"name"`
	CaseID        string `json:"caseID,omitempty"`
	RunID         string `json:"runID"`
	LastAt        int64  `json:"lastAt"`
	Origin        string `json:"origin,omitempty"`
	Version       string `json:"version,omitempty"`
	Browser       string `json:"browser,omitempty"`
	Mode          string `json:"mode,omitempty"`
	Model         string `json:"model,omitempty"`
	Executions    int    `json:"executions"`
	Failed        int    `json:"failed"`
	Switches      int    `json:"switches"`
	Duration      int64  `json:"duration"`
	Tokens        int64  `json:"tokens"`
	Metered       int    `json:"metered"`
	Replans       int    `json:"replans"`
}
type InsightPage struct {
	Budget  *TokenBudget `json:"budget,omitempty"`
	Rows    []InsightRow `json:"rows"`
	Total   int          `json:"total"`
	Offset  int          `json:"offset"`
	Limit   int          `json:"limit"`
	Summary InsightRow   `json:"summary"`
}

func (r *InsightRow) add(c CaseResult) {
	r.Executions++
	if c.Status == "failed" {
		r.Failed++
	}
	r.Duration += c.Duration
	r.Tokens += c.Tokens
	if c.Tokens > 0 {
		r.Metered++
		if c.Status == "passed" {
			r.MeteredPassed++
		}
	}
	r.Replans += c.Replans
}

func (w *Workbench) insights(q InsightQuery) (InsightPage, error) {
	if !slices.Contains([]string{"flaky", "case", "project", "model"}, q.Group) || q.Days < 0 || q.Days > 3650 {
		return InsightPage{}, errors.New("请选择统计维度和时间范围")
	}
	rows, err := w.summaries()
	if err != nil {
		return InsightPage{}, err
	}
	var since int64
	if q.Days > 0 {
		since = time.Now().AddDate(0, 0, -q.Days).UnixMilli()
	}
	s := w.Library()
	p := aggregate(rows, s, q, since)
	if q.Group != "flaky" {
		p.Budget = monthlyUsage(rows, s.MonthlyTokens, time.Now())
	}
	return p, nil
}

type TokenBudget struct {
	Limit   int64 `json:"limit"`
	Used    int64 `json:"used"`
	Missing int   `json:"missing"`
}

// Compare local calendar months. Missing usage never counts as a zero-cost run.
func monthlyUsage(runs []Run, limit int64, now time.Time) *TokenBudget {
	if limit <= 0 {
		return nil
	}
	start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location())
	until := start.AddDate(0, 1, 0).UnixMilli()
	b := &TokenBudget{Limit: limit}
	for _, r := range runs {
		if r.Started < start.UnixMilli() {
			break
		}
		if r.Started >= until || r.Smoke || !complete(r) {
			continue
		}
		for _, c := range r.Cases {
			if !meteredCandidate(c) {
				continue
			}
			if c.Tokens > 0 {
				b.Used += c.Tokens
			} else {
				b.Missing++
			}
		}
	}
	return b
}
func meteredCandidate(c CaseResult) bool {
	return (c.UsesAI || c.Mode == "ai" || c.Tokens > 0) && c.Status != "pending" && c.Status != "skipped" && (c.Status != "canceled" || c.Started != 0)
}

// The index is newest first. Compare consecutive completed outcomes within
// an exact configuration. A single regression is not evidence of instability.
func aggregate(runs []Run, s Workspace, q InsightQuery, since int64) InsightPage {
	type key struct{ subject, version, browser, mode, origin, model, environment string }
	type counters struct {
		InsightRow
		last string
	}
	groups := map[key]*counters{}
	p := InsightPage{Rows: []InsightRow{}, Limit: 30}
	names := map[string]string{"": "未分组"}
	for _, project := range s.Projects {
		names[project.ID] = project.Name
	}
	for _, r := range runs {
		if r.Started < since {
			break
		}
		if r.Smoke || !complete(r) {
			continue
		}
		for _, c := range r.Cases {
			ai := c.UsesAI || c.Mode == "ai" || c.Tokens > 0
			model := ""
			if ai {
				model = r.Model
			}
			if q.Group != "flaky" && !meteredCandidate(c) {
				continue
			}
			k := key{subject: c.ID}
			name := c.Name
			switch q.Group {
			case "flaky":
				if c.Origin == "" || c.Version == "" || c.Mode == "" || r.Browser == "" || !c.comparable() {
					continue
				}
				k = key{c.ID, c.Version, r.Browser, c.Mode, c.Origin, model, r.EnvironmentID}
				if r.EnvironmentName != "" {
					name += " · " + r.EnvironmentName
				}
				if ai && r.ModelKey != "" {
					k.model = r.ModelKey
				}
			case "model":
				k.subject = model
				name = cmp.Or(model, "未记录模型")
			case "project":
				k.subject = c.ProjectID
				name = cmp.Or(names[c.ProjectID], "已删除项目 · "+c.ProjectID)
			case "case":
				k.subject = c.subject()
				if c.BaseID != "" {
					if saved, ok := s.caseByID(c.BaseID); ok {
						name = saved.Name
					}
				}
				if strings.HasPrefix(c.ID, "yaml-file-") {
					k.subject = r.ID + "/" + c.ID
				}
			}
			g := groups[k]
			if g == nil {
				g = &counters{InsightRow: InsightRow{Name: name, LastAt: r.Started, RunID: r.ID, Origin: k.origin, Version: k.version, Browser: k.browser, Mode: k.mode, Model: model}}
				if q.Group == "case" || q.Group == "flaky" {
					g.CaseID = c.ID
				}
				groups[k] = g
			}
			if g.last != "" && g.last != c.Status {
				g.Switches++
			}
			g.last = c.Status
			g.add(c)
			p.Summary.add(c)
		}
	}
	for _, g := range groups {
		if q.Group != "flaky" || g.Switches >= 2 {
			p.Rows = append(p.Rows, g.InsightRow)
		}
	}
	slices.SortFunc(p.Rows, func(a, b InsightRow) int {
		if q.Group == "flaky" && a.Switches != b.Switches {
			return cmp.Compare(b.Switches, a.Switches)
		}
		return cmp.Or(cmp.Compare(b.Tokens, a.Tokens), cmp.Compare(b.Executions, a.Executions), cmp.Compare(b.LastAt, a.LastAt), cmp.Compare(a.Name, b.Name), cmp.Compare(a.CaseID, b.CaseID), cmp.Compare(a.RunID, b.RunID))
	})
	p.Total = len(p.Rows)
	p.Offset = max(0, min(q.Offset, p.Total-1)) / p.Limit * p.Limit
	p.Rows = p.Rows[p.Offset:min(p.Total, p.Offset+p.Limit)]
	return p
}
