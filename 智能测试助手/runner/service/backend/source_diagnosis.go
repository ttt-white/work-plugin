package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// SourceDetails is attached only to desktop detail requests, never to Run
// snapshots used by the scheduler, search, history summaries or Agent clients.
type SourceDetails struct {
	Available bool              `json:"available"`
	Running   bool              `json:"running,omitempty"`
	Message   string            `json:"message,omitempty"`
	Records   []SourceDiagnosis `json:"records"`
}
type SourceDiagnosis struct {
	ID       string            `json:"id"`
	At       int64             `json:"at"`
	Manual   bool              `json:"manual"`
	Fact     string            `json:"fact"`
	Summary  string            `json:"summary"`
	Advice   string            `json:"advice"`
	Versions []SourceVersion   `json:"versions"`
	Hits     []SourceHit       `json:"hits"`
	AI       *SourceConclusion `json:"ai,omitempty"`
}
type sourceHistory struct {
	RunID string                       `json:"runID"`
	Cases map[string][]SourceDiagnosis `json:"cases"`
}

type sourceKey struct{ run, caseID string }
type sourceService struct {
	choices   map[string]folderChoice // guarded by w.mu
	mu        sync.Mutex
	running   map[sourceKey]bool
	notices   map[sourceKey]string
	approvals map[string]sourceApproval
	stop      context.CancelFunc
	ctx       context.Context
	closed    bool
	wg        sync.WaitGroup
	scanner   chan struct{}
	// w.mu protects the active grant and the shared, immutable indexes.
	active  *sourceRead
	indexes map[string]*sourceIndex
}

type sourceRead struct {
	project, revision string
	cancel            context.CancelFunc
}

// Called under w.mu after a project tree or permission change. Never wait for
// filesystem access on the project editor's path.
func (w *Workbench) refreshSourceAccess() {
	s := &w.source
	if a := s.active; a != nil && w.state.sourceRule(a.project).Revision != a.revision {
		a.cancel()
	}
	if len(s.indexes) == 0 {
		return
	}
	allowed := make(map[string]bool)
	for _, r := range w.state.Sources {
		for _, f := range r.Folders {
			allowed[f.Identity] = true
		}
	}
	for identity := range s.indexes {
		if !allowed[identity] {
			delete(s.indexes, identity)
		}
	}
}

func (s *sourceService) busy() bool { s.mu.Lock(); defer s.mu.Unlock(); return len(s.running) > 0 }
func (s *sourceService) close() {
	s.mu.Lock()
	s.closed = true
	if s.stop != nil {
		s.stop()
	}
	s.mu.Unlock()
	s.wg.Wait()
}
func loadSourceHistory(dir, id string) (sourceHistory, error) {
	empty := sourceHistory{RunID: id, Cases: map[string][]SourceDiagnosis{}}
	path := filepath.Join(dir, "source-diagnosis.json")
	st, e := os.Lstat(path)
	if os.IsNotExist(e) {
		return empty, nil
	}
	damaged := errors.New("源码排查记录无法读取，原始测试报告仍可查看")
	if e != nil || !st.Mode().IsRegular() {
		return empty, damaged
	}
	raw, e := os.ReadFile(path)
	var h sourceHistory
	if e != nil || json.Unmarshal(raw, &h) != nil || h.RunID != id || h.Cases == nil {
		return empty, damaged
	}
	// A partially restored file can still be valid JSON. Keep a damaged
	// sidecar out of both the viewer and the report without changing it.
	for _, records := range h.Cases {
		for _, d := range records {
			if d.ID == "" || d.Versions == nil || d.Hits == nil || len(d.Hits) > 5 {
				return empty, damaged
			}
			for _, hit := range d.Hits {
				if hit.FolderID == "" || hit.Line <= 0 || !allowedSource(hit.Path) || len(hit.Checksum) != 64 {
					return empty, damaged
				}
			}
			if d.AI != nil {
				if len(d.AI.References) == 0 || len(d.AI.References) > len(d.Hits) {
					return empty, damaged
				}
				for _, n := range d.AI.References {
					if n < 1 || n > len(d.Hits) {
						return empty, damaged
					}
				}
			}
		}
	}
	return h, nil
}
func (w *Workbench) sourceDetail(id string) (Run, error) {
	r, e := w.findRun(id)
	if e != nil || r.Smoke || !complete(r) {
		return r, e
	}
	state := w.Library()
	history, err := loadSourceHistory(filepath.Join(w.home, "runs", id), id)
	available := make(map[string]bool)
	w.source.mu.Lock()
	defer w.source.mu.Unlock()
	for i, c := range r.Cases {
		if c.Status != "failed" || c.ProjectID == "" {
			continue
		}
		key := sourceKey{id, c.ID}
		if _, ok := available[c.ProjectID]; !ok {
			available[c.ProjectID] = state.sourceRule(c.ProjectID).Mode == "own"
		}
		d := SourceDetails{Available: available[c.ProjectID], Running: w.source.running[key], Records: history.Cases[c.ID], Message: w.source.notices[key]}
		if err != nil {
			d.Message = err.Error()
			d.Available = false
		}
		if d.Records == nil {
			d.Records = []SourceDiagnosis{}
		}
		if d.Available || d.Running || len(d.Records) > 0 || d.Message != "" {
			r.Cases[i].SourceDetails = &d
		}
	}
	return r, nil
}

func (d *Desktop) AnalyzeSource(runID, caseID string) error {
	return d.invoke("source.analyze", desktopArgs{ID: runID, BaseID: caseID})
}
func (w *Workbench) analyzeSource(runID, caseID string) error {
	if caseID == "" {
		return errors.New("请指定一条失败用例")
	}
	r, e := w.findRun(runID)
	if e != nil {
		return e
	}
	return w.startSource(r, w.Library(), caseID)
}

type sourceWork struct {
	id, project string
	rule        SourceRule
}

// Called after committing the original result. Do not take w.mu or access the
// filesystem here: automatic submissions can still hold the scheduler lock.
func (w *Workbench) startSource(r Run, state Workspace, manualID string) error {
	manual := manualID != ""
	if !complete(r) || r.Smoke || !manual && r.Source != "desktop" && r.Source != "timed" {
		return errors.New("请从已结束的用例批次排查源码")
	}
	var jobs []sourceWork
	rules := make(map[string]SourceRule)
	for _, c := range r.Cases {
		if c.Status != "failed" || c.ProjectID == "" || manual && manualID != c.ID {
			continue
		}
		rule, ok := rules[c.ProjectID]
		if !ok {
			rule = state.sourceRule(c.ProjectID)
			rules[c.ProjectID] = rule
		}
		if rule.Mode != "own" || !manual && !rule.Auto {
			continue
		}
		jobs = append(jobs, sourceWork{c.ID, c.ProjectID, rule})
	}
	if len(jobs) == 0 {
		return errors.New("该失败记录没有可用的项目源码关联")
	}
	s := &w.source
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return errors.New("工作台正在关闭")
	}
	if s.ctx == nil {
		s.ctx, s.stop = context.WithCancel(context.Background())
		s.running = map[sourceKey]bool{}
		s.notices = map[sourceKey]string{}
		s.scanner = make(chan struct{}, 1)
	}
	for _, job := range jobs {
		if s.running[sourceKey{r.ID, job.id}] {
			return errors.New("正在排查该用例的源码")
		}
	}
	for _, job := range jobs {
		key := sourceKey{r.ID, job.id}
		s.running[key] = true
		delete(s.notices, key)
	}
	w.revision.Add(1)
	s.wg.Go(func() {
		ctx, cancel := context.WithTimeout(s.ctx, 45*time.Second)
		defer cancel()
		var problem error
		select {
		case s.scanner <- struct{}{}:
			problem = w.scanSource(ctx, r, jobs, manual)
			<-s.scanner
		case <-ctx.Done():
			problem = errors.New("源码排查排队超时，请稍后重新排查")
		}
		s.mu.Lock()
		for _, job := range jobs {
			key := sourceKey{r.ID, job.id}
			delete(s.running, key)
			if problem != nil {
				s.notices[key] = problem.Error()
			}
		}
		s.mu.Unlock()
		w.revision.Add(1)
	})
	return nil
}

func (w *Workbench) scanSource(parent context.Context, r Run, work []sourceWork, manual bool) error {
	batch, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	defer func() {
		w.mu.Lock()
		w.source.active = nil
		w.mu.Unlock()
	}()
	failed := map[string]CaseResult{}
	for _, c := range r.Cases {
		if c.Status == "failed" {
			failed[c.ID] = c
		}
	}
	scans := map[string]sourceScan{}
	budget := new(sourceBudget)
	indexes := map[string]*sourceIndex{}
	records := map[string]SourceDiagnosis{}
	type matches struct {
		hits    []SourceHit
		partial bool
	}
	cache := map[string]matches{}
	for _, job := range work {
		if parent.Err() != nil {
			return errors.New("源码排查中断，请重新排查")
		}
		w.mu.Lock()
		if w.state.sourceRule(job.project).Revision != job.rule.Revision {
			w.mu.Unlock()
			continue
		}
		ctx, stop := context.WithCancel(batch)
		w.source.active = &sourceRead{job.project, job.rule.Revision, stop}
		w.mu.Unlock()
		q := sourceEvidence(failed[job.id], r.Error)
		d := SourceDiagnosis{ID: rand.Text(), At: time.Now().UnixMilli(), Manual: manual, Fact: q.fact, Summary: q.skip, Advice: q.advice, Versions: []SourceVersion{}, Hits: []SourceHit{}}
		if q.skip == "" && batch.Err() != nil {
			d.Summary = "本批次检索超时，定位信息不足。请单独重新排查。"
		} else if q.skip == "" {
			var group []sourceScan
			for _, f := range job.rule.Folders {
				if ctx.Err() != nil {
					break
				}
				scan, ok := scans[f.Identity]
				if !ok {
					scan = sourceScan{folder: f, version: f.inspect(ctx)}
					if scan.version.State == "可用" && ctx.Err() == nil {
						w.mu.Lock()
						previous := w.source.indexes[f.Identity]
						w.mu.Unlock()
						var err error
						scan.index, err = sourceIndexFolder(ctx, f, previous, budget)
						if err != nil {
							scan.version.State = "无法读取"
						} else {
							indexes[f.Identity] = scan.index
						}
					}
					scans[f.Identity] = scan
				}
				scan.folder = f
				scan.version.Alias = f.Alias
				group = append(group, scan)
				d.Versions = append(d.Versions, scan.version)
			}
			// Data rows often have identical evidence. Reuse only rankings from
			// the same grant and batch, never a previous execution or a recheck.
			key := fmt.Sprintf("%s %s %s %#v %#v", job.rule.Revision, q.method, q.status, q.terms, q.trace)
			m, ok := cache[key]
			if !ok {
				m.hits, m.partial = q.search(ctx, group)
				if !m.partial && ctx.Err() == nil {
					cache[key] = m
				}
			}
			d.Hits = m.hits
			d.Summary = "定位信息不足，未找到可靠的源码关联。"
			if len(d.Hits) > 0 {
				d.Summary = fmt.Sprintf("找到 %d 处相关源码，请优先核对%s中的关联位置。", len(d.Hits), d.Hits[0].Alias)
			}
			if ctx.Err() != nil {
				d.Summary += " 检索超时，结果可能不完整。"
			} else if m.partial {
				d.Summary += " 部分目录不可用或达到检索上限，结果可能不完整。"
			}
		}
		stop()
		records[job.id] = d
	}
	w.mu.Lock()
	w.source.indexes = indexes
	w.refreshSourceAccess()
	w.mu.Unlock()
	if parent.Err() != nil || len(records) == 0 {
		return errors.New("排查已取消或关联目录已更改，请重新排查")
	}
	return w.updateSource(r.ID, func(h *sourceHistory, s Workspace) error {
		written := false
		for _, job := range work {
			d, ok := records[job.id]
			if !ok || s.sourceRule(job.project).Revision != job.rule.Revision {
				continue
			}
			h.Cases[job.id] = append(h.Cases[job.id], d)
			written = true
		}
		if !written {
			return errSourceChanged
		}
		return nil
	})
}

// Report rewrites (video cleanup, an AI conclusion, or another case finishing)
// share a lock. Re-read both inputs so no update can resurrect deleted media.
func (w *Workbench) updateSource(id string, update func(*sourceHistory, Workspace) error) error {
	w.videoMu.Lock()
	defer w.videoMu.Unlock()
	r, err := w.findRun(id)
	if err != nil || !complete(r) {
		return errors.New("原始批次已不可用")
	}
	dir := filepath.Join(w.home, "runs", id)
	h, e := loadSourceHistory(dir, id)
	if e != nil {
		return e
	}
	if err = update(&h, w.Library()); err != nil {
		return err
	}
	if err = writeJSON(filepath.Join(dir, "source-diagnosis.json"), h); err != nil {
		return errors.New("源码排查记录保存失败，请检查磁盘空间和权限")
	}
	w.revision.Add(1)
	if r.Report && makeReport(dir, r) != nil {
		return errors.New("排查结果已保存，本机 HTML 暂未更新")
	}
	return nil
}

type SourceRef struct {
	RunID    string `json:"runID"`
	CaseID   string `json:"caseID"`
	RecordID string `json:"recordID"`
}
type SourceSnippet struct {
	Number int      `json:"number"`
	Alias  string   `json:"alias"`
	Path   string   `json:"path"`
	Line   int      `json:"line"`
	Start  int      `json:"start"`
	Lines  []string `json:"lines"`
}

func (w *Workbench) sourceRecord(ref SourceRef) (CaseResult, SourceDiagnosis, SourceRule, error) {
	r, err := w.sourceDetail(ref.RunID)
	if err != nil {
		return CaseResult{}, SourceDiagnosis{}, SourceRule{}, err
	}
	for _, c := range r.Cases {
		if c.ID != ref.CaseID || c.SourceDetails == nil || !c.SourceDetails.Available {
			continue
		}
		for _, d := range c.SourceDetails.Records {
			if d.ID == ref.RecordID {
				return c, d, w.Library().sourceRule(c.ProjectID), nil
			}
		}
	}
	return CaseResult{}, SourceDiagnosis{}, SourceRule{}, errors.New("没有可用的源码记录，请确认原项目组的关联目录")
}
func sourceSnippet(rule SourceRule, d SourceDiagnosis, number, radius int) (SourceSnippet, error) {
	if number < 1 || number > len(d.Hits) || rule.Mode != "own" {
		return SourceSnippet{}, errSourceChanged
	}
	hit := d.Hits[number-1]
	i := slices.IndexFunc(rule.Folders, func(f SourceFolder) bool { return f.ID == hit.FolderID })
	if i < 0 {
		return SourceSnippet{}, errSourceChanged
	}
	root, err := rule.Folders[i].open()
	if err != nil {
		return SourceSnippet{}, err
	}
	defer root.Close()
	raw, checksum, e := readSource(root, hit.Path)
	if e != nil || checksum != hit.Checksum {
		return SourceSnippet{}, errSourceChanged
	}
	lines := strings.Split(string(raw), "\n")
	if hit.Line < 1 || hit.Line > len(lines) {
		return SourceSnippet{}, errSourceChanged
	}
	start := max(1, hit.Line-radius)
	out := SourceSnippet{number, hit.Alias, hit.Path, hit.Line, start, cleanSourceLines(lines, start-1, min(len(lines), hit.Line+radius))}
	return out, nil
}
func (d *Desktop) SourceContext(ref SourceRef, number int) (SourceSnippet, error) {
	return localCall[SourceSnippet](d.client, "source.context", desktopArgs{SourceRef: ref, Index: number})
}
