package main

import (
	"cmp"
	"errors"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// SearchQuery is shared by the desktop, CLI and MCP. Only the service decides
// which fields may be searched, before matching, counting or paging.
type SearchQuery struct {
	Query     string `json:"query" jsonschema:"搜索词，空格分隔的多个词须同时匹配，可按日期、名称或 ID 搜索"`
	Kind      string `json:"kind,omitempty" jsonschema:"project、case、draft、run，留空查询全部"`
	ProjectID string `json:"projectId,omitempty" jsonschema:"限定到项目组及其子组"`
	Status    string `json:"status,omitempty" jsonschema:"用例运行状态或草稿状态，如 failed、passed、pending、accepted"`
	Offset    int    `json:"offset,omitempty"`
	Limit     int    `json:"limit,omitempty" jsonschema:"每页 1 至 500 条，默认 50"`
}
type SearchHit struct {
	Kind      string `json:"kind"`
	Title     string `json:"title"`
	Field     string `json:"field"`
	Snippet   string `json:"snippet"`
	ProjectID string `json:"projectId,omitempty"`
	Project   string `json:"project,omitempty"`
	CaseID    string `json:"caseId,omitempty"`
	RunID     string `json:"runId,omitempty"`
	DraftID   string `json:"draftId,omitempty"`
	Status    string `json:"status,omitempty"`
	Browser   string `json:"browser,omitempty"`
	Source    string `json:"source,omitempty"`
	At        int64  `json:"at,omitempty"`
	Step      int    `json:"step,omitempty"`
}
type SearchPage struct {
	Hits       []SearchHit `json:"hits"`
	Total      int         `json:"total"`
	NextOffset int         `json:"nextOffset"`
	HasMore    bool        `json:"hasMore"`
}

// Reuse immutable, permission-filtered documents for a workspace revision.
// Active runs always come from a live snapshot. The two audiences must never
// share documents, even for queries which only request counts.
type searchCache struct {
	sync.Mutex
	revision uint64
	docs     map[searchBucket][]searchDocument
}
type searchBucket struct {
	kind  string
	agent bool
	brief bool
}
type searchField struct {
	name, text, folded string
	step               int
}
type searchDocument struct {
	hit    SearchHit
	fields []searchField
}

func (d *searchDocument) add(name, text string) {
	if text != "" {
		d.fields = append(d.fields, searchField{name: name, text: text, folded: strings.ToLower(text)})
	}
}
func (s Workspace) searchProject(id string, agent bool) string {
	var parts []string
	for n := 0; id != "" && n < len(s.Projects); n++ {
		i := s.projectIndex(id)
		if i < 0 || agent && !s.grant(id).Read {
			break
		}
		p := s.Projects[i]
		parts = append(parts, label(p.Name))
		id = p.ParentID
	}
	slices.Reverse(parts)
	return strings.Join(parts, " / ")
}

var searchStates = map[string]string{"pending": "等待中", "running": "运行中", "stopping": "停止中", "passed": "通过", "failed": "失败", "canceled": "已停止", "interrupted": "已中断", "accepted": "已接受", "rejected": "已拒绝"}

func (s Workspace) document(h SearchHit, mode string, agent bool) searchDocument {
	h.Title = label(h.Title)
	h.Project = s.searchProject(h.ProjectID, agent)
	d := searchDocument{hit: h}
	d.add("名称", h.Title)
	d.add("项目组", h.Project)
	d.add("用例 ID", h.CaseID)
	d.add("批次 ID", h.RunID)
	d.add("草稿 ID", h.DraftID)
	d.add("项目 ID", h.ProjectID)
	if h.Status != "" {
		status := searchStates[h.Status]
		if h.Kind == "draft" && h.Status == "pending" {
			status = "待审核"
		}
		d.add("状态", status+" "+h.Status)
	}
	if mode != "" {
		kind := map[string]string{"ai": "AI 操作 中文步骤", "script": "脚本", "smoke": "浏览器自检", "api": "接口测试 HTTP"}[mode]
		if mode == "script" && h.Kind == "run" && h.Browser != "ego" {
			kind = "Playwright 脚本"
		}
		d.add("模式", strings.TrimSpace(mode+" "+kind))
	}
	if h.Browser != "" {
		d.add("浏览器", h.Browser+" "+map[string]string{"headless": "无头 Chromium", "headed": "可视化 Chromium", "ego": "ego lite"}[h.Browser])
	}
	if h.Source != "" {
		d.add("来源", h.Source+" "+map[string]string{"desktop": "桌面端", "trial": "提示词试跑"}[h.Source])
	}
	if h.At > 0 {
		local := time.UnixMilli(h.At)
		d.add("时间", local.Format("2006-01-02 15:04:05"))
		d.add("日期", local.Format("01/02"))
	}
	return d
}
func (s Workspace) caseDocument(c TestCase, draft *Draft, agent bool) searchDocument {
	h := SearchHit{Kind: "case", Title: c.Name, CaseID: c.ID, ProjectID: c.ProjectID}
	if draft != nil {
		h.Kind = "draft"
		h.DraftID = draft.ID
		h.Source = draft.Source
		h.Status = draft.Status
		h.At = draft.Created
	}
	d := s.document(h, c.Mode, agent)
	// list_drafts exposes metadata only.
	if agent && draft != nil {
		return d
	}
	if !agent {
		d.add("标签", mask(c.Tags))
		d.add("负责人", mask(c.Owner))
		d.add("优先级", c.Priority)
	}
	if c.Mode == "api" && c.API != nil && !agent {
		d.add("方法", c.API.Method)
		d.add("请求地址", apiSafeURL(c.URL))
		return d
	}
	info := caseInfo(c, true)
	for _, pair := range [][2]string{{"url", "网址"}, {"steps", "操作"}, {"expected", "预期"}, {"yaml", "YAML"}, {"script", "Playwright"}, {"egoScript", "ego lite"}} {
		if value, ok := info[pair[0]].(string); ok {
			d.add(pair[1], value)
		}
	}
	if !agent {
		// An inactive tab may contain a script the user wants to revisit.
		if c.Mode != "ai" {
			d.add("操作", mask(c.Steps))
			d.add("预期", mask(c.Expected))
		}
		if c.Mode != "yaml" {
			d.add("YAML", mask(c.YAML))
		}
		if c.Mode != "script" {
			d.add("Playwright", mask(c.Script))
			d.add("ego lite", mask(c.EgoScript))
		}
	}
	return d
}
func (s Workspace) runDocuments(runs []Run, agent, brief bool) []searchDocument {
	var docs []searchDocument
	for _, r := range runs {
		if agent && !s.canRead(r) {
			continue
		}
		for _, c := range r.Cases {
			h := SearchHit{Kind: "run", Title: c.Name, ProjectID: c.ProjectID, CaseID: c.ID, RunID: r.ID, At: r.Started, Status: c.Status, Source: r.Source, Browser: r.Browser}
			// Pre-project histories had no project snapshot. Group those in the
			// desktop by the surviving case only. Never infer Agent access from it.
			if !agent && !r.Smoke && c.ProjectID == "" && c.Version == "" {
				if current, ok := s.caseByID(c.ID); ok {
					h.ProjectID = current.ProjectID
				}
			}
			if h.Source == "" {
				h.Source = "desktop"
			}
			if h.Browser == "" {
				h.Browser = "headed"
				if r.Headless {
					h.Browser = "headless"
				}
			}
			if brief {
				// Empty searches need no field index. Defer failure excerpts until
				// after filtering and paging, even for very long step logs.
				h.Title = label(h.Title)
				h.Project = s.searchProject(h.ProjectID, agent)
				h.Field, h.Snippet = "批次 ID", h.RunID
				docs = append(docs, searchDocument{hit: h})
				continue
			}
			d := s.document(h, c.Mode, agent)
			if !agent {
				if c.API != nil {
					d.add("方法", c.API.Method)
					d.add("请求地址", c.API.URL)
					d.add("状态码", strconv.Itoa(c.API.Status))
				}
				d.add("标签", mask(c.Tags))
				d.add("负责人", mask(c.Owner))
				d.add("优先级", c.Priority)
				d.add("套件", label(r.SuiteName))
				d.add("环境", label(r.EnvironmentName))
				d.add("实际站点", c.Origin)
				d.add("模型", label(r.Model))
				d.add("失败原因", mask(c.Error))
				d.add("批次错误", mask(r.Error))
				if r.Report {
					d.add("附件", "测试报告")
				}
				if r.Replay {
					d.add("附件", "Midscene 回放")
				}
				if c.Video != "" {
					d.add("附件", "连续录屏 视频")
				}
				if c.Screenshot {
					d.add("附件", "截图")
				}
				if c.Generated {
					d.add("附件", "生成脚本")
				}
			}
			reason, _ := classify(c, r.Error)
			d.add("失败分类", reason)
			for i, step := range c.Steps {
				text := step.Text
				if agent {
					text = safeStep(text)
				} else {
					text = mask(text)
				}
				if text != "" {
					d.add("步骤", text)
					d.fields[len(d.fields)-1].step = i + 1
				}
			}
			docs = append(docs, d)
		}
	}
	return docs
}
func (w *Workbench) searchDocuments(s Workspace, revision uint64, bucket searchBucket) ([]searchDocument, error) {
	cache := &w.searchIndex
	cache.Lock()
	defer cache.Unlock()
	if cache.revision < revision || cache.docs == nil {
		cache.docs = make(map[searchBucket][]searchDocument)
		cache.revision = revision
	}
	if docs, ok := cache.docs[bucket]; ok && cache.revision == revision {
		return docs, nil
	}
	var docs []searchDocument
	agent := bucket.agent
	switch bucket.kind {
	case "run":
		if bucket.brief {
			rows, err := w.summaries()
			if err != nil {
				return nil, errors.New("无法读取运行历史")
			}
			docs = s.runDocuments(rows, agent, true)
			break
		}
		if err := w.walkHistory(false, func(row Run) {
			docs = append(docs, s.runDocuments([]Run{row}, agent, false)...)
		}); err != nil {
			return nil, errors.New("无法读取运行历史")
		}
		slices.SortStableFunc(docs, func(a, b searchDocument) int {
			return cmp.Or(cmp.Compare(b.hit.At, a.hit.At), cmp.Compare(b.hit.RunID, a.hit.RunID))
		})
	case "project":
		for _, p := range s.Projects {
			if !agent || s.grant(p.ID).Read {
				docs = append(docs, s.document(SearchHit{Kind: "project", Title: p.Name, ProjectID: p.ID}, "", agent))
			}
		}
	case "case":
		for _, c := range s.Cases {
			if !agent || c.Mode != "api" && s.grant(c.ProjectID).Read {
				docs = append(docs, s.caseDocument(c, nil, agent))
			}
		}
	case "draft":
		for i, d := range s.Drafts {
			if !agent || s.canReadDraft(d) {
				docs = append(docs, s.caseDocument(d.Case, &s.Drafts[i], agent))
			}
		}
	}
	if cache.revision == revision {
		cache.docs[bucket] = docs
	}
	return docs, nil
}

// Keep the matched word in view even when it is deep inside a multiline script.
func snippet(field searchField, index int) string {
	start := max(0, utf8.RuneCountInString(field.folded[:max(0, index)])-25)
	text := field.text
	for range start {
		_, size := utf8.DecodeRuneInString(text)
		text = text[size:]
	}
	prefix := ""
	if start > 0 {
		prefix = "…"
	}
	count := 0
	for i := range text {
		if count == 120 {
			text = text[:i] + "…"
			break
		}
		count++
	}
	return prefix + strings.Join(strings.Fields(text), " ")
}

type searchMatch struct {
	doc              *searchDocument
	field, at, score int
}

func (d *searchDocument) match(words []string) (searchMatch, bool) {
	best, at, score := 0, 0, 0
	for _, word := range words {
		found := false
		for i, f := range d.fields {
			pos := strings.Index(f.folded, word)
			if pos < 0 {
				continue
			}
			if pos == 0 && len(f.folded) == len(word) && (i == 0 || strings.HasSuffix(f.name, " ID")) {
				score += 4
			} else if i == 0 {
				score += 2
			}
			if i > best {
				best = i
				at = pos
			}
			found = true
			break
		}
		if !found {
			return searchMatch{}, false
		}
	}
	return searchMatch{doc: d, field: best, at: at, score: score}, true
}

// Only materialize snippets for the requested page. Browsing an empty query
// should not allocate excerpts for the entire history.
func (m searchMatch) result() SearchHit {
	h := m.doc.hit
	best := m.field
	if best == 0 {
		for i, f := range m.doc.fields {
			if f.name == "批次 ID" {
				best = i
			}
			if f.name == "网址" || f.name == "失败原因" || f.name == "失败分类" {
				best = i
				break
			}
		}
	}
	if best > 0 {
		f := m.doc.fields[best]
		h.Field = f.name
		h.Step = f.step
		h.Snippet = snippet(f, m.at)
	}
	return h
}

// Capture the workspace and live IDs before reading the completed index.
// A run may finish during a disk read. The snapshot wins for this query.
func (w *Workbench) searchSnapshot(withRuns bool) (Workspace, uint64, []Run) {
	w.mu.Lock()
	defer w.mu.Unlock()
	var live []Run
	if withRuns {
		w.runMu.Lock()
		defer w.runMu.Unlock()
		for i := len(w.tasks) - 1; i >= 0; i-- {
			live = append(live, w.tasks[i].run.snapshot())
		}
	}
	return w.state, w.revision.Load(), live
}

func (w *Workbench) search(q SearchQuery, agent bool) (SearchPage, error) {
	s, revision, live := w.searchSnapshot(q.Kind == "" || q.Kind == "run")
	return w.searchIn(q, agent, s, revision, live)
}

func (w *Workbench) searchIn(q SearchQuery, agent bool, s Workspace, revision uint64, live []Run) (SearchPage, error) {
	var page SearchPage
	words := strings.Fields(strings.ToLower(q.Query))
	if len(q.Query) > 1024 || len(words) > 32 {
		return page, errors.New("请缩短搜索内容，最多 32 个关键词、1024 字节")
	}
	if !slices.Contains([]string{"", "project", "case", "draft", "run"}, q.Kind) {
		return page, errors.New("搜索类型应为 project、case、draft 或 run")
	}
	if q.Status != "" && searchStates[q.Status] == "" {
		return page, errors.New("无效的搜索状态")
	}
	if q.Limit < 0 || q.Limit > 500 || q.Offset < 0 {
		return page, errors.New("搜索分页参数无效")
	}
	if q.Limit == 0 {
		q.Limit = 50
	}
	if agent && (!s.Agent.Enabled || q.ProjectID != "" && !s.grant(q.ProjectID).Read) {
		return page, denied("项目查询授权")
	}
	var found []searchMatch
	active := make(map[string]bool, len(live))
	for _, r := range live {
		active[r.ID] = true
	}
	add := func(d *searchDocument) {
		h := d.hit
		if q.Status != "" && h.Status != q.Status || !s.within(h.ProjectID, q.ProjectID) {
			return
		}
		if m, ok := d.match(words); ok {
			found = append(found, m)
		}
	}
	if q.Kind == "" || q.Kind == "run" {
		now := s.runDocuments(live, agent, false)
		for i := range now {
			add(&now[i])
		}
	}
	for _, kind := range []string{"run", "project", "case", "draft"} {
		if q.Kind != "" && q.Kind != kind {
			continue
		}
		docs, err := w.searchDocuments(s, revision, searchBucket{kind: kind, agent: agent, brief: kind == "run" && len(words) == 0})
		if err != nil {
			return page, err
		}
		for i := range docs {
			if !active[docs[i].hit.RunID] {
				add(&docs[i])
			}
		}
	}
	slices.SortStableFunc(found, func(a, b searchMatch) int {
		return cmp.Or(cmp.Compare(b.score, a.score), cmp.Compare(b.doc.hit.At, a.doc.hit.At))
	})
	page.Total = len(found)
	start := min(q.Offset, page.Total)
	page.NextOffset = min(start+q.Limit, page.Total)
	page.HasMore = page.NextOffset < page.Total
	page.Hits = make([]SearchHit, 0, page.NextOffset-start)
	for _, m := range found[start:page.NextOffset] {
		page.Hits = append(page.Hits, m.result())
	}
	if len(words) == 0 {
		// Only hydrate failures on this page. Read each distinct report once
		// and apply the same whole-batch permission check as keyword search.
		failures := map[string][]int{}
		for i, h := range page.Hits {
			if h.Kind == "run" && !active[h.RunID] && h.Status == "failed" {
				failures[h.RunID] = append(failures[h.RunID], i)
			}
		}
		for id, positions := range failures {
			r, err := w.findRun(id)
			if err != nil || agent && !s.canRead(r) {
				continue
			}
			for _, i := range positions {
				h := &page.Hits[i]
				for _, c := range r.Cases {
					if c.ID != h.CaseID {
						continue
					}
					if !agent && c.Error != "" {
						h.Field, h.Snippet = "失败原因", snippet(searchField{text: mask(c.Error)}, 0)
					} else if reason, _ := classify(c, r.Error); reason != "" {
						h.Field, h.Snippet = "失败分类", reason
					}
					break
				}
			}
		}
	}
	return page, nil
}
