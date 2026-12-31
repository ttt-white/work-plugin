package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// The service owns immutable run summaries. No screenshots, raw error text,
// step arrays or replay data are sent when browsing the list.
type historyIndex struct {
	sync.Mutex
	rows []Run
}

func summarize(r Run) Run {
	r.Cases = append([]CaseResult{}, r.Cases...)
	r.HasError = r.HasError || r.Error != ""
	r.Error = ""
	for i := range r.Cases {
		r.Cases[i].Steps = []Step{}
		r.Cases[i].SourceDetails = nil
		if a := r.Cases[i].API; a != nil && a.Status > 0 {
			ms := a.Elapsed
			r.Cases[i].HTTPMS = &ms
		}
		r.Cases[i].API = nil
		if c := r.Cases[i].Capture; c != nil {
			if len(c.Calls) > 0 {
				keys := map[string]bool{}
				ids := []string{}
				for _, call := range c.Calls {
					if !call.valid() {
						continue
					}
					id := routeID(call.Method, cmp.Or(call.Origin, r.Cases[i].Origin), call.Path)
					if !keys[id] {
						keys[id] = true
						ids = append(ids, id)
					}
				}
				r.Cases[i].ObservedIDs = ids
			}
			summary := *c
			summary.Calls = nil
			r.Cases[i].Capture = &summary
		}
		r.Cases[i].Error = ""
	}
	return r
}

// Cache derived lists next to a completed report. A stale or damaged cache
// is disposable. The original result remains the single source of truth.
type diskSummary struct {
	Schema         int
	Size, Modified int64
	Row            Run
}

const summarySchema = 5

func cacheSummary(dir string, info os.FileInfo, r Run) {
	_ = writeJSON(filepath.Join(dir, "summary.json"), diskSummary{summarySchema, info.Size(), info.ModTime().UnixNano(), summarize(r)})
}
func readHistoryRow(dir string, summary bool) (Run, bool) {
	file := filepath.Join(dir, "result.json")
	info, err := os.Lstat(file)
	if err != nil || !info.Mode().IsRegular() {
		return Run{}, false
	}
	if summary {
		path := filepath.Join(dir, "summary.json")
		if fileExists(path) {
			var cached diskSummary
			if b, err := os.ReadFile(path); err == nil && json.Unmarshal(b, &cached) == nil && cached.Schema == summarySchema && cached.Size == info.Size() && cached.Modified == info.ModTime().UnixNano() && cached.Row.ID == filepath.Base(dir) {
				cached.Row.restoreTrialV9()
				return summarize(cached.Row), true
			}
		}
	}
	b, err := os.ReadFile(file)
	var r Run
	if err != nil || json.Unmarshal(b, &r) != nil || r.ID != filepath.Base(dir) {
		return Run{}, false
	}
	r.restoreTrialV9()
	if r.Cases == nil {
		r.Cases = []CaseResult{}
	}
	for i, c := range r.Cases {
		// Only the separate desktop diagnosis file may supply these details.
		r.Cases[i].SourceDetails = nil
		if c.Steps == nil {
			r.Cases[i].Steps = []Step{}
		}
	}
	if summary {
		r = summarize(r)
		cacheSummary(dir, info, r)
	}
	return r, true
}
func byStart(a, b Run) int { return cmp.Or(cmp.Compare(b.Started, a.Started), cmp.Compare(b.ID, a.ID)) }
func (w *Workbench) indexRun(r Run) {
	dir := filepath.Join(w.home, "runs", r.ID)
	if info, err := os.Lstat(filepath.Join(dir, "result.json")); err == nil && info.Mode().IsRegular() {
		cacheSummary(dir, info, r)
	}
	h := &w.runIndex
	h.Lock()
	defer h.Unlock()
	if h.rows == nil {
		return
	}
	row := summarize(r)
	i, ok := slices.BinarySearchFunc(h.rows, row, byStart)
	if ok {
		h.rows[i] = row
	} else {
		h.rows = slices.Insert(h.rows, i, row)
	}
}
func (w *Workbench) summaries() ([]Run, error) {
	h := &w.runIndex
	h.Lock()
	defer h.Unlock()
	if h.rows == nil {
		rows, err := w.scanHistory(true)
		if err != nil {
			return nil, err
		}
		h.rows = rows
	}
	return slices.Clone(h.rows), nil
}

type HistoryQuery struct {
	Offset      int    `json:"offset"`
	Anchor      string `json:"anchor,omitempty"`
	BaselineFor string `json:"baselineFor,omitempty"`
	TestsOnly   bool   `json:"testsOnly,omitempty"`
	Refresh     bool   `json:"refresh,omitempty"`
}
type HistoryPage struct {
	Rows   []Run `json:"rows"`
	Total  int   `json:"total"`
	Offset int   `json:"offset"`
	Limit  int   `json:"limit"`
}

func baselineFilter(target Run) func(Run) bool {
	keys := comparisonIndex(target)
	return func(r Run) bool {
		if r.ID == target.ID || r.Browser != target.Browser || r.Smoke || target.Smoke || !complete(r) {
			return true
		}
		for _, c := range r.Cases {
			if _, exists := keys[c.comparison()]; exists && c.comparable() {
				return false
			}
		}
		return true
	}
}
func (w *Workbench) invalidateSummaries() {
	w.runIndex.Lock()
	w.runIndex.rows = nil
	w.runIndex.Unlock()
}
func (w *Workbench) historyPage(q HistoryQuery) (HistoryPage, error) {
	const size = 30
	if q.Refresh {
		w.invalidateSummaries()
		w.revision.Add(1)
	}
	rows, err := w.summaries()
	if err != nil {
		return HistoryPage{}, err
	}
	if q.TestsOnly {
		rows = slices.DeleteFunc(rows, func(r Run) bool { return r.Smoke })
	}
	if q.BaselineFor != "" {
		ref, err := w.findRun(q.BaselineFor)
		if err != nil {
			return HistoryPage{}, err
		}
		rows = slices.DeleteFunc(rows, baselineFilter(ref))
	}
	if q.Anchor != "" {
		if pos := slices.IndexFunc(rows, func(r Run) bool { return r.ID == q.Anchor }); pos >= 0 {
			q.Offset = pos
		}
	}
	start := max(0, min(q.Offset, len(rows)-1)) / size * size
	return HistoryPage{Rows: rows[start:min(len(rows), start+size)], Total: len(rows), Offset: start, Limit: size}, nil
}

// Keep the latest status and successful script reference for every case even
// when the user is browsing a different page. Preserve original case indices.
type LatestCase struct {
	RunID       string     `json:"runID,omitempty"`
	Case        CaseResult `json:"case"`
	ScriptRun   string     `json:"scriptRun"`
	ScriptIndex int        `json:"scriptIndex"`
}
type RecentResults struct {
	Flows        []APIFlowSource `json:"flows,omitempty"`
	LatestFlowID string          `json:"latestFlowID,omitempty"`
	Cases        []LatestCase    `json:"cases"`
	Suites       []Run           `json:"suites"`
	LatestID     string          `json:"latestID"`
	LatestWebID  string          `json:"latestWebID,omitempty"`
	LatestAPIID  string          `json:"latestAPIID,omitempty"`
}

func (w *Workbench) recentResults() (RecentResults, error) {
	rows, err := w.summaries()
	if err != nil {
		return RecentResults{}, err
	}
	recent := RecentResults{Flows: w.Library().flowSources(rows), Cases: []LatestCase{}, Suites: []Run{}}

	subjects := map[string]int{}
	latestBatch := map[string]string{}
	suites := map[string]bool{}
	flows := map[APIFlowRef]*APIFlowSource{}
	for i := range recent.Flows {
		flows[recent.Flows[i].Ref] = &recent.Flows[i]
	}
	for _, r := range rows {
		if r.Source == "trial" {
			continue
		}
		if recent.LatestID == "" {
			recent.LatestID = r.ID
		}
		if !r.Smoke && r.SuiteID != "" && r.ParentID == "" && !suites[r.SuiteID] {
			recent.Suites = append(recent.Suites, r)
			suites[r.SuiteID] = true
		}
		// Each editor restores its own results, independently of history pagination.
		if r.Browser == "api" && len(r.Cases) > 0 && r.Cases[0].Flow != nil {
			for _, c := range r.Cases {
				if c.Flow != nil {
					if item := flows[c.Flow.Ref]; item != nil && item.ResultID == "" {
						item.ResultID = r.ID
					}
				}
			}
			if recent.LatestFlowID == "" {
				recent.LatestFlowID = r.ID
			}
			continue
		} else if r.Browser == "api" {
			if recent.LatestAPIID == "" {
				recent.LatestAPIID = r.ID
			}
		} else if recent.LatestWebID == "" {
			recent.LatestWebID = r.ID
		}
		if r.Smoke {
			continue
		}
		for i, c := range r.Cases {
			if strings.HasPrefix(c.ID, "yaml-file-") || strings.HasPrefix(c.ID, "yaml-path-") {
				continue
			}
			pos, ok := subjects[c.subject()]
			if !ok {
				pos = len(recent.Cases)
				recent.Cases = append(recent.Cases, LatestCase{Case: c, RunID: r.ID})
				subjects[c.subject()] = pos
				latestBatch[c.subject()] = r.ID
			} else if c.BaseID != "" && latestBatch[c.subject()] == r.ID {
				// A passing first data row must not hide other failures in this run.
				prev := recent.Cases[pos].Case.Status
				if c.Status == "failed" || prev == "passed" && c.Status != "passed" {
					recent.Cases[pos].Case = c
				}
			}
			row := &recent.Cases[pos]
			if row.ScriptRun == "" && c.Status == "passed" && (c.Generated || r.Replay && c.Mode == "") {
				row.ScriptRun = r.ID
				row.ScriptIndex = i
			}
		}
	}
	return recent, nil
}

type RunSettings struct {
	ScreenshotPolicy string `json:"screenshotPolicy"`
	ReplanningLimit *int64 `json:"replanningLimit,omitempty"`
	MonthlyTokens   int64  `json:"monthlyTokens,omitempty"`
	Workers         int    `json:"workers"`
	Video           string `json:"video"`
}

func (w *Workbench) saveRunSettings(settings RunSettings) error {
	if settings.ScreenshotPolicy != "all" && settings.ScreenshotPolicy != "failure" { return errors.New("请选择截图保留策略") }
	if err := validateReplanning(settings.ReplanningLimit); err != nil {
		return err
	}
	if settings.MonthlyTokens < 0 || settings.MonthlyTokens > 9007199254740991 {
		return errors.New("请填写有效的每月 Token 提醒额度")
	}
	if settings.Workers < 1 {
		return errors.New("全局并行数必须是正整数")
	}
	if !slices.Contains([]string{"all", "failed", "off"}, settings.Video) {
		return errors.New("请选择录屏保留策略")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	next.Agent.Workers = settings.Workers
	next.Video = settings.Video
	next.ScreenshotPolicy = settings.ScreenshotPolicy
	next.MonthlyTokens = settings.MonthlyTokens
	next.ReplanningLimit = settings.ReplanningLimit
	if err := w.save(next); err != nil {
		return err
	}
	w.setLimit(settings.Workers)
	return nil
}

type VideoUsage struct {
	PreviewKey  string `json:"previewKey"`
	Files       int    `json:"files"`
	Bytes       int64  `json:"bytes"`
	Eligible    int    `json:"eligible"`
	Reclaimable int64  `json:"reclaimable"`
}

// Cleanup is a two-step operation. Recheck the exact files the user reviewed
// so a newly completed recording cannot enter an already confirmed deletion.
type recordingFile struct {
	RunID, Path    string
	Index          int
	Modified, Size int64
	info           os.FileInfo
}

func (w *Workbench) videoSelection(before int64, passedOnly bool) (VideoUsage, []recordingFile, error) {
	var u VideoUsage
	var files []recordingFile
	rows, err := w.summaries()
	if err != nil {
		return u, nil, err
	}
	for _, r := range rows {
		if !complete(r) {
			continue
		}
		for i, c := range r.Cases {
			if c.Video == "" {
				continue
			}
			path, err := w.artifact(r.ID, "video", i)
			if err != nil {
				continue
			}
			info, err := os.Lstat(path)
			if err != nil || !info.Mode().IsRegular() {
				continue
			}
			u.Files++
			u.Bytes += info.Size()
			if r.Started < before && (!passedOnly || c.Status == "passed") {
				files = append(files, recordingFile{r.ID, path, i, info.ModTime().UnixNano(), info.Size(), info})
				u.Eligible++
				u.Reclaimable += info.Size()
			}
		}
	}
	u.PreviewKey = digest([]any{before, passedOnly, files})
	return u, files, nil
}
func (w *Workbench) videos(before int64, passedOnly, remove bool, key string) (VideoUsage, error) {
	w.videoMu.Lock()
	defer w.videoMu.Unlock()
	u, files, err := w.videoSelection(before, passedOnly)
	if err != nil || !remove {
		return u, err
	}
	changed := errors.New("录屏清单已变化，请重新核对要清理的文件")
	if key == "" || key != u.PreviewKey {
		return u, changed
	}
	for len(files) > 0 {
		id := files[0].RunID
		r, err := w.findRun(id)
		if err != nil {
			return u, err
		}
		removed := 0
		for len(files) > 0 && files[0].RunID == id {
			f := files[0]
			info, e := os.Lstat(f.Path)
			if e != nil || !os.SameFile(info, f.info) || info.Size() != f.Size || info.ModTime().UnixNano() != f.Modified || f.Index >= len(r.Cases) || !complete(r) || r.Started >= before || passedOnly && r.Cases[f.Index].Status != "passed" {
				err = changed
				break
			}
			if err = os.Remove(f.Path); err != nil {
				break
			}
			r.Cases[f.Index].Video = ""
			removed++
			files = files[1:]
		}
		if removed > 0 {
			dir := filepath.Join(w.home, "runs", id)
			if e := writeJSON(filepath.Join(dir, "result.json"), r); e != nil {
				return u, e
			}
			w.indexRun(r)
			w.runMu.Lock()
			if w.last != nil && w.last.ID == id {
				row := r.snapshot()
				w.last = &row
			}
			w.runMu.Unlock()
			w.revision.Add(1)
			if r.Report {
				if e := makeReport(dir, r); e != nil {
					return u, e
				}
			}
		}
		if err != nil {
			return u, err
		}
	}
	u, _, err = w.videoSelection(before, passedOnly)
	return u, err
}
