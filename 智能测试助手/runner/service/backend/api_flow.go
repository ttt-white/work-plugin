package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// A browser observation deliberately cannot contain headers, query values,
// request bodies, response bodies or an independently chosen destination.
type ObservedCall struct {
	Origin  string   `json:"origin,omitempty"`
	Method  string   `json:"method"`
	Path    string   `json:"path"`
	Query   []string `json:"query"`
	Body    bool     `json:"body"`
	At      int64    `json:"at"`
	Step    int      `json:"step"`
	Status  int      `json:"status"`
	Elapsed int64    `json:"elapsed"`
	Failed  bool     `json:"failed"`
}
type APIFlowCapture struct {
	Unavailable bool           `json:"unavailable,omitempty"`
	Version     string         `json:"version"`
	Count       int            `json:"count"`
	Truncated   bool           `json:"truncated"`
	Calls       []ObservedCall `json:"calls,omitempty"`
}
type APIFlowRef struct {
	CaseID string `json:"caseID"`
	RowID  string `json:"rowID"`
	RunID  string `json:"runID"`
}
type APIFlowSource struct {
	Browser       string     `json:"browser,omitempty"`
	EnvironmentID string     `json:"environmentID,omitempty"`
	ResultID      string     `json:"resultID,omitempty"`
	Unavailable   bool       `json:"unavailable,omitempty"`
	Ref           APIFlowRef `json:"ref"`
	Name          string     `json:"name"`
	Origin        string     `json:"origin"`
	Started       int64      `json:"started"`
	Environment   string     `json:"environment"`
	Status        string     `json:"status"`
	Count         int        `json:"count"`
	Truncated     bool       `json:"truncated"`
	Changed       bool       `json:"changed"`
}
type APIFlowLink struct {
	SourceStatus string     `json:"sourceStatus,omitempty"`
	Ref          APIFlowRef `json:"ref"`
	Position     int        `json:"position"`
}
type APIFlowStep struct {
	Action   string       `json:"action,omitempty"`
	Call     ObservedCall `json:"call"`
	Request  APIRequest   `json:"request"`
	Disabled bool         `json:"disabled"`
}
type APIFlow struct {
	Suggestions []FlowSuggestion `json:"suggestions,omitempty"`
	Ref         APIFlowRef       `json:"ref"`
	Version     string           `json:"version"`
	Steps       []APIFlowStep    `json:"steps"`
}

var observedPath = regexp.MustCompile(`^/(?:[A-Za-z][A-Za-z_-]{0,31}|v[0-9]{1,3}|\{param[0-9]+\}|/)*$`)
var observedQuery = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_.\[\]-]{0,47}$`)
var observedSensitive = regexp.MustCompile(`(?i)auth|log[-_]?in|logout|sign[-_]?(in|out|up)|register|passwd|password|session|token|secret|cookie|csrf|xsrf|credential|api[-_]?key|captcha|sso|otp|signature`)

func (call ObservedCall) valid() bool {
	if !slices.Contains(apiMethods, call.Method) || len(call.Path) > 1024 || strings.HasPrefix(call.Path, "//") || !observedPath.MatchString(call.Path) || observedSensitive.MatchString(call.Path) || len(call.Query) > 64 || call.Status < 0 || call.Status > 599 || call.Elapsed < 0 {
		return false
	}
	for _, k := range call.Query {
		if !observedQuery.MatchString(k) || observedSensitive.MatchString(k) {
			return false
		}
	}
	return true
}

// The temporary file exists only until the browser worker exits. Record the
// closest started step, without copying step text or page values into a flow.
func readAPICapture(dir string, index int, c CaseResult, version string, sites []string) *APIFlowCapture {
	path := filepath.Join(dir, fmt.Sprintf("flow-%d.json", index))
	defer os.Remove(path)
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > 2<<20 || version == "" {
		return nil
	}
	data, err := os.ReadFile(path)
	var out APIFlowCapture
	if err != nil || json.Unmarshal(data, &out) != nil || len(out.Calls) > 200 {
		return nil
	}
	out.Version = version
	out.Count = len(out.Calls)
	for i := range out.Calls {
		call := &out.Calls[i]
		if !call.valid() || call.Origin != "" && !slices.Contains(sites, call.Origin) {
			return nil
		}
		call.Step = 0
		for j, step := range c.Steps {
			if step.At <= call.At {
				call.Step = j + 1
			}
		}
	}
	return &out
}

func (s Workspace) flowVersion(c TestCase, browser string) string {
	row, err := s.expandShared(c, browser)
	if err != nil || row.Mode == "api" {
		return ""
	}
	row.Name = "" // Renaming a case does not change the sequence of actions.
	if sites := s.additionalSites(c.ID); len(sites) > 0 {
		return digest([]any{row, sites})[:16]
	}
	return caseVersion(row)
}

// Consider the current data set in its current order. A single-row retry must
// preserve the other rows without bringing a deleted row back.
func (s Workspace) flowSources(rows []Run) []APIFlowSource {
	latest := map[string]APIFlowSource{}
	cases := map[string]TestCase{}
	for _, c := range s.Cases {
		if c.Mode != "api" {
			cases[c.ID] = c
		}
	}
	versions := map[[2]string]string{}
	for _, r := range rows {
		if r.Smoke || r.Browser == "api" || agentSource(r.Source) || !complete(r) {
			continue
		}
		for _, c := range r.Cases {
			source, ok := cases[c.subject()]
			if !ok || c.Capture == nil {
				continue
			}
			rowID := dataIdentity(c)
			if _, seen := latest[rowID]; seen {
				continue
			}
			key := [2]string{source.ID, r.Browser}
			if _, ok := versions[key]; !ok {
				versions[key] = s.flowVersion(source, r.Browser)
			}
			latest[rowID] = APIFlowSource{
				Ref: APIFlowRef{source.ID, c.ID, r.ID}, Name: source.Name, Origin: c.Origin,
				Started: r.Started, Browser: r.Browser, EnvironmentID: r.EnvironmentID, Environment: r.EnvironmentName,
				Status: c.Status, Count: c.Capture.Count, Truncated: c.Capture.Truncated,
				Unavailable: c.Capture.Unavailable, Changed: versions[key] != c.Capture.Version,
			}
		}
	}
	out := []APIFlowSource{}
	for _, c := range s.Cases {
		if c.Mode == "api" {
			continue
		}
		data, _ := dataRows(c.Data)
		if len(data) == 0 {
			if item, ok := latest[c.ID]; ok {
				out = append(out, item)
			}
			continue
		}
		seen := map[string]int{}
		for i, values := range data {
			id := dataRowID(c.ID, values, seen)
			item, ok := latest[id]
			if !ok {
				item.Ref = APIFlowRef{CaseID: c.ID, RowID: id}
			}
			item.Name = fmt.Sprintf("%s · 数据 %d", c.Name, i+1)
			out = append(out, item)
		}
	}
	return out
}

// Suites keep source IDs. Resolve every data row at preview and confirmation
// so a partially generated suite cannot silently run a subset.
func (w *Workbench) suiteFlows(s Workspace, suite Suite) ([]APIFlowRef, error) {
	rows, err := w.summaries()
	if err != nil {
		return nil, err
	}
	groups := map[string][]APIFlowSource{}
	for _, item := range s.flowSources(rows) {
		groups[item.Ref.CaseID] = append(groups[item.Ref.CaseID], item)
	}
	var refs []APIFlowRef
	for _, id := range suite.CaseIDs {
		row, ok := s.caseByID(id)
		if !ok || row.Mode == "api" {
			return nil, errors.New("动线来源用例已失效，请检查套件清单")
		}
		if len(groups[id]) == 0 {
			return nil, fmt.Errorf("%s · 请先运行来源用例生成调用动线", row.Name)
		}
		for _, item := range groups[id] {
			if item.Ref.RunID == "" || item.Changed || item.Truncated || item.Unavailable || item.Count == 0 {
				return nil, fmt.Errorf("%s · 动线缺失、无可用调用或已过期，请检查站点范围并重新运行来源用例", item.Name)
			}
			refs = append(refs, item.Ref)
		}
	}
	if len(refs) == 0 {
		return nil, errors.New("请选择动线来源用例")
	}
	return refs, nil
}

func (call ObservedCall) template() APIRequest {
	status := "2xx"
	if call.Status >= 200 && call.Status < 300 {
		status = strconv.Itoa(call.Status)
	}
	request := APIRequest{Method: call.Method, Auth: "none", TimeoutMS: defaultAPITimeout, BodyRequired: call.Body, Params: []APIParam{}, Assertions: []APIAssertion{{Kind: "status", Value: status}}}
	for _, match := range apiPlaceholder.FindAllStringSubmatch(call.Path, -1) {
		request.Params = append(request.Params, APIParam{In: "path", Name: match[1], Required: true})
	}
	for _, k := range call.Query {
		request.Params = append(request.Params, APIParam{In: "query", Name: k, Required: true})
	}
	return request
}

// Store reviewed inputs separately from both the E2E case and its immutable
// evidence. Stable ordered shapes reuse edits. A changed route, data row,
// project or destination never inherits inputs from a different flow.
type flowEdit struct {
	Request  APIRequest `json:"request"`
	Disabled bool       `json:"disabled"`
}
type resolvedFlow struct {
	APIFlow
	source                     TestCase
	origin, path, sourceStatus string
}

func (f resolvedFlow) row(i int) TestCase {
	step := f.Steps[i]
	origin := f.origin
	if step.Call.Origin != "" {
		origin = step.Call.Origin
	}
	return TestCase{ID: "flow-" + digest([]any{f.Ref.RowID, i, step.Call.Method, step.Call.Path})[:24], Name: fmt.Sprintf("%s · 调用 %d · %s", f.source.Name, i+1, step.Call.Path), ProjectID: f.source.ProjectID, Mode: "api", URL: origin + step.Call.Path, API: &step.Request}
}
func (w *Workbench) resolveFlow(s Workspace, ref APIFlowRef, r Run) (resolvedFlow, error) {
	f := resolvedFlow{APIFlow: APIFlow{Ref: ref, Steps: []APIFlowStep{}}}
	source, ok := s.caseByID(ref.CaseID)
	if !ok || source.Mode == "api" || agentSource(r.Source) || r.Smoke || r.Browser == "api" || r.ID != ref.RunID || !complete(r) {
		return f, errors.New("找不到来源用例或已完成的端到端批次")
	}
	pos := slices.IndexFunc(r.Cases, func(c CaseResult) bool { return c.ID == ref.RowID && c.subject() == source.ID })
	if pos < 0 || r.Cases[pos].Capture == nil {
		return f, errors.New("本次运行没有可用的调用记录")
	}
	c := r.Cases[pos]
	origin, err := siteOrigin(c.Origin)
	if err != nil {
		return f, err
	}
	f.origin = origin
	f.sourceStatus = c.Status
	f.source = source
	if c.BaseID != "" {
		f.source.Name = c.Name
	}
	shape := []any{ref.RowID, source.ProjectID, origin}
	for _, call := range c.Capture.Calls {
		if !call.valid() {
			return f, errors.New("调用记录格式不正确，请重新运行来源用例")
		}
		if call.Origin != "" {
			if actual, e := siteOrigin(call.Origin); e != nil || actual != call.Origin {
				return f, errors.New("无效的调用站点")
			}
			shape = append(shape, call.Origin)
		}
		shape = append(shape, []any{call.Method, call.Path, call.Query, call.Body})
		action := ""
		if call.Step > 0 && call.Step <= len(c.Steps) {
			action = label(c.Steps[call.Step-1].Text)
			if strings.HasPrefix(action, "打开 ") || strings.HasPrefix(action, "使用独立待办列表打开 ") {
				action = "打开页面"
			}
		}
		f.Steps = append(f.Steps, APIFlowStep{Action: action, Call: call, Request: call.template()})
	}
	f.path = filepath.Join(w.home, "api-flows", digest(ref.CaseID), digest(shape)+".json")
	data, err := os.ReadFile(f.path)
	if !errors.Is(err, os.ErrNotExist) {
		var edits []flowEdit
		if err != nil || json.Unmarshal(data, &edits) != nil || len(edits) != len(f.Steps) {
			return f, errors.New("无法读取已保存的动线配置")
		}
		for i, e := range edits {
			f.Steps[i].Request = e.Request
			f.Steps[i].Disabled = e.Disabled
		}
	}
	f.Version = digest([]any{ref, source.ProjectID, f.Steps})
	return f, nil
}
func (w *Workbench) apiFlow(ref APIFlowRef) (APIFlow, error) {
	r, err := w.findRun(ref.RunID)
	if err != nil {
		return APIFlow{}, err
	}
	s := w.Library()
	f, err := w.resolveFlow(s, ref, r)
	if err == nil && s.currentCapture(f, r) {
		f.Suggestions = w.suggestFlow(s, f, r.Started)
	}
	return f.APIFlow, err
}
func (f resolvedFlow) validateStep(i int) error {
	step := f.Steps[i]
	if step.Request.Method != step.Call.Method || step.Request.BodyRequired != step.Call.Body {
		return errors.New("请保留原始请求方法和请求体要求")
	}
	required := map[[2]string]int{}
	for _, p := range step.Request.Params {
		if p.Required && !p.Disabled {
			required[[2]string{p.In, p.Name}]++
		}
	}
	for _, p := range step.Call.template().Params {
		key := [2]string{p.In, p.Name}
		if required[key] == 0 {
			return fmt.Errorf("请保留原始参数 %s", p.Name)
		}
		required[key]--
	}
	_, err := f.row(i).prepareAPI(false)
	return err
}
func (s Workspace) currentCapture(f resolvedFlow, r Run) bool {
	for _, c := range r.Cases {
		if c.ID == f.Ref.RowID && c.Capture != nil {
			for _, step := range f.Steps {
				if step.Call.Origin != "" && !slices.Contains(s.additionalSites(f.Ref.CaseID), step.Call.Origin) {
					return false
				}
			}
			return c.Capture.Version == s.flowVersion(f.source, r.Browser) && !c.Capture.Truncated && !c.Capture.Unavailable && c.Capture.Count == len(f.Steps)
		}
	}
	return false
}

// A new generation, even one with no usable observations, supersedes the
// previous one. An explicit failed-call retry stays bound to its own evidence.
func (w *Workbench) checkLatestFlows(s Workspace, refs []APIFlowRef) error {
	rows, err := w.summaries()
	if err != nil {
		return err
	}
	latest := map[string]APIFlowRef{}
	for _, item := range s.flowSources(rows) {
		latest[item.Ref.RowID] = item.Ref
	}
	for _, ref := range refs {
		if ref.RunID == "" || latest[ref.RowID] != ref {
			return fmt.Errorf("%w，来源记录已更新，请重新打开调用动线", errConflict)
		}
	}
	return nil
}
func (w *Workbench) checkFlowDebug(s Workspace, link APIFlowLink, row TestCase) error {
	if err := w.checkLatestFlows(s, []APIFlowRef{link.Ref}); err != nil {
		return err
	}
	r, err := w.findRun(link.Ref.RunID)
	if err != nil {
		return err
	}
	f, err := w.resolveFlow(s, link.Ref, r)
	if err != nil {
		return err
	}
	idx := link.Position - 1
	if !s.currentCapture(f, r) || idx < 0 || idx >= len(f.Steps) || row.API == nil || row.Mode != "api" {
		return errors.New("调用已失效，请重新生成动线")
	}
	expected := f.row(idx)
	if row.URL != expected.URL || row.ProjectID != expected.ProjectID {
		return errors.New("调试目标与原始调用不匹配")
	}
	f.Steps[idx].Request = *row.API
	return f.validateStep(idx)
}
func (w *Workbench) saveAPIFlow(in APIFlow) (APIFlow, error) {
	r, err := w.findRun(in.Ref.RunID)
	if err != nil {
		return APIFlow{}, err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if err = w.checkLatestFlows(w.state, []APIFlowRef{in.Ref}); err != nil {
		return APIFlow{}, err
	}
	f, err := w.resolveFlow(w.state, in.Ref, r)
	if err != nil {
		return APIFlow{}, err
	}
	if f.Version != in.Version || len(f.Steps) != len(in.Steps) || !w.state.currentCapture(f, r) {
		return APIFlow{}, fmt.Errorf("%w，动线配置已更新，请重新打开", errConflict)
	}
	edits := make([]flowEdit, len(f.Steps))
	for i, step := range in.Steps {
		f.Steps[i].Request = step.Request
		f.Steps[i].Disabled = step.Disabled
		if err := f.validateStep(i); err != nil {
			return APIFlow{}, fmt.Errorf("调用 %d · %w", i+1, err)
		}
		edits[i] = flowEdit{step.Request, step.Disabled}
	}
	data, err := json.Marshal(edits)
	if err != nil || len(data) > 8<<20 {
		return APIFlow{}, errors.New("每条动线配置上限为 8 MB")
	}
	if err = os.MkdirAll(filepath.Dir(f.path), 0700); err == nil {
		err = writeAtomic(f.path, data)
	}
	if err != nil {
		return APIFlow{}, errors.New("无法保存动线配置，请检查工作区权限和磁盘空间")
	}
	w.generation++
	w.revision.Add(1)
	f.Version = digest([]any{f.Ref, f.source.ProjectID, f.Steps})
	return f.APIFlow, nil
}

// The UI supplies references, never executable URLs or replacement scripts.
// Resolve again on confirmation, then use the same environment, authentication,
// preview fingerprint and HTTP validation as independent API tests.
func (w *Workbench) planFlows(s Workspace, opts *launchOptions) (map[string]*APIFlowLink, error) {
	if opts.Source != "desktop" || opts.Mode != "" || opts.Smoke || opts.Files != nil || len(opts.IDs) != 0 {
		return nil, errors.New("调用动线仅可在桌面端单独运行")
	}
	if opts.ParentID == "" && opts.SuiteID == "" {
		if err := w.checkLatestFlows(s, opts.FlowRefs); err != nil {
			return nil, err
		}
	}
	links := map[string]*APIFlowLink{}
	runs := map[string]Run{}
	seen := map[string]bool{}
	for _, ref := range opts.FlowRefs {
		if seen[ref.RowID] {
			return nil, errors.New("同一数据行的动线不能重复运行")
		}
		seen[ref.RowID] = true
		r, ok := runs[ref.RunID]
		if !ok {
			var err error
			r, err = w.findRun(ref.RunID)
			if err != nil {
				return nil, err
			}
			runs[ref.RunID] = r
		}
		f, err := w.resolveFlow(s, ref, r)
		if err != nil {
			return nil, err
		}
		if !s.currentCapture(f, r) {
			return nil, fmt.Errorf("%s · 来源已变更或调用记录不完整，请重新运行端到端用例", f.source.Name)
		}
		before := len(opts.Files)
		vars := map[string]any{}
		for i, step := range f.Steps {
			if step.Disabled {
				continue
			}
			row := f.row(i)
			if opts.ParentID != "" {
				prior, ok := opts.RetryCases[row.ID]
				if !ok {
					continue
				}
				if prior.Flow == nil || prior.Flow.Ref != ref || prior.Flow.Position != i+1 {
					return nil, errConflict
				}
			}
			if err = f.validateStep(i); err != nil {
				return nil, fmt.Errorf("%s · %w", row.Name, err)
			}
			if _, e := bindAPI(row, "flow", vars); e != nil {
				return nil, fmt.Errorf("%s · %w", row.Name, e)
			}
			for _, x := range row.API.Extracts {
				if _, exists := vars[x.Name]; exists {
					return nil, fmt.Errorf("%s · 变量 %s 重复", row.Name, x.Name)
				}
				vars[x.Name] = flowValue{"preview", loginSite(row.URL)}
			}
			links[row.ID] = &APIFlowLink{Ref: ref, Position: i + 1, SourceStatus: f.sourceStatus}
			opts.Files = append(opts.Files, row)
			opts.IDs = append(opts.IDs, row.ID)
		}
		if len(opts.Files) == before {
			return nil, fmt.Errorf("%s · 没有可运行的调用，请检查动线中启用的请求", f.source.Name)
		}
	}
	opts.Workers = min(opts.Workers, len(opts.FlowRefs))
	return links, nil
}
