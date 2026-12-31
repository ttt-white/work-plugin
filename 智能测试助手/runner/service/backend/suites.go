package main

import (
	"crypto/rand"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

// A suite is an ordered list of references. Moving or editing a case never
// changes membership. A missing ID is retained until explicitly removed.
type Suite struct {
	Checks        *PageChecks  `json:"checks,omitempty"`
	Profiles      []RunProfile `json:"profiles,omitempty"`
	Flow          bool         `json:"flow,omitempty"`
	ID            string       `json:"id"`
	Name          string       `json:"name"`
	CaseIDs       []string     `json:"caseIDs"`
	Browser       string       `json:"browser"`
	Workers       int          `json:"workers"`
	EnvironmentID string       `json:"environmentID"`
}

type SiteMapping struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type SiteEnvironment struct {
	ID       string        `json:"id"`
	Name     string        `json:"name"`
	Mappings []SiteMapping `json:"mappings"`
}

func (s Workspace) suite(id string) (Suite, error) {
	for _, row := range s.Suites {
		if row.ID == id {
			return row, nil
		}
	}
	return Suite{}, errors.New("套件已不存在，请刷新后重试")
}
func (s Workspace) environment(id string) (SiteEnvironment, error) {
	if id == "" {
		return SiteEnvironment{}, nil
	}
	for _, row := range s.Environments {
		if row.ID == id {
			return row, nil
		}
	}
	return SiteEnvironment{}, errors.New("环境已不存在，请重新选择")
}
func validBrowser(b string) bool { return b == "headed" || b == "headless" || b == "ego" }
func (w *Workbench) saveSuite(row Suite) (Suite, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	row.Name = strings.TrimSpace(row.Name)
	if row.Name == "" || len(row.CaseIDs) == 0 {
		return Suite{}, errors.New("请填写套件名称并至少选择一条用例")
	}
	if row.Workers < 1 {
		return Suite{}, errors.New("请检查浏览器和并行数")
	}
	if _, err := next.environment(row.EnvironmentID); err != nil {
		return Suite{}, err
	}
	seen := map[string]bool{}
	apiOnly := false
	for i, id := range row.CaseIDs {
		c, ok := next.caseByID(id)
		if !ok {
			return Suite{}, fmt.Errorf("用例 %s 已失效，请移除后保存", id)
		}
		if row.Flow && c.Mode == "api" {
			return Suite{}, errors.New("动线套件只能添加端到端来源用例")
		}
		if i > 0 && (c.Mode == "api") != apiOnly {
			return Suite{}, mixedCasesError
		}
		apiOnly = c.Mode == "api"
		if seen[id] {
			return Suite{}, errors.New("同一套件中不能重复添加用例")
		}
		seen[id] = true
	}
	if apiOnly || row.Flow {
		row.Browser = "api"
	} else if !validBrowser(row.Browser) {
		return Suite{}, errors.New("请检查套件浏览器")
	}
	if err := row.Checks.validate(row.Browser); err != nil {
		return Suite{}, err
	}
	if err := validateProfiles(row.Profiles, row.Browser); err != nil {
		return Suite{}, err
	}
	row.Profiles = slices.Clone(row.Profiles)
	row.CaseIDs = slices.Clone(row.CaseIDs)
	next.Suites = slices.Clone(next.Suites)
	for _, old := range next.Suites {
		if old.ID != row.ID && strings.EqualFold(old.Name, row.Name) {
			return Suite{}, errors.New("套件名称已存在")
		}
	}
	if row.ID == "" {
		row.ID = rand.Text()
		next.Suites = append(next.Suites, row)
	} else {
		i := slices.IndexFunc(next.Suites, func(x Suite) bool { return x.ID == row.ID })
		if i < 0 {
			return Suite{}, errors.New("套件已不存在")
		}
		next.Suites[i] = row
	}
	return row, w.save(next)
}

// Accept an HTTP(S) origin only. A URL containing credentials, path, query
// or fragment must never be silently truncated into an environment rule.
func siteOrigin(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || loginSite(raw) == "" || (u.Path != "" && u.EscapedPath() != "/") || strings.ContainsAny(raw, "?#\\") || strings.HasSuffix(u.Host, ":") {
		return "", errors.New("站点只能包含 HTTP(S) 协议、主机和可选端口")
	}
	if p := u.Port(); p != "" {
		n, e := strconv.Atoi(p)
		if e != nil || n < 1 || n > 65535 || strconv.Itoa(n) != p {
			return "", errors.New("请填写有效的站点端口")
		}
	}
	return loginSite(raw), nil
}
func (w *Workbench) saveEnvironment(row SiteEnvironment) (SiteEnvironment, error) {
	row.Name = strings.TrimSpace(row.Name)
	if row.Name == "" || len(row.Mappings) == 0 {
		return SiteEnvironment{}, errors.New("请填写环境名称和站点映射")
	}
	row.Mappings = slices.Clone(row.Mappings)
	seen := map[string]bool{}
	for i, p := range row.Mappings {
		from, err := siteOrigin(p.From)
		if err != nil {
			return SiteEnvironment{}, fmt.Errorf("第 %d 个原站点 · %w", i+1, err)
		}
		to, err := siteOrigin(p.To)
		if err != nil {
			return SiteEnvironment{}, fmt.Errorf("第 %d 个目标站点 · %w", i+1, err)
		}
		if seen[from] {
			return SiteEnvironment{}, fmt.Errorf("原站点 %s 存在重复映射", from)
		}
		seen[from] = true
		row.Mappings[i] = SiteMapping{From: from, To: to}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	next.Environments = slices.Clone(next.Environments)
	for _, old := range next.Environments {
		if old.ID != row.ID && strings.EqualFold(old.Name, row.Name) {
			return SiteEnvironment{}, errors.New("环境名称已存在")
		}
	}
	if row.ID == "" {
		row.ID = rand.Text()
		next.Environments = append(next.Environments, row)
	} else {
		i := slices.IndexFunc(next.Environments, func(x SiteEnvironment) bool { return x.ID == row.ID })
		if i < 0 {
			return SiteEnvironment{}, errors.New("环境已不存在")
		}
		next.Environments[i] = row
	}
	return row, w.save(next)
}
func (w *Workbench) removePreset(id string, environment bool) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	next := w.state
	if environment {
		for _, suite := range next.Suites {
			if suite.EnvironmentID == id {
				return fmt.Errorf("请先修改套件「%s」的默认环境", suite.Name)
			}
		}
		next.Environments = slices.DeleteFunc(slices.Clone(next.Environments), func(x SiteEnvironment) bool { return x.ID == id })
	} else {
		next.Timed = slices.DeleteFunc(slices.Clone(next.Timed), func(t TimedSuite) bool { return t.SuiteID == id })
		next.Suites = slices.DeleteFunc(slices.Clone(next.Suites), func(x Suite) bool { return x.ID == id })
	}
	return w.save(next)
}

// Use the original escaped suffix verbatim, including empty '?' or '#'.
func replaceOrigin(raw, target string) (string, error) {
	origin, err := siteOrigin(target)
	if err != nil {
		return "", err
	}
	_, authority, ok := strings.Cut(raw, "://")
	if !ok || loginSite(raw) == "" || strings.Contains(raw, "\\") {
		return "", errors.New("入口网址格式有误")
	}
	if i := strings.IndexAny(authority, "/?#"); i >= 0 {
		origin += authority[i:]
	}
	return origin, nil
}

// The desktop resolves saved selections and temporary trials separately.
type LaunchRequest struct {
	Trial   *PromptTrial `json:"trial,omitempty"`
	Flows   []APIFlowRef `json:"flows,omitempty"`
	SuiteID string       `json:"suiteID,omitempty"`
	CaseIDs []string     `json:"caseIDs,omitempty"`
	Browser string       `json:"browser,omitempty"`
	Workers int          `json:"workers,omitempty"`
	// Empty uses the suite default. "original" explicitly opts out of mapping.
	EnvironmentID string   `json:"environmentID,omitempty"`
	KeepOrigins   []string `json:"keepOrigins,omitempty"`
	RetryID       string   `json:"retryID,omitempty"`
	PreviewKey    string   `json:"previewKey,omitempty"`
}
type PreviewCase struct {
	Uploads       []string     `json:"uploads,omitempty"`
	Profile       *RunProfile  `json:"profile,omitempty"`
	Flow          *APIFlowLink `json:"flow,omitempty"`
	UnknownOrigin bool         `json:"unknownOrigin,omitempty"`
	Method        string       `json:"method,omitempty"`
	Write         bool         `json:"write,omitempty"`
	BaseID        string       `json:"baseID,omitempty"`
	ID            string       `json:"id"`
	Name          string       `json:"name"`
	Mode          string       `json:"mode"`
	URL           string       `json:"url"`
	Source        string       `json:"source"`
	Version       string       `json:"version"`
	Login         bool         `json:"login"`
	UsesAI        bool         `json:"usesAI"`
	Changed       bool         `json:"changed"`
	Issue         string       `json:"issue,omitempty"`
}
type RunPreview struct {
	ScreenshotPolicy string `json:"screenshotPolicy"`
	ReplanningLimit   *int64        `json:"replanningLimit,omitempty"`
	Budget            *TokenBudget  `json:"budget,omitempty"`
	BudgetUnavailable bool          `json:"budgetUnavailable,omitempty"`
	MockCount         int           `json:"mockCount,omitempty"`
	Visual            bool          `json:"visual,omitempty"`
	ModelIssue        string        `json:"modelIssue,omitempty"`
	ModelKey          string        `json:"modelKey,omitempty"`
	ModelChanged      bool          `json:"modelChanged,omitempty"`
	Cases             []PreviewCase `json:"cases"`
	Unmapped          []string      `json:"unmapped"`
	Suite             string        `json:"suite"`
	Environment       string        `json:"environment"`
	Browser           string        `json:"browser"`
	Workers           int           `json:"workers"`
	Model             string        `json:"model"`
	PreviousModel     string        `json:"previousModel"`
	PreviewKey        string        `json:"previewKey"`
}

func (w *Workbench) requestOptions(in LaunchRequest) (launchOptions, error) {
	if in.Trial != nil {
		return trialOptions(in, w.findRun)
	}
	if len(in.Flows) > 0 && (in.SuiteID != "" || in.RetryID != "" || len(in.CaseIDs) > 0) {
		return launchOptions{}, errors.New("请单独选择调用动线运行")
	}
	o := launchOptions{Source: "desktop", FlowRefs: in.Flows, IDs: in.CaseIDs, Browser: in.Browser, Workers: in.Workers, SuiteID: in.SuiteID, EnvironmentID: in.EnvironmentID, KeepOrigins: in.KeepOrigins, PreviewKey: in.PreviewKey}
	if in.RetryID != "" {
		if in.SuiteID != "" || in.EnvironmentID != "" {
			return o, errors.New("重跑沿用原环境")
		}
		r, err := w.findRun(in.RetryID)
		if err != nil {
			return o, err
		}
		o, err = w.retrySelection(r, "desktop", in.CaseIDs)
		o.PreviewKey = in.PreviewKey
		o.KeepOrigins = in.KeepOrigins
		o.ConfirmOrigins = true
		return o, err
	}
	if in.SuiteID != "" && len(in.CaseIDs) > 0 {
		return o, errors.New("请选择套件或用例清单")
	}
	return o, nil
}
func (w *Workbench) preview(in LaunchRequest) (RunPreview, error) {
	opts, err := w.requestOptions(in)
	if err != nil {
		return RunPreview{}, err
	}
	return w.previewOptions(w.Library(), opts, nil)
}

func (w *Workbench) previewOptions(s Workspace, opts launchOptions, environment func() (EnvInfo, error)) (RunPreview, error) {
	p, err := w.planLaunch(s, &opts, environment)
	// Informational usage changes must not invalidate an approved schedule.
	if err == nil && p.needsModel && s.MonthlyTokens > 0 {
		if runs, e := w.summaries(); e == nil {
			p.preview.Budget = monthlyUsage(runs, s.MonthlyTokens, time.Now())
		} else {
			p.preview.BudgetUnavailable = true
		}
	}
	return p.preview, err
}

type launchPlan struct {
	original     []TestCase
	cases        []TestCase
	requirements map[string]caseRequirements
	needsModel   bool
	preview      RunPreview
}

func (w *Workbench) prepareLaunch(s Workspace, opts *launchOptions) (launchPlan, error) {
	return w.planLaunch(s, opts, nil)
}

func (w *Workbench) planLaunch(s Workspace, opts *launchOptions, environment func() (EnvInfo, error)) (launchPlan, error) {
	var plan launchPlan
	p := &plan.preview
	p.ScreenshotPolicy = screenshotPolicy(s.ScreenshotPolicy)
	p.Unmapped = []string{}
	if opts.ParentID != "" {
		p.Suite = opts.SuiteName
		p.Environment = opts.EnvironmentName
		p.PreviousModel = opts.PreviousModel
	} else if opts.SuiteID != "" {
		suite, err := s.suite(opts.SuiteID)
		if err != nil {
			return plan, err
		}
		p.Suite = suite.Name
		opts.Profiles = suite.Profiles
		opts.Checks = suite.Checks
		if suite.Flow {
			if opts.Source != "desktop" || len(opts.FlowRefs) != 0 || len(opts.IDs) != 0 {
				return plan, errors.New("动线套件仅可在桌面端单独运行")
			}
			opts.FlowRefs, err = w.suiteFlows(s, suite)
			if err != nil {
				return plan, err
			}
		} else {
			opts.IDs = suite.CaseIDs
		}
		if opts.Browser == "" {
			opts.Browser = suite.Browser
		}
		if opts.Workers == 0 {
			opts.Workers = suite.Workers
		}
		if opts.EnvironmentID == "" {
			opts.EnvironmentID = suite.EnvironmentID
		}
	}
	if opts.EnvironmentID == "original" {
		opts.EnvironmentID = ""
	}
	mappings := map[string]string{}
	if opts.ParentID == "" && opts.EnvironmentID != "" {
		env, err := s.environment(opts.EnvironmentID)
		if err != nil {
			return plan, err
		}
		p.Environment = env.Name
		for _, m := range env.Mappings {
			mappings[m.From] = m.To
		}
	}
	if opts.Workers < 1 {
		return plan, errors.New("并发数应为正整数")
	}
	var links map[string]*APIFlowLink
	if len(opts.FlowRefs) > 0 {
		var err error
		links, err = w.planFlows(s, opts)
		if err != nil {
			return plan, err
		}
	}
	library := s.Cases
	if opts.Files != nil {
		library = opts.Files
	}
	if opts.Mode != "" {
		library = slices.Clone(library)
		for i := range library {
			if library[i].Mode == "api" && slices.Contains(opts.IDs, library[i].ID) {
				return plan, errors.New("接口用例不支持覆盖为浏览器模式")
			}
			library[i].Mode = opts.Mode
		}
	}
	rows, err := pickCases(library, opts.IDs, opts.Smoke)
	if err != nil {
		return plan, err
	}
	if opts.Smoke {
		rows[0].ProjectID = opts.SmokeProject
	}
	apiOnly := rows[0].Mode == "api"
	for _, row := range rows {
		if (row.Mode == "api") != apiOnly {
			return plan, mixedCasesError
		}
	}
	if apiOnly {
		if agentSource(opts.Source) {
			return plan, denied("接口用例仅支持本机执行")
		}
		opts.Browser = "api"
	} else if !validBrowser(opts.Browser) {
		return plan, errors.New("请使用可视化、无头或 ego lite 浏览器模式")
	}
	if apiOnly && links == nil {
		for _, row := range rows {
			if row.API == nil || len(row.API.Extracts) > 0 {
				return plan, errors.New("请检查独立接口配置")
			}
			if !row.API.DataDriven {
				if _, e := bindAPI(row, "", nil); e != nil {
					return plan, fmt.Errorf("%s · %w", row.Name, e)
				}
			}
		}
	}
	if err := opts.Checks.validate(opts.Browser); err != nil {
		return plan, err
	}
	if opts.Checks != nil && len(opts.Checks.Mocks) > 0 && slices.ContainsFunc(rows, func(c TestCase) bool { return c.HasLogin }) {
		return plan, errors.New("网络模拟不支持绑定网站账号的用例")
	}
	if opts.Checks != nil {
		p.MockCount = len(opts.Checks.Mocks)
		p.Visual = opts.Checks.Visual != nil
	}
	plan.original = slices.Clone(rows)
	expanded, err := s.expandRows(rows, *opts)
	if err != nil {
		return plan, err
	}
	rows = make([]TestCase, len(expanded))
	for i, x := range expanded {
		rows[i] = x.Case
	}
	reqs := map[string]caseRequirements{}
	need, err := w.inspectCases(rows, reqs)
	if err != nil {
		return plan, err
	}
	if agentSource(opts.Source) {
		if err = s.authorizeCases(plan.original, reqs, opts.Browser, opts.Smoke); err != nil {
			return plan, err
		}
	}
	plan.requirements = reqs
	plan.needsModel = need
	if need {
		p.ReplanningLimit = opts.replanningLimit(s)
		if err = validateReplanning(p.ReplanningLimit); err != nil {
			return plan, err
		}
	}
	plan.cases = rows
	p.Browser = opts.Browser
	p.Workers = min(opts.Workers, len(rows), s.Agent.limit())
	checksHash := opts.Checks.hash()
	scoped := map[APIFlowRef]map[string]any{}
	for i, c := range rows {
		src := loginSite(c.URL)
		pc := PreviewCase{Profile: expanded[i].Profile, Flow: links[c.ID], ID: expanded[i].ID, Name: c.Name, URL: c.URL, Mode: c.Mode, Login: c.HasLogin, Source: src, Version: expanded[i].Version, UsesAI: reqs[c.ID].model}
		if pc.ID != c.ID {
			pc.BaseID = c.ID
		}
		if c.Mode == "yaml" && pc.BaseID == "" {
			pc.Version = caseVersion(c)
		}
		if opts.Checks != nil {
			pc.Version = digest([]string{pc.Version, checksHash})[:16]
		}
		target := src
		if opts.ParentID != "" {
			prior, ok := opts.RetryCases[pc.ID]
			if !ok {
				return plan, errors.New("重跑清单与原批次不一致")
			}
			if prior.Origin != "" {
				target = prior.Origin
			} else if opts.Source == "desktop" && opts.ConfirmOrigins {
				pc.UnknownOrigin = true
				if !slices.Contains(p.Unmapped, src) {
					p.Unmapped = append(p.Unmapped, src)
				}
			}
			pc.Changed = prior.Version == "" || pc.Version != prior.Version || prior.Mode != c.Mode
			if prior.SourceOrigin != "" && src != prior.SourceOrigin {
				pc.Issue = "原站点已更改，请检查用例后重新运行"
			}
			if agentSource(opts.Source) && (target != src || prior.Mode != c.Mode || prior.ProjectID != c.ProjectID) {
				return plan, denied("请在桌面端核对原批次的目标环境、项目和模式")
			}
		} else if opts.EnvironmentID != "" {
			if mapped, ok := mappings[src]; ok {
				target = mapped
			} else if !slices.Contains(p.Unmapped, src) {
				p.Unmapped = append(p.Unmapped, src)
			}
		}
		if target != src {
			if c.HasLogin {
				pc.Issue = "已绑定网站账号，不能跨站点运行"
			}
			pc.URL, err = replaceOrigin(c.URL, target)
			if err != nil {
				return plan, err
			}
			rows[i].URL = pc.URL
		}
		if c.Mode == "api" {
			if pc.Flow != nil {
				ref := pc.Flow.Ref
				if scoped[ref] == nil {
					scoped[ref] = map[string]any{}
				}
				if _, e := bindAPI(rows[i], "flow", scoped[ref]); e != nil {
					return plan, fmt.Errorf("%s · %w", c.Name, e)
				}
				for _, x := range c.API.Extracts {
					scoped[ref][x.Name] = flowValue{"preview", target}
				}
			}
			pc.Method = c.API.Method
			pc.Write = apiWrite(pc.Method)
			if req, e := rows[i].prepareAPI(true); e != nil {
				pc.Issue = e.Error()
			} else {
				pc.URL = req.URL.String()
				if e := w.checkUploads(rows[i]); e != nil {
					pc.Issue = e.Error()
				}
				for _, field := range c.API.Form {
					if field.File && !field.Disabled && field.Upload != nil {
						pc.Uploads = append(pc.Uploads, field.Upload.Name)
					}
				}
			}
		}
		if c.Mode == "script" {
			if opts.Browser == "ego" && strings.TrimSpace(c.EgoScript) == "" {
				pc.Issue = "缺少 ego lite 脚本，请填写后再运行，或切回 Playwright 浏览器"
			}
			if opts.Browser != "ego" && strings.TrimSpace(c.Script) == "" {
				pc.Issue = "缺少 Playwright 脚本，请填写后再运行，或选择 ego lite"
			}
		}
		p.Cases = append(p.Cases, pc)
	}
	// Reading the public model name for a preview never requires a Keychain prompt.
	if need && (opts.Source == "desktop" || opts.Source == "timed" || opts.Source == "trial") {
		if s.Selected == "env" {
			var env EnvInfo
			if environment == nil {
				env = w.Environment()
			} else if env, err = environment(); err != nil {
				return plan, err
			}
			p.Model = env.Name
			if !env.Ready {
				p.ModelIssue = "当前模型尚未就绪，请先在「模型配置」检查接入信息"
				if strings.HasPrefix(env.Message, "[RUNTIME_") {
					p.ModelIssue = env.Message
				}
			}
			p.ModelKey = modelIdentity(env.BaseURL, env.Protocol, env.Name, env.Family)
		} else if provider, m, e := s.model(s.Selected); e == nil {
			p.ModelKey = modelIdentity(provider.BaseURL, provider.Protocol, m.ID, m.Family)
			p.Model = m.ID
		} else {
			p.ModelIssue = "未找到选中的模型，请先在「模型配置」选择可用模型"
		}
	}
	p.ModelChanged = opts.ParentID != "" && modelDiffers(p.Model, opts.PreviousModel, p.ModelKey, opts.PreviousModelKey)
	ref := ""
	if need {
		ref = s.Selected
	}
	p.PreviewKey = digest([]any{*p, ref, opts.EnvironmentID, opts.ParentID, opts.SuiteID, s.Video, p.ScreenshotPolicy})
	return plan, nil
}
func (p RunPreview) check(opts launchOptions) error {
	if opts.PreviewKey != "" && opts.PreviewKey != p.PreviewKey {
		return fmt.Errorf("%w，执行条件已变更，请重新预览", errConflict)
	}
	for _, c := range p.Cases {
		if c.Issue != "" {
			return fmt.Errorf("%s · %s", c.Name, c.Issue)
		}
	}
	if opts.PreviewKey != "" && p.ModelIssue != "" {
		return errors.New(p.ModelIssue)
	}
	for _, src := range p.Unmapped {
		if !slices.Contains(opts.KeepOrigins, src) {
			return fmt.Errorf("%s 未映射，请明确选择保留原址或补充映射", src)
		}
	}
	return nil
}

// Compare provider endpoints and model families without storing model keys,
// account names, or credentials in reports. Legacy runs only know the name.
func modelIdentity(endpoint, protocol, name, family string) string {
	if name == "" {
		return ""
	}
	return digest([]string{strings.TrimRight(endpoint, "/"), protocol, name, family})[:24]
}
func modelDiffers(name, oldName, key, oldKey string) bool {
	return name != oldName || key != "" && oldKey != "" && key != oldKey
}
