package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/rpc"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

// The private endpoint belongs to one local user. CLI/MCP have
// separate, typed client facades. No network or WebView route accepts RPCs.
const serviceVersion = "midscene-workbench-v1"
const idleTimeout = 60 * time.Second

// Revision 2 adds permission-aware search and invocation-scoped e2e settings.
// An attached development client can outlive a hot reload of the app.
// Revision 3 adds saved suites and checked run requests.
// Revision 4 adds desktop-only HTTP cases and document import.
// Revision 5 adds atomic desktop case imports.
// Revision 6 adds observed call sequences and desktop-only flow launches.
// Revision 7 adds desktop runtime management and conditional activity snapshots.
// Revision 8 adds private source-folder grants and desktop-only diagnosis.
// Revision 9 adds test matrices, data bindings, and response contracts.
// Revision 10 adds isolated desktop prompt trials.
// Revision 11 adds per-action replanning limits and uncapped prompt trials.
const serviceRevision = 11

var errServiceUpgrade = errors.New("当前后台版本不支持此操作。请等任务结束，关闭旧工作台及 MCP 连接，约 60 秒后重新打开工作台")

type LocalRequest struct {
	Operation string
	Params    []byte
}
type LocalReply struct {
	Revision int
	Data     []byte
	Message  string
	Code     int
}
type workspaceService struct{ w *Workbench }

func servicePath(home string) string { return filepath.Join(home, "service.sock") }

func socketAddress(home string) (string, error) {
	b, err := os.ReadFile(servicePath(home))
	if err != nil {
		return "", err
	}
	path := string(b)
	if !validServiceAddress(path) {
		return "", errors.New("后台地址无效")
	}
	return path, nil
}
func lockFile(home, name string, nonblocking bool) (*os.File, error) {
	f, err := os.OpenFile(filepath.Join(home, name), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = lockHandle(f, true, nonblocking); err != nil {
		_ = f.Close()
		return nil, err
	}
	return f, nil
}
func runService(root, home string, store keyStore) error {
	lock, err := lockFile(home, "service.lock", true)
	if err != nil {
		return err
	}
	defer lock.Close()
	app, err := newWorkbench(root, home, store)
	if err != nil {
		return err
	}
	defer app.shutdown()
	listener, err := listenLocal("service", "workbench")
	if err != nil {
		return err
	}
	defer listener.Close()
	address := listener.Addr().String()
	if err = app.recoverRuns(); err != nil {
		return err
	}
	server := rpc.NewServer()
	if err = server.RegisterName("Local", &workspaceService{app}); err != nil {
		return err
	}
	if err = writeAtomic(servicePath(home), []byte(address)); err != nil {
		return err
	}
	defer os.Remove(servicePath(home))
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer cancel()
	// Named pipes have no listener deadline. Serialize accepts and idle checks
	// here, so a connected client always keeps the service alive.
	type accepted struct {
		conn net.Conn
		err  error
	}
	incoming := make(chan accepted)
	go func() {
		for {
			conn, err := listener.Accept()
			select {
			case incoming <- accepted{conn, err}:
			case <-ctx.Done():
				if conn != nil {
					conn.Close()
				}
				return
			}
			if err != nil {
				return
			}
		}
	}()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	last := time.Now()
	for {
		select {
		case <-ctx.Done():
			return nil
		case result := <-incoming:
			if result.err != nil {
				return result.err
			}
			last = time.Now()
			app.clients.Add(1)
			go func() { defer app.clients.Add(-1); server.ServeConn(result.conn) }()
		case <-ticker.C:
			app.runMu.Lock()
			busy := len(app.tasks) > 0
			app.runMu.Unlock()
			job, _ := app.installStatus("")
			if busy || app.source.busy() || app.clients.Load() > 0 || job.Status == "running" {
				last = time.Now()
			} else if time.Since(last) >= idleTimeout {
				return nil
			}
		}
	}
}

type localClient struct {
	direct        *Workbench // in-process test host
	e2e           bool       // keep invocation-specific model overrides out of a new server
	legacy        atomic.Bool
	preSuites     atomic.Bool
	preAPI        atomic.Bool
	preCaseImport atomic.Bool
	preFlow       atomic.Bool
	preRuntime    atomic.Bool
	preSource     atomic.Bool
	preMatrix     atomic.Bool
	prePlanning   atomic.Bool
	root, home    string
	mu            sync.Mutex
	client        *rpc.Client
}

func (c *localClient) close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.client != nil {
		_ = c.client.Close()
		c.client = nil
	}
}
func (c *localClient) dial() (*rpc.Client, error) {
	path, err := socketAddress(c.home)
	if err != nil {
		return nil, err
	}
	conn, err := dialLocal(path, time.Second)
	if err != nil {
		return nil, err
	}
	client := rpc.NewClient(conn)
	_ = conn.SetDeadline(time.Now().Add(3 * time.Second))
	var reply LocalReply
	if err = client.Call("Local.Call", LocalRequest{Operation: "ping"}, &reply); err != nil || string(reply.Data) != serviceVersion {
		_ = client.Close()
		return nil, errors.New("后台版本不一致，请等待旧服务退出")
	}
	_ = conn.SetDeadline(time.Time{})
	c.legacy.Store(reply.Revision < 2)
	c.preSuites.Store(reply.Revision < 3)
	c.preAPI.Store(reply.Revision < 4)
	c.preCaseImport.Store(reply.Revision < 5)
	c.preFlow.Store(reply.Revision < 6)
	c.preRuntime.Store(reply.Revision < 7)
	c.preSource.Store(reply.Revision < 8)
	c.preMatrix.Store(reply.Revision < 9)
	c.prePlanning.Store(reply.Revision < 11)
	return client, nil
}
func (c *localClient) connect() (*rpc.Client, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.client != nil {
		return c.client, nil
	}
	if err := os.MkdirAll(c.home, 0700); err != nil {
		return nil, err
	}
	lock, err := lockFile(c.home, "start.lock", false)
	if err != nil {
		return nil, err
	}
	defer lock.Close()
	client, err := c.dial()
	if err != nil {
		exe, e := os.Executable()
		if e != nil {
			return nil, e
		}
		cmd := exec.Command(exe, "workbench-service")
		cmd.Dir = c.root
		cmd.Env = append(os.Environ(), "MIDSCENE_WORKBENCH_HOME="+c.home)
		if c.e2e {
			cmd.Env = cliEnvironment{}.apply(cmd.Env)
		}
		detachService(cmd)
		if err = cmd.Start(); err != nil {
			return nil, errors.New("后台服务启动失败")
		}
		// The child has no terminal or output pipe belonging to this client.
		// Wait asynchronously so a second starter cannot leave a zombie child.
		finished := make(chan struct{})
		go func() { _ = cmd.Wait(); close(finished) }()
		deadline := time.Now().Add(20 * time.Second)
		for time.Now().Before(deadline) {
			select {
			case <-finished:
				if client, err = c.dial(); err != nil {
					return nil, errors.New("无法启动工作台后台，请检查本机应用数据目录和工作区文件")
				}
			case <-time.After(40 * time.Millisecond):
				client, err = c.dial()
			}
			if err == nil {
				break
			}
		}
		if err != nil {
			return nil, errors.New("等待工作台后台连接超时")
		}
	}
	c.client = client
	return client, nil
}

type callError struct {
	code    int
	message string
}

func (e *callError) Error() string { return e.message }
func errorCode(err error) int {
	var coded *callError
	switch {
	case err == nil:
		return 0
	case errors.As(err, &coded):
		return coded.code
	case errors.Is(err, errPermission):
		return 3
	case errors.Is(err, errRuntime), errors.Is(err, errRuntimeBusy):
		return 6
	case errors.Is(err, errConflict):
		return 5
	default:
		return 2
	}
}
func (c *localClient) call(ctx context.Context, op string, in, out any) error {
	data, err := json.Marshal(in)
	if err != nil {
		return err
	}
	if c.direct != nil {
		var res LocalReply
		if err = (&workspaceService{c.direct}).Call(LocalRequest{Operation: op, Params: data}, &res); err != nil {
			return err
		}
		if res.Message != "" {
			return &callError{res.Code, res.Message}
		}
		if out == nil {
			return nil
		}
		return json.Unmarshal(res.Data, out)
	}
	client, err := c.connect()
	if err != nil {
		return err
	}
	if c.prePlanning.Load() {
		args, _ := in.(desktopArgs)
		trial := (op == "previewRun" || op == "startRun") && args.Request.Trial != nil
		if trial || (op == "runSettings" && args.RunSettings.ReplanningLimit != nil) {
			return errServiceUpgrade
		}
	}
	if c.preMatrix.Load() {
		// An old service silently discards unfamiliar case/suite fields. Do not let
		// it run without a requested assertion/profile or save incomplete edits.
		if strings.HasPrefix(op, "api.") || strings.HasPrefix(op, "visual.") || slices.Contains([]string{"metadata", "review", "previewBackup", "retry", "runSettings", "saveDataset", "deleteDataset", "saveShared", "quality", "coverage", "saveCase", "saveLogin", "saveSuite", "importCases", "restoreAssets", "previewRun", "startRun", "start", "setTimedSuite", "checkTimedSuites"}, op) {
			return errServiceUpgrade
		}
	}
	if c.preSource.Load() && strings.HasPrefix(op, "source.") {
		return errServiceUpgrade
	}
	if c.preRuntime.Load() && (op == "boardChanges" || strings.HasPrefix(op, "runtime.")) {
		return errServiceUpgrade
	}
	if c.preFlow.Load() {
		args, _ := in.(desktopArgs)
		if op == "api.flowSites" || op == "api.flow" || op == "api.saveFlow" || args.Suite.Flow || args.APIDebug.Flow != nil || len(args.Request.Flows) > 0 {
			return errServiceUpgrade
		}
	}
	if c.preCaseImport.Load() && op == "importCases" {
		return errServiceUpgrade
	}
	if c.preAPI.Load() {
		args, _ := in.(desktopArgs)
		if strings.HasPrefix(op, "api.") || args.Case.Mode == "api" || args.Suite.Browser == "api" || args.Request.Browser == "api" {
			return errServiceUpgrade
		}
	}
	if c.preSuites.Load() {
		switch op {
		case "setTimedSuite", "checkTimedSuites", "suggestRepair", "repairDraft", "previewBackup", "restoreAssets", "saveShared", "deleteShared", "versions", "historyPage", "recentResults", "insights", "runSettings", "videoUsage", "cleanVideos", "saveSuite", "deleteSuite", "saveEnvironment", "deleteEnvironment", "previewRun", "startRun":
			return errServiceUpgrade
		}
	}
	if c.legacy.Load() {
		// Never emulate an Agent search via the unrestricted desktop API or
		// let an older server silently ignore caller-specific model settings.
		a, _ := in.(agentInput)
		d, _ := in.(desktopArgs)
		if op == "search" || a.Op == "search_workbench" || len(d.Options.CLIEnv) != 0 {
			return errServiceUpgrade
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	var reply LocalReply
	pending := client.Go("Local.Call", LocalRequest{Operation: op, Params: data}, &reply, nil)
	select {
	case <-ctx.Done():
		return ctx.Err()
	case done := <-pending.Done:
		if done.Error != nil {
			c.mu.Lock()
			if c.client == client {
				_ = client.Close()
				c.client = nil
			}
			c.mu.Unlock()
			// A submission could already have taken effect. Retrying blindly may
			// duplicate paid browser actions. The next public call reconnects.
			return errors.New("工作台连接中断，请重新查询状态，提交时可复用 requestId")
		}
	}
	if reply.Message != "" {
		return &callError{reply.Code, reply.Message}
	}
	if out == nil {
		return nil
	}
	if err = json.Unmarshal(reply.Data, out); err == nil && c.prePlanning.Load() && !c.preMatrix.Load() {
		restoreTrialV9Reply(out)
	}
	return err
}
func localCall[T any](c *localClient, op string, input any) (T, error) {
	var out T
	err := c.call(context.Background(), op, input, &out)
	return out, err
}
func (s *workspaceService) Call(req LocalRequest, res *LocalReply) error {
	if req.Operation == "ping" {
		res.Revision = serviceRevision
		res.Data = []byte(serviceVersion)
		return nil
	}
	var value any
	var err error
	switch req.Operation {
	case "mcp", "cli":
		var input agentInput
		if json.Unmarshal(req.Params, &input) != nil {
			err = errors.New("参数格式无效")
		} else {
			value, err = s.w.agent(req.Operation, input)
		}
	default:
		var args desktopArgs
		if json.Unmarshal(req.Params, &args) != nil {
			err = errors.New("参数格式无效")
		} else {
			value, err = s.w.desktopCall(req.Operation, args)
		}
	}
	if err == nil {
		res.Data, err = json.Marshal(value)
	}
	if err != nil {
		res.Message = err.Error()
		res.Code = errorCode(err)
	}
	return nil
}

type desktopArgs struct {
	Quality                 QualityQuery
	SourceRule              SourceRule
	SourceRef               SourceRef
	Index                   int
	Numbers                 []int
	FlowSites               APIFlowSites
	Flow                    APIFlow
	CaseBundle              CaseBundle
	Timed                   TimedSuite
	Enabled                 bool
	Backup                  string
	RestoreSettings         bool
	APIImport               APIImport
	APIDebug                APIDebugInput
	APISecret               APISecretRef
	Shared                  SharedStep
	Dataset                 Dataset
	SharedReview            *SharedReview
	Metadata                []MetadataEdit
	Insights                InsightQuery
	History                 HistoryQuery
	RunSettings             RunSettings
	Before                  int64
	PassedOnly              bool
	Suite                   Suite
	Environment             SiteEnvironment
	Request                 LaunchRequest
	ID, BaseID, Key, Action string
	IDs                     []string
	Options                 launchOptions
	Case                    TestCase
	Provider                Provider
	Login                   LoginChange
	Model                   Model
	Project                 Project
	Settings                AgentSettings
	Search                  SearchQuery
	Review                  []ReviewItem
}

func (w *Workbench) desktopCall(op string, a desktopArgs) (any, error) {
	ctx := context.Background()
	switch op {
	case "source.choose", "source.check":
		return w.sourceFolders(a.IDs, op == "source.choose")
	case "source.save":
		return w.saveProject(a.Project, a.ID, &a.SourceRule)
	case "source.analyze":
		return nil, w.analyzeSource(a.ID, a.BaseID)
	case "source.context":
		_, record, rule, err := w.sourceRecord(a.SourceRef)
		if err != nil {
			return nil, err
		}
		return sourceSnippet(rule, record, a.Index, 10)
	case "source.preview":
		return w.previewSourceAI(a.SourceRef)
	case "source.confirm":
		return nil, w.confirmSourceAI(ctx, a.SourceRef, a.Key, a.Numbers)
	case "boardChanges":
		return w.boardChanges(a.ID), nil
	case "runtime.status", "runtime.check":
		if op == "runtime.check" {
			lease, err := w.runtimeLease(false)
			if err != nil {
				return nil, err
			}
			defer lease.Close()
		}
		return w.runtimeInfo(ctx, op == "runtime.check"), nil
	case "runtime.install":
		return w.installRuntime(a.ID)
	case "runtime.progress":
		return w.installStatus(a.ID)
	case "runtime.cancel":
		return nil, w.cancelInstall(a.ID)
	case "runtime.node":
		return nil, w.setNode(a.ID)
	case "api.authorizeFile":
		return w.grantUpload(a.ID, a.BaseID)
	case "api.flowSites":
		return nil, w.saveAPIFlowSites(a.FlowSites)
	case "api.flow":
		return w.apiFlow(a.Flow.Ref)
	case "api.saveFlow":
		return w.saveAPIFlow(a.Flow)
	case "api.document":
		return readAPIDocument(ctx, a.ID, a.BaseID)
	case "api.import":
		return w.importAPI(a.APIImport)
	case "importCases":
		return w.importCases(a.CaseBundle, a.Enabled, a.ID)
	case "api.secret":
		return w.apiSecret(a.APISecret, a.Action, a.Key)
	case "api.target":
		_, target, err := w.apiDebugTarget(a.APIDebug)
		return target, err
	case "api.debug":
		return w.debugAPI(a.APIDebug)
	case "api.cancel":
		w.stopDebugAPI(a.ID)
		return nil, nil
	case "setTimedSuite":
		return nil, w.setTimedSuite(a.Timed, a.Enabled)
	case "checkTimedSuites":
		return nil, w.checkTimedSuites(time.Now())
	case "suggestRepair":
		return w.suggestRepair(a.ID, a.BaseID)
	case "repairDraft":
		return w.repairDraft(a.ID, a.BaseID, a.Key, a.Action)
	case "previewBackup", "restoreAssets":
		return w.restoreAssets(a.Backup, a.Key, op == "restoreAssets", a.RestoreSettings)
	case "saveShared":
		return w.saveShared(a.Shared, a.SharedReview)
	case "metadata":
		return nil, w.updateMetadata(a.Metadata)
	case "saveDataset":
		return w.saveDataset(a.Dataset, a.SharedReview)
	case "deleteDataset":
		return nil, w.deleteDataset(a.ID)
	case "deleteShared":
		return nil, w.deleteShared(a.ID)
	case "versions":
		return w.versions(a.ID), nil
	case "visual.approve":
		return nil, w.approveVisual(a.ID, a.Index, a.Key)
	case "visual.image":
		return w.visualImage(a.ID, a.Index, a.Action)
	case "quality":
		return w.quality(a.Quality)
	case "coverage":
		return w.coverage(a.ID)
	case "insights":
		return w.insights(a.Insights)
	case "historyPage":
		return w.historyPage(a.History)
	case "recentResults":
		return w.recentResults()
	case "runSettings":
		return nil, w.saveRunSettings(a.RunSettings)
	case "videoUsage", "cleanVideos":
		return w.videos(a.Before, a.PassedOnly, op == "cleanVideos", a.Key)
	case "saveSuite":
		return w.saveSuite(a.Suite)
	case "deleteSuite":
		return nil, w.removePreset(a.ID, false)
	case "saveEnvironment":
		return w.saveEnvironment(a.Environment)
	case "deleteEnvironment":
		return nil, w.removePreset(a.ID, true)
	case "previewRun":
		return w.preview(a.Request)
	case "startRun":
		if a.Request.PreviewKey == "" {
			return nil, errors.New("请先预览运行条件")
		}
		opts, err := w.requestOptions(a.Request)
		if err != nil {
			return nil, err
		}
		return w.submit(opts)
	case "library":
		s := w.Library()
		if !a.Enabled {
			s.Sources = nil
		}
		s.Drafts = nil
		s.Versions = nil
		return s, nil
	case "current":
		return w.Current(), nil
	case "board":
		return w.board(), nil
	case "history":
		return w.History()
	case "search":
		return w.search(a.Search, false)
	case "run":
		if a.Enabled {
			return w.sourceDetail(a.ID)
		}
		return w.findRun(a.ID)
	case "start":
		o := a.Options
		if !slices.Contains([]string{"desktop", "e2e"}, o.Source) {
			return nil, errors.New("无效的任务来源")
		}
		return w.submit(o)
	case "stop":
		return nil, w.StopRun(a.ID)
	case "retry":
		r, err := w.findRun(a.ID)
		if err != nil {
			return nil, err
		}
		o, err := w.retryOptions(r, "desktop")
		if err != nil {
			return nil, err
		}
		return w.submit(o)
	case "diagnose":
		return w.diagnose(a.ID, a.BaseID, false)
	case "drafts":
		return append([]Draft{}, w.Library().Drafts...), nil
	case "review":
		return nil, w.review(a.Review, a.Action)
	case "audit":
		return w.auditEntries(), nil
	case "configure":
		return nil, w.configure(a.Settings, false)
	case "initialize":
		return nil, w.configure(a.Settings, true)
	case "saveCase":
		return w.SaveCase(a.Case)
	case "saveLogin":
		return w.SaveCaseWithLogin(a.Case, a.Login)
	case "deleteCase":
		return nil, w.DeleteCase(a.ID)
	case "saveProject":
		return w.SaveProject(a.Project, a.ID)
	case "deleteProject":
		return nil, w.DeleteProject(a.ID)
	case "moveCases":
		return nil, w.MoveCases(a.IDs, a.ID)
	case "saveProvider":
		return w.SaveProvider(a.Provider, a.Key)
	case "deleteProvider":
		return nil, w.DeleteProvider(a.ID)
	case "selectModel":
		return nil, w.SelectModel(a.ID)
	case "environment":
		return w.Environment(), nil
	case "checkEnvironment":
		return w.checkEnvironment(ctx, a.Options.CLIEnv)
	case "fetch":
		return w.FetchModels(ctx, a.Provider, a.Key)
	case "check":
		return w.CheckModel(ctx, a.Provider, a.Key, a.Model)
	case "detect":
		return w.DetectProtocol(ctx, a.Provider, a.Key, a.ID)
	}
	return nil, errors.New("不支持的本机操作")
}
