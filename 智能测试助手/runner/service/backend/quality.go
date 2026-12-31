package main

import (
	"cmp"
	"errors"
	"slices"
	"strings"
	"time"
)

// The summary index retains durations and route fingerprints only. Never build
// charts from raw error messages, response bodies, or concrete request URLs.
type QualityQuery struct {
	Days          int    `json:"days"`
	ProjectID     string `json:"projectID,omitempty"`
	EnvironmentID string `json:"environmentID,omitempty"`
	Tag           string `json:"tag,omitempty"`
	Owner         string `json:"owner,omitempty"`
	Priority      string `json:"priority,omitempty"`
	Kind          string `json:"kind,omitempty"`
	Failure       string `json:"failure,omitempty"`
	Offset        int    `json:"offset,omitempty"`
}
type QualityStat struct {
	Name        string `json:"name"`
	Passed      int    `json:"passed"`
	Failed      int    `json:"failed"`
	Other       int    `json:"other"`
	FirstFailed int    `json:"firstFailed"`
	Retries     int    `json:"retries"`
	Recovered   int    `json:"recovered"`
	Samples     int    `json:"samples"`
	P50         int64  `json:"p50"`
	P95         int64  `json:"p95"`
	Max         int64  `json:"max"`
	RunID       string `json:"runID,omitempty"`
	CaseID      string `json:"caseID,omitempty"`
	LastMS      int64  `json:"lastMs"`
	LastAt      int64  `json:"lastAt,omitempty"`
	Streak      int    `json:"streak"`
}
type QualityPage struct {
	Summary  QualityStat   `json:"summary"`
	HTTP     QualityStat   `json:"http"`
	Trend    []QualityStat `json:"trend"`
	Failures []QualityStat `json:"failures"`
	Rows     []QualityStat `json:"rows"`
	Total    int           `json:"total"`
	Offset   int           `json:"offset"`
	Limit    int           `json:"limit"`
}
type qualityGroup struct {
	QualityStat
	durations []int64
}

func (g *qualityGroup) add(r Run, c CaseResult, ms int64) {
	// Runs arrive newest first. Keep a link to an incomplete run only when
	// there is no measured outcome, and never present a skip as a 0 ms run.
	measured := (c.Status == "passed" || c.Status == "failed") && ms >= 0
	if g.RunID == "" || g.LastMS < 0 && measured {
		g.RunID = r.ID
		g.CaseID = c.ID
		g.LastAt = r.Started
		g.LastMS = -1
		if measured {
			g.LastMS = ms
		}
	}
	switch c.Status {
	case "passed":
		g.Passed++
	case "failed":
		if g.Streak == g.Passed+g.Failed {
			g.Streak++
		}
		g.Failed++
		if r.ParentID == "" {
			g.FirstFailed++
		}
	default:
		g.Other++
		return
	}
	if r.ParentID != "" {
		g.Retries++
		if c.Status == "passed" {
			g.Recovered++
		}
	}
	if ms >= 0 {
		g.durations = append(g.durations, ms)
	}
}
func (g *qualityGroup) stats() QualityStat {
	n := len(g.durations)
	g.Samples = n
	if n > 0 {
		slices.Sort(g.durations)
		g.P50 = g.durations[(50*n-1)/100]
		g.P95 = g.durations[(95*n-1)/100]
		g.Max = g.durations[n-1]
	}
	return g.QualityStat
}
func tagsOf(raw string) []string {
	return strings.FieldsFunc(raw, func(r rune) bool { return strings.ContainsRune(",，、 \t\n", r) })
}
func (q QualityQuery) match(s Workspace, r Run, c CaseResult) bool {
	if q.EnvironmentID == "original" {
		if r.EnvironmentID != "" {
			return false
		}
	} else if q.EnvironmentID != "" && q.EnvironmentID != r.EnvironmentID {
		return false
	}
	if q.ProjectID == "root" {
		if c.ProjectID != "" {
			return false
		}
	} else if q.ProjectID != "" && !s.within(c.ProjectID, q.ProjectID) {
		return false
	}
	if q.Tag != "" && !slices.ContainsFunc(tagsOf(c.Tags), func(tag string) bool { return strings.EqualFold(tag, q.Tag) }) || q.Owner != "" && !strings.EqualFold(c.Owner, q.Owner) || q.Priority != "" && q.Priority != c.Priority {
		return false
	}
	if q.Kind == "api" && c.Mode != "api" || q.Kind == "web" && c.Mode == "api" {
		return false
	}
	if q.Failure != "" {
		kind, _ := classify(c, "")
		return kind == q.Failure
	}
	return true
}
func (d *Desktop) Quality(q QualityQuery) (QualityPage, error) {
	return localCall[QualityPage](d.client, "quality", desktopArgs{Quality: q})
}
func (w *Workbench) quality(q QualityQuery) (QualityPage, error) {
	if q.Days < 0 || q.Days > 3650 {
		return QualityPage{}, errors.New("请检查分析区间")
	}
	runs, err := w.summaries()
	if err != nil {
		return QualityPage{}, err
	}
	var since int64
	if q.Days > 0 {
		since = time.Now().AddDate(0, 0, -q.Days).UnixMilli()
	}
	return qualityStats(runs, w.Library(), q, since), nil
}
func qualityStats(runs []Run, s Workspace, q QualityQuery, since int64) QualityPage {
	summary, http := &qualityGroup{}, &qualityGroup{}
	trend, failures := map[string]*qualityGroup{}, map[string]*qualityGroup{}
	rows := map[[7]string]*qualityGroup{}
	p := QualityPage{Rows: []QualityStat{}, Trend: []QualityStat{}, Failures: []QualityStat{}, Limit: 30}
	for _, r := range runs {
		if r.Started < since {
			break
		}
		if !complete(r) || r.Smoke {
			continue
		}
		day := time.UnixMilli(r.Started).Format("2006-01-02")
		for _, c := range r.Cases {
			if !q.match(s, r, c) {
				continue
			}
			summary.add(r, c, c.Duration)
			if c.HTTPMS != nil {
				http.add(r, c, *c.HTTPMS)
			}
			if trend[day] == nil {
				trend[day] = &qualityGroup{QualityStat: QualityStat{Name: day}}
			}
			trend[day].add(r, c, c.Duration)
			if kind, _ := classify(c, ""); kind != "" {
				if failures[kind] == nil {
					failures[kind] = &qualityGroup{QualityStat: QualityStat{Name: kind}}
				}
				failures[kind].add(r, c, c.Duration)
			}
			model := ""
			if c.UsesAI || c.Mode == "ai" {
				model = cmp.Or(r.ModelKey, r.Model)
			}
			key := [7]string{c.ID, c.Version, c.Mode, c.Origin, r.EnvironmentID, r.Browser, model}
			if rows[key] == nil {
				browser := map[string]string{"api": "HTTP", "headed": "可视化", "headless": "无头", "ego": "ego lite"}[r.Browser]
				fields := []string{c.Name, cmp.Or(r.EnvironmentName, c.Origin, "历史站点未知"), cmp.Or(browser, r.Browser)}
				if model != "" && r.Model != "" {
					fields = append(fields, r.Model)
				}
				rows[key] = &qualityGroup{QualityStat: QualityStat{Name: strings.Join(fields, " · ")}}
			}
			rows[key].add(r, c, c.Duration)
		}
	}
	p.Summary = summary.stats()
	p.HTTP = http.stats()
	for _, g := range trend {
		p.Trend = append(p.Trend, g.stats())
	}
	for _, g := range failures {
		p.Failures = append(p.Failures, g.stats())
	}
	for _, g := range rows {
		p.Rows = append(p.Rows, g.stats())
	}
	slices.SortFunc(p.Trend, func(a, b QualityStat) int { return cmp.Compare(a.Name, b.Name) })
	slices.SortFunc(p.Failures, func(a, b QualityStat) int {
		return cmp.Or(cmp.Compare(b.Failed, a.Failed), cmp.Compare(a.Name, b.Name))
	})
	slices.SortFunc(p.Rows, func(a, b QualityStat) int {
		return cmp.Or(cmp.Compare(b.Streak, a.Streak), cmp.Compare(b.Failed, a.Failed), cmp.Compare(b.P95, a.P95), cmp.Compare(a.Name, b.Name), cmp.Compare(a.CaseID, b.CaseID), cmp.Compare(a.RunID, b.RunID))
	})
	p.Total = len(p.Rows)
	p.Offset = max(0, min(q.Offset, p.Total-1)) / p.Limit * p.Limit
	p.Rows = p.Rows[p.Offset:min(p.Total, p.Offset+p.Limit)]
	return p
}
