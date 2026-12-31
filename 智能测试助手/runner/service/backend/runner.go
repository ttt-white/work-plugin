package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

type Step struct {
	Status   string `json:"status,omitempty"`
	Duration int64  `json:"duration,omitempty"`
	Error    string `json:"error,omitempty"`
	Order    int    `json:"order,omitempty"`
	At       int64  `json:"at"`
	Text     string `json:"text"`
}
type CaseResult struct {
	Visual        *VisualResult    `json:"visual,omitempty"`
	VisualScope   string           `json:"visualScope,omitempty"`
	Evidence      *PageEvidence    `json:"evidence,omitempty"`
	Tags          string           `json:"tags,omitempty"`
	Owner         string           `json:"owner,omitempty"`
	Priority      string           `json:"priority,omitempty"`
	HTTPMS        *int64           `json:"httpMs,omitempty"`
	ObservedIDs   []string         `json:"observedIDs,omitempty"`
	Profile       *RunProfile      `json:"profile,omitempty"`
	Snapshot      *BrowserSnapshot `json:"snapshot,omitempty"`
	SourceDetails *SourceDetails   `json:"sourceDetails,omitempty"`
	Capture       *APIFlowCapture  `json:"capture,omitempty"`
	Flow          *APIFlowLink     `json:"flow,omitempty"`
	API           *APIStats        `json:"api,omitempty"`
	BaseID        string           `json:"baseID,omitempty"`
	Origin        string           `json:"origin,omitempty"`
	SourceOrigin  string           `json:"sourceOrigin,omitempty"`
	FailedStep    int              `json:"failedStep,omitempty"`
	FailureKind   string           `json:"failureKind,omitempty"`
	Tokens        int64            `json:"tokens,omitempty"`
	Replans       int              `json:"replans,omitempty"`
	ProjectID     string           `json:"projectID,omitempty"`
	Version       string           `json:"version,omitempty"`
	HasLogin      bool             `json:"hasLogin,omitempty"`
	UsesAI        bool             `json:"usesAI,omitempty"`
	UsesScript    bool             `json:"usesScript,omitempty"`
	ID            string           `json:"id"`
	Name          string           `json:"name"`
	EgoSpace      int              `json:"egoSpace,omitempty"`
	Status        string           `json:"status"`
	Started       int64            `json:"started"`
	Duration      int64            `json:"duration"`
	Steps         []Step           `json:"steps"`
	Error         string           `json:"error"`
	Screenshot    bool             `json:"screenshot"`
	Mode          string           `json:"mode"`
	Generated     bool             `json:"generated"`
	Video         string           `json:"video"`
	VideoStarted  int64            `json:"videoStarted"`
}

func (c CaseResult) subject() string {
	if c.BaseID != "" {
		return c.BaseID
	}
	return c.ID
}

type Run struct {
	ScreenshotPolicy string `json:"screenshotPolicy"`
	ReplanningLimit *int64       `json:"replanningLimit,omitempty"`
	ChecksHash      string       `json:"checksHash,omitempty"`
	HasError        bool         `json:"hasError,omitempty"`
	ModelKey        string       `json:"modelKey,omitempty"`
	VideoPolicy     string       `json:"videoPolicy,omitempty"`
	SuiteID         string       `json:"suiteID,omitempty"`
	SuiteName       string       `json:"suiteName,omitempty"`
	EnvironmentID   string       `json:"environmentID,omitempty"`
	EnvironmentName string       `json:"environmentName,omitempty"`
	Source          string       `json:"source,omitempty"`
	ParentID        string       `json:"parentID,omitempty"`
	RequestHash     string       `json:"requestHash,omitempty"`
	InputHash       string       `json:"inputHash,omitempty"`
	Browser         string       `json:"browser"`
	Workers         int          `json:"workers"`
	ID              string       `json:"id"`
	Started         int64        `json:"started"`
	Duration        int64        `json:"duration"`
	Status          string       `json:"status"`
	Smoke           bool         `json:"smoke"`
	Headless        bool         `json:"headless"`
	Model           string       `json:"model"`
	Cases           []CaseResult `json:"cases"`
	Error           string       `json:"error"`
	Report          bool         `json:"report"`
	Replay          bool         `json:"replay"`
}

func (r Run) snapshot() Run {
	r.Cases = slices.Clone(r.Cases)
	for i := range r.Cases {
		r.Cases[i].Steps = slices.Clone(r.Cases[i].Steps)
	}
	return r
}

type task struct {
	checks        *PageChecks
	runtime       runtimePaths
	changes       uint64
	captureFlows  bool
	planningLimit *string
	stepCount     int
	queue         []*ticket
	held          map[int]bool
	logLine       func(string)
	run           Run
	cancel        context.CancelFunc
	done          chan struct{}
	dir           string
	cleanupErr    error
}

type event struct {
	Evidence     *PageEvidence    `json:"evidence,omitempty"`
	Visual       *VisualResult    `json:"-"`
	Snapshot     *BrowserSnapshot `json:"snapshot,omitempty"`
	At           int64            `json:"at"`
	Step         int              `json:"step"`
	FailureKind  string           `json:"failureKind"`
	Replans      int              `json:"replans"`
	Index        int              `json:"index"`
	EgoSpace     int              `json:"egoSpace"`
	Type         string           `json:"type"`
	Text         string           `json:"text"`
	Status       string           `json:"status"`
	Duration     int64            `json:"duration"`
	VideoStarted int64            `json:"videoStarted"`
}

func (w *Workbench) Current() *Run {
	w.runMu.Lock()
	defer w.runMu.Unlock()
	if len(w.tasks) == 0 {
		return w.last
	}
	r := w.tasks[len(w.tasks)-1].run.snapshot()
	return &r
}

func (w *Workbench) stopLocked(t *task) {
	t.changes++
	t.run.Status = "stopping"
	t.queue = nil
	t.cancel()
}

func (w *Workbench) StopRun(id string) error {
	w.runMu.Lock()
	defer w.runMu.Unlock()
	for _, t := range w.tasks {
		if t.run.ID == id {
			w.stopLocked(t)
			return nil
		}
	}
	return errors.New("此批次已结束或不存在")
}
func (w *Workbench) Stop() {
	w.runMu.Lock()
	defer w.runMu.Unlock()
	if n := len(w.tasks); n > 0 {
		w.stopLocked(w.tasks[n-1])
	}
}
func (w *Workbench) shutdown() {
	w.runtimeInstaller().close()
	w.apiDebug.Range(func(_, v any) bool { v.(context.CancelFunc)(); return true })
	w.runMu.Lock()
	w.closing = true
	if w.media != nil {
		_ = w.media.Close()
	}
	tasks := slices.Clone(w.tasks)
	for _, t := range tasks {
		w.stopLocked(t)
	}
	w.runMu.Unlock()
	for _, t := range tasks {
		<-t.done
	}
	w.source.close()
}
func (w *Workbench) Start(ids []string, browser string, smoke bool, workers int) (Run, error) {
	return w.submit(launchOptions{IDs: ids, Browser: browser, Smoke: smoke, Workers: workers, Source: "desktop"})
}

// Only trusted local clients can supply temporary overrides. Agent requests
// always resolve a fresh, authorized snapshot of saved cases on the server.
type launchOptions struct {
	ReplanningLimit                                                               *int64
	Checks                                                                        *PageChecks
	Profiles                                                                      []RunProfile
	RetryOrder                                                                    []string
	FlowRefs                                                                      []APIFlowRef
	PreviousModelKey                                                              string
	Timed                                                                         TimedSuite
	ConfirmOrigins                                                                bool
	SuiteID, EnvironmentID, SuiteName, EnvironmentName, PreviewKey, PreviousModel string
	KeepOrigins                                                                   []string
	RetryCases                                                                    map[string]CaseResult
	CLIEnv                                                                        cliEnvironment
	IDs                                                                           []string
	Browser, Source, Mode, Model, ParentID                                        string
	Files                                                                         []TestCase
	Workers                                                                       int
	Smoke                                                                         bool
	RequestHash, InputHash                                                        string
	SmokeProject                                                                  string
}

// nil preserves the existing environment / model setting. Zero deliberately
// removes the per-action cap. The runner translates it to the SDK's Infinity.
func validateReplanning(limit *int64) error {
	if limit != nil && (*limit < 0 || *limit > 9007199254740991) {
		return errors.New("Midscene 重新规划上限须为正整数，或选择不限轮次")
	}
	return nil
}

func (o launchOptions) replanningLimit(s Workspace) *int64 {
	if o.Source == "trial" {
		if o.ReplanningLimit != nil {
			return o.ReplanningLimit
		}
		if s.ReplanningLimit == nil {
			return new(int64)
		}
	}
	// Preserve an explicit per-command e2e override, including an empty one.
	if _, ok := o.CLIEnv[planningKey]; ok {
		return nil
	}
	return s.ReplanningLimit
}

func planningValue(limit int64) string {
	if limit == 0 {
		return "unlimited"
	}
	return strconv.FormatInt(limit, 10)
}

func (w *Workbench) submit(opts launchOptions) (Run, error) {
	t, err := w.launchWith(opts, nil)
	if err != nil {
		return Run{}, err
	}
	w.runMu.Lock()
	defer w.runMu.Unlock()
	return t.run.snapshot(), nil
}
func pickCases(library []TestCase, ids []string, smoke bool) ([]TestCase, error) {
	if smoke {
		return []TestCase{{ID: "smoke", Name: "浏览器自检", Mode: "smoke"}}, nil
	}
	if len(ids) == 0 {
		return nil, errors.New("请先选择用例")
	}
	cases := make([]TestCase, 0, len(ids))
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] {
			continue
		}
		seen[id] = true
		i := slices.IndexFunc(library, func(c TestCase) bool { return c.ID == id })
		if i < 0 {
			return nil, fmt.Errorf("找不到用例 %s", id)
		}
		c := library[i]
		if err := c.validate(); err != nil {
			return nil, err
		}
		cases = append(cases, c)
	}
	return cases, nil
}
func (w *Workbench) launch(ids []string, browser string, smoke bool, workers int, ref string, logLine func(string)) (*task, error) {
	return w.launchWith(launchOptions{IDs: ids, Browser: browser, Smoke: smoke, Workers: workers, Source: "desktop", Model: ref}, logLine)
}
func (w *Workbench) launchWith(opts launchOptions, logLine func(string)) (*task, error) {
	w.mu.Lock()
	state, generation := w.state, w.generation
	w.mu.Unlock()
	plan, err := w.prepareLaunch(state, &opts)
	if err != nil {
		return nil, err
	}
	// Legacy Start, RetryFailed and browser CLI entry points have no target
	// confirmation. Never let one of them dispatch a saved HTTP operation.
	if opts.Browser == "api" && (opts.Source != "desktop" || opts.PreviewKey == "") {
		return nil, errors.New("请在桌面端预览接口目标地址并确认后运行")
	}
	var paths runtimePaths
	var lease *os.File
	handedOff := false
	if opts.Browser != "api" {
		lease, err = w.runtimeLease(false)
		if err != nil {
			return nil, err
		}
		defer func() {
			if !handedOff {
				lease.Close()
			}
		}()
		sdk := slices.ContainsFunc(plan.cases, func(c TestCase) bool { return c.Mode == "ai" || c.Mode == "yaml" })
		browser := opts.Browser
		engines := map[string]bool{}
		for _, p := range plan.preview.Cases {
			if p.Profile != nil {
				engines[p.Profile.Engine] = true
			}
		}
		if len(engines) > 0 && !engines["chromium"] {
			browser = "alternate"
		}
		paths, err = w.runnerPaths(context.Background(), !opts.Smoke || opts.Browser == "ego", sdk, browser, state.Video != "off")
		if err == nil && (engines["firefox"] || engines["webkit"]) {
			available, checkErr := w.probe(context.Background(), paths, "playwright")
			if checkErr != nil {
				return nil, missing("Playwright")
			}
			for _, id := range []string{"firefox", "webkit"} {
				if engines[id] && !available[id].Ready {
					return nil, missing(id)
				}
			}
			if state.Video != "off" && !available["ffmpeg"].Ready {
				return nil, missing("Playwright FFmpeg")
			}
		}
		if err != nil {
			return nil, err
		}
	}
	if err = plan.preview.check(opts); err != nil {
		return nil, err
	}
	if opts.Source == "timed" {
		if !slices.Contains(state.Timed, opts.Timed) {
			return nil, errConflict
		}
		if err = plan.preview.allowTimed(); err != nil {
			return nil, err
		}
	}
	cases, requirements, needsModel := plan.cases, plan.requirements, plan.needsModel
	browser, smoke, workers, ref := opts.Browser, opts.Smoke, min(opts.Workers, len(cases)), opts.Model
	isAgent := agentSource(opts.Source)
	if browser == "ego" && egoBinary() == "" {
		return nil, missing("ego lite 并启用 CLI")
	}
	var model connection
	if !smoke && needsModel {
		if ref == "" {
			ref = state.Selected
		}
		if ref == "env" && opts.CLIEnv != nil {
			model, err = w.envConnection(opts.CLIEnv)
		} else {
			model, err = w.resolve(ref)
		}
		if err != nil {
			return nil, err
		}
	}
	// Recheck under the workspace lock after potentially slow provider access.
	identity := modelIdentity(model.BaseURL, model.Protocol, model.Name, model.Family)
	if isAgent || opts.PreviewKey != "" {
		w.mu.Lock()
		defer w.mu.Unlock()
		if isAgent {
			if err = w.state.authorizeCases(plan.original, requirements, browser, smoke); err != nil {
				return nil, err
			}
		}
		if generation != w.generation || !isAgent && (model.Name != plan.preview.Model || identity != plan.preview.ModelKey) {
			return nil, fmt.Errorf("%w，工作区或模型已变更，请重新预览", errConflict)
		}
	}
	w.runMu.Lock()
	defer w.runMu.Unlock()
	if opts.Source == "timed" && w.suiteBusy(opts.SuiteID) {
		return nil, errConflict
	}
	if w.closing {
		return nil, errors.New("工作台正在关闭")
	}
	workers = min(workers, w.slots.limit)
	r := Run{ScreenshotPolicy: screenshotPolicy(state.ScreenshotPolicy), ChecksHash: opts.Checks.hash(), ModelKey: identity, VideoPolicy: state.Video, SuiteID: opts.SuiteID, SuiteName: plan.preview.Suite, EnvironmentID: opts.EnvironmentID, EnvironmentName: plan.preview.Environment, Source: opts.Source, ParentID: opts.ParentID, RequestHash: opts.RequestHash, InputHash: opts.InputHash, Workers: workers, ID: rand.Text(), Status: "running", Started: time.Now().UnixMilli(), Model: model.Name, Headless: browser == "headless", Browser: browser, Smoke: smoke}
	r.ReplanningLimit = plan.preview.ReplanningLimit
	for i, c := range cases {
		pc := plan.preview.Cases[i]
		r.Cases = append(r.Cases, CaseResult{Tags: c.Tags, Owner: c.Owner, Priority: c.Priority, Profile: pc.Profile, Flow: pc.Flow, Origin: loginSite(c.URL), SourceOrigin: pc.Source, ID: pc.ID, BaseID: pc.BaseID, ProjectID: c.ProjectID, Version: pc.Version, HasLogin: c.HasLogin, UsesAI: requirements[c.ID].model, UsesScript: requirements[c.ID].script, Name: c.Name, Mode: c.Mode, Status: "pending", Steps: []Step{}})
	}
	dir := filepath.Join(w.home, "runs", r.ID)
	if err = os.Mkdir(dir, 0700); err != nil {
		return nil, err
	}
	if opts.Checks != nil && opts.Checks.Visual != nil {
		scope := opts.Checks.visualScope(r.Browser, r.EnvironmentID)
		for i := range r.Cases {
			r.Cases[i].VisualScope = scope
		}
	}
	captureFlows := (opts.Checks == nil || len(opts.Checks.Mocks) == 0) && browser != "api" && !isAgent && !smoke && opts.Files == nil && opts.Mode == ""
	if err = writeJSON(filepath.Join(dir, "progress.json"), r); err == nil && browser != "api" {
		inputs := state.browserInputs(cases, captureFlows)
		for i := range inputs {
			inputs[i].Profile = r.Cases[i].Profile
		}
		err = writeJSON(filepath.Join(dir, "input.json"), inputs)
		if err == nil && opts.Checks != nil {
			err = writeJSON(filepath.Join(dir, "checks.json"), opts.Checks)
		}
	}
	if err != nil {
		_ = os.RemoveAll(dir)
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	t := &task{checks: opts.Checks, runtime: paths, captureFlows: captureFlows, run: r, cancel: cancel, done: make(chan struct{}), dir: dir, held: map[int]bool{}, logLine: logLine}
	limit, ok := os.LookupEnv(planningKey)
	if r.ReplanningLimit != nil {
		limit, ok = planningValue(*r.ReplanningLimit), true
	} else if opts.CLIEnv != nil {
		limit, ok = opts.CLIEnv[planningKey]
	}
	if ok && model.Name != "" {
		t.planningLimit = &limit
	}
	w.tasks = append(w.tasks, t)
	w.boardVersion++
	handedOff = true
	go func() {
		if lease != nil {
			defer lease.Close()
		}
		var err error
		if browser == "api" {
			err = w.runAPIBatch(ctx, t, cases)
		} else {
			err = w.runBatch(ctx, t, cases, model, logLine)
			w.collectBrowserResults(ctx, t, state, plan.original)
		}
		w.runMu.Lock()
		defer w.runMu.Unlock()
		defer close(t.done)
		defer cancel()
		if w.finish(t, err, ctx.Err() != nil) && len(state.Sources) > 0 {
			_ = w.startSource(t.run, state, "")
		}
		if t.run.Source == "timed" {
			count := 0
			for _, c := range t.run.Cases {
				if c.Status == "failed" {
					count++
				}
			}
			w.timedMessage(fmt.Sprintf("定时执行「%s」%s · 失败 %d/%d", t.run.SuiteName, statusName(t.run.Status), count, len(t.run.Cases)), t.run.ID)
		}
		w.tasks = slices.DeleteFunc(w.tasks, func(x *task) bool { return x == t })
		w.revision.Add(1)
		w.last = &t.run
	}()
	return t, nil
}

func (w *Workbench) collectBrowserResults(ctx context.Context, t *task, state Workspace, original []TestCase) {
	versions := map[string]string{}
	if t.captureFlows {
		for _, c := range original {
			versions[c.ID] = state.flowVersion(c, t.run.Browser)
		}
	}
	captures := make([]*APIFlowCapture, len(t.run.Cases))
	for i, c := range t.run.Cases {
		if version := versions[c.subject()]; version != "" {
			captures[i] = readAPICapture(t.dir, i, c, version, state.additionalSites(c.subject()))
			if captures[i] == nil {
				captures[i] = &APIFlowCapture{Version: version, Unavailable: true}
			}
		}
	}
	// Prepare derived files before taking the state lock. The UI can still
	// read the latest progress while the merged report is being indexed.
	replay := collectReplay(t.dir)
	if t.run.VideoPolicy == "failed" || t.run.VideoPolicy == "off" {
		w.runMu.Lock()
		cases := slices.Clone(t.run.Cases)
		w.runMu.Unlock()
		for i, c := range cases {
			if t.run.VideoPolicy == "off" || c.Status != "failed" {
				for _, ext := range []string{"webm", "mp4"} {
					_ = os.Remove(filepath.Join(t.dir, videoName(i, ext)))
				}
			}
		}
	}
	videos := prepareVideos(t.dir, len(t.run.Cases))
	var recorded replayData
	if replay && ctx.Err() == nil {
		recorded, _ = w.readReplay(ctx, t.run.ID)
	}
	generated := make([]bool, len(t.run.Cases))
	for i, c := range t.run.Cases {
		if c.Mode == "ai" || c.Mode == "yaml" {
			generated[i] = recorded.script(i) != "" || w.caseDraft(t.run.ID, i) != ""
		}
	}
	if t.run.ScreenshotPolicy == "failure" {
        // Visual comparison and script/token extraction are complete at this point.
        // Recognition images were temporary and successful nodes retain no image.
        if err := pruneReplayImages(t.dir, &recorded); err != nil {
            replay = false
            // Never leave the unfiltered report available after a failed reduction.
            for _, name := range []string{"midscene.html", "timeline.json", "timeline-draft.json", "timeline-trial.json"} {
                if cleanup := os.RemoveAll(filepath.Join(t.dir, name)); cleanup != nil { t.cleanupErr = errors.Join(t.cleanupErr, errors.New("截图证据清理失败，请检查项目插件目录权限")) }
            }
            t.cleanupErr = errors.Join(t.cleanupErr, errors.New("仅错误截图处理失败，本次回放不可用"))
        }
        for i, c := range t.run.Cases {
            if c.Status != "failed" {
                if err := os.Remove(filepath.Join(t.dir, shotName(i))); err != nil && !os.IsNotExist(err) { t.cleanupErr = errors.Join(t.cleanupErr, errors.New("成功节点截图清理失败，请检查项目插件目录权限")) }
            }
        }
        for _, name := range []string{"midscene", "playwright"} {
            if err := os.RemoveAll(filepath.Join(t.dir, name)); err != nil { t.cleanupErr = errors.Join(t.cleanupErr, errors.New("临时识别截图清理失败，请检查项目插件目录权限")) }
        }
    }
	w.runMu.Lock()
	t.changes++
	t.run.Replay = replay
	for _, frame := range recorded.Frames {
		if frame.Index >= 0 && frame.Index < len(t.run.Cases) && frame.Tokens > 0 {
			t.run.Cases[frame.Index].Tokens += frame.Tokens
		}
	}
	for i := range t.run.Cases {
		t.run.Cases[i].Capture = captures[i]
		t.run.Cases[i].Generated = generated[i]
		t.run.Cases[i].Video = videos[i]
	}
	w.runMu.Unlock()
}

func (w *Workbench) runBatch(ctx context.Context, t *task, cases []TestCase, model connection, logLine func(string)) (err error) {
	defer os.Remove(filepath.Join(t.dir, "checks.json"))
	defer os.Remove(filepath.Join(t.dir, "input.json"))
	path, closeGate, err := w.gate(ctx, t)
	if err != nil {
		return err
	}
	defer closeGate()
	extraEnv := []string{"WB_VIDEO=" + t.run.VideoPolicy, "WB_SCREENSHOT_POLICY=" + t.run.ScreenshotPolicy}
	if slices.ContainsFunc(t.run.Cases, func(c CaseResult) bool { return c.Profile != nil && c.Profile.Engine == "firefox" }) {
		env, clean, e := isolatedFirefox()
		if e != nil {
			return e
		}
		defer clean()
		if env != "" {
			extraEnv = append(extraEnv, env)
		}
	}
	if t.captureFlows {
		extraEnv = append(extraEnv, "WB_API_FLOW=1")
	}
	if t.run.Browser == "ego" {
		pool := newEgoPool(t.run.ID, t.run.Workers)
		// The parent releases all owned spaces on partial startup, Stop and worker failure.
		defer func() { t.cleanupErr = pool.finish() }()
		poolEnv, err := pool.create(ctx)
		extraEnv = append(extraEnv, poolEnv...)
		if err != nil {
			return err
		}
		if t.run.VideoPolicy != "off" {
			extraEnv = append(extraEnv, egoRecordingEnv(ctx, t.run.Workers)...)
		}
	}
	extraEnv = append(extraEnv, "WB_SLOTS="+path, fmt.Sprintf("WB_OWNER_PID=%d", os.Getpid()))
	logins, err := w.openLoginPipe(cases)
	if err != nil {
		return err
	}
	if logins != nil {
		defer logins.close()
		extraEnv = append(extraEnv, "WB_LOGIN_SOCKET="+logins.path)
	}
	return w.execute(ctx, t, model, extraEnv, logins, logLine)
}

func (w *Workbench) execute(ctx context.Context, t *task, model connection, extraEnv []string, logins *loginPipe, logLine func(string)) error {
	deadline, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	// Keep a process watchdog, but suspend its budget when every worker is queued.
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		remaining := 210*len(t.run.Cases) + 45
		for remaining > 0 {
			select {
			case <-deadline.Done():
				return
			case <-ticker.C:
				w.runMu.Lock()
				queued := len(t.queue) > 0 && len(t.held) == 0
				w.runMu.Unlock()
				if !queued {
					remaining--
				}
			}
		}
		cancel(context.DeadlineExceeded)
	}()
	cfg := filepath.Join(w.root, "e2e", "playwright.config.ts")
	cli := t.runtime.cli()
	if !fileExists(cli) {
		return missing("Playwright")
	}
	cmd := t.runtime.command(deadline, model.env(), cli, "test", "--config", cfg)
	cmd.Dir = w.root
	w.runMu.Lock()
	useSDK := slices.ContainsFunc(t.run.Cases, func(c CaseResult) bool { return c.Mode == "ai" || c.Mode == "yaml" })
	w.runMu.Unlock()
	cmd.Env = append(cmd.Env, "WB_DIR="+t.dir, fmt.Sprintf("WB_WORKERS=%d", t.run.Workers), fmt.Sprintf("WB_AI=%t", useSDK), fmt.Sprintf("WB_HEADLESS=%t", t.run.Headless), fmt.Sprintf("WB_SMOKE=%t", t.run.Smoke), "MIDSCENE_RUN_DIR="+filepath.Join(t.dir, "midscene"))
	cmd.Env = append(cmd.Env, extraEnv...)
	// Forward only the explicitly supported planning override. Provider settings
	// and debug flags remain isolated, and non-model batches do not need it.
	if t.planningLimit != nil {
		cmd.Env = append(cmd.Env, planningKey+"="+*t.planningLimit)
	}
	// The reporter has its own pipe. Do not forward SDK diagnostics or arbitrary
	// browser output to persisted history, the WebView or the CLI.
	reader, wait, err := startReporter(deadline, cmd)
	if errors.Is(err, errReporterDisconnected) {
		return err
	}
	if err != nil {
		return errors.New("无法启动测试进程，请检查 Node.js、Playwright 和项目路径")
	}
	defer reader.Close()
	lines := bufio.NewScanner(reader)
	lines.Buffer(make([]byte, 4096), 1<<20)
	for lines.Scan() {
		var e event
		if json.Unmarshal(lines.Bytes(), &e) != nil {
			continue
		}
		if e.Type == "finish" {
			reader.Close()
			break
		}
		if model.Key != "" {
			e.Text = strings.ReplaceAll(e.Text, model.Key, "[已隐藏]")
		}
		e.Text = logins.redact(e.Index, e.Text)
		w.runMu.Lock()
		if e.Type == "end" && e.Status == "passed" && t.checks != nil && t.checks.Visual != nil && e.Index >= 0 && e.Index < len(t.run.Cases) {
			current := t.run.Cases[e.Index]
			current.Snapshot = e.Snapshot
			w.runMu.Unlock()
			e.Visual = w.compareVisual(t.dir, e.Index, current, *t.checks.Visual)
			w.runMu.Lock()
			if e.Visual.State != "passed" {
				e.Status = "failed"
				e.Text = e.Visual.Message
				e.FailureKind = "视觉回归"
			}
		}
		msg := t.apply(e)
		if e.Type == "end" || e.Type == "error" {
			t.checkpoint(e.Index)
		}
		if e.Type == "end" {
			w.release(t, e.Index)
		}
		w.runMu.Unlock()
		if msg != "" && logLine != nil {
			logLine(msg)
		}
	}
	if lines.Err() != nil {
		cancel(lines.Err())
	}
	err = wait()
	if errors.Is(context.Cause(deadline), context.DeadlineExceeded) {
		return errors.New("测试进程超时，已终止")
	}
	if err != nil {
		return errors.New("Playwright 进程异常退出，请检查浏览器和项目依赖")
	}
	return nil
}

func (t *task) apply(e event) string {
	t.changes++
	if e.Type == "error" {
		// Playwright can emit a second "No tests found" after a configuration
		// error during discovery. Keep the original diagnostic in the report.
		if t.run.Error == "" {
			t.run.Error = e.Text
		} else if strings.Contains(e.Text, "No tests found") || t.run.Error == e.Text {
			return ""
		}
		return e.Text
	}
	if e.Index < 0 || e.Index >= len(t.run.Cases) {
		return ""
	}
	r := &t.run.Cases[e.Index]
	now := time.Now().UnixMilli()
	switch e.Type {
	case "begin":
		r.Status = "running"
		r.Started = now
		r.EgoSpace = e.EgoSpace
		e.Text = "开始执行"
	case "step":
		t.stepCount++
		if e.At > 0 {
			now = e.At
		}
		r.Steps = append(r.Steps, Step{At: now, Text: e.Text, Order: t.stepCount, Status: e.Status})
	case "stepEnd":
		if e.Step > 0 && e.Step <= len(r.Steps) {
			step := &r.Steps[e.Step-1]
			step.Duration = max(0, e.Duration)
			step.Status = e.Status
			step.Error = e.Text
		}
		return ""
	case "end":
		r.Snapshot = e.Snapshot
		r.Evidence = e.Evidence
		r.Visual = e.Visual
		r.Duration = e.Duration
		r.VideoStarted = e.VideoStarted
		r.Status = e.Status
		r.Replans = e.Replans
		if e.Status == "failed" {
			r.FailureKind = e.FailureKind
			if e.Step > 0 && e.Step <= len(r.Steps) && r.Steps[e.Step-1].Status == "failed" {
				r.FailedStep = e.Step
			}
		}
		r.closeSteps()
		r.Error = e.Text
		r.Screenshot = fileExists(filepath.Join(t.dir, shotName(e.Index)))
		e.Text = statusName(r.Status) + " " + e.Text
	default:
		return ""
	}
	return fmt.Sprintf("[%s] %s", r.Name, strings.TrimSpace(e.Text))
}
func (c *CaseResult) closeSteps() {
	for i := range c.Steps {
		if c.Steps[i].Status == "running" {
			c.Steps[i].Status = "interrupted"
			if c.Status == "canceled" {
				c.Steps[i].Status = "canceled"
			}
		}
	}
}
func (w *Workbench) finish(t *task, err error, canceled bool) bool {
	r := &t.run
	r.Duration = time.Now().UnixMilli() - r.Started
	r.Status = "passed"
	failed := false
	for i := range r.Cases {
		c := &r.Cases[i]
		c.Screenshot = fileExists(filepath.Join(t.dir, shotName(i)))
		if c.Status == "running" || c.Status == "pending" || c.Status == "canceled" {
			if c.Started > 0 {
				c.Duration = time.Now().UnixMilli() - c.Started
			}
			if canceled {
				c.Status = "canceled"
				c.Error = ""
			} else {
				c.Status = "failed"
				c.Error = "测试未正常完成"
			}
		} else if c.Status == "failed" {
			failed = true
		}
		c.closeSteps()
		if c.Status != "passed" {
			r.Status = "failed"
		}
	}
	if canceled {
		r.Status = "canceled"
		r.Error = ""
	} else if r.Error != "" || err != nil {
		r.Status = "failed"
		if !failed && r.Error == "" {
			r.Error = err.Error()
		}
	}
	if t.cleanupErr != nil {
		if !canceled {
			r.Status = "failed"
		}
		r.Error = strings.TrimSpace(r.Error + " " + t.cleanupErr.Error())
	}
	if r.Source == "trial" && r.Status != "passed" {
		for i := range r.Cases {
			r.Cases[i].Generated = false
		}
	}
	if err := makeReport(t.dir, *r); err != nil {
		r.Error += " 无法生成 HTML 报告"
	} else {
		r.Report = true
	}
	if err := writeJSON(filepath.Join(t.dir, "result.json"), r); err != nil {
		r.Error += " 运行记录保存失败"
		return false
	} else {
		w.indexRun(*r)
		clearProgress(t.dir)
	}
	return true
}
