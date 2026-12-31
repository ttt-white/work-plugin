package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/egoist/mygo"
)

// Only this explicitly typed facade is bound to the desktop. Dialogs and
// media stay in the UI process. All mutable workspace state lives in service.
type Desktop struct {
	computer computerSession
	captures sync.Map
	client   *localClient
	media    *Workbench
	updates  appUpdater
}

func (d *Desktop) invoke(op string, in desktopArgs) error {
	return d.client.call(context.Background(), op, in, nil)
}
func (d *Desktop) Library() (Workspace, error) {
	s, err := localCall[Workspace](d.client, "library", desktopArgs{Enabled: true})
	s.LegacyPlanning = d.client.prePlanning.Load()
	return s, err
}
func (d *Desktop) Environment() (EnvInfo, error) {
	return localCall[EnvInfo](d.client, "environment", desktopArgs{})
}
func (d *Desktop) SaveCase(c TestCase) (TestCase, error) {
	return localCall[TestCase](d.client, "saveCase", desktopArgs{Case: c})
}
func (d *Desktop) SaveCaseWithLogin(c TestCase, change LoginChange) (TestCase, error) {
	return localCall[TestCase](d.client, "saveLogin", desktopArgs{Case: c, Login: change})
}
func (d *Desktop) DeleteCase(id string) error { return d.invoke("deleteCase", desktopArgs{ID: id}) }
func (d *Desktop) MoveCases(ids []string, projectID string) error {
	return d.invoke("moveCases", desktopArgs{IDs: ids, ID: projectID})
}
func (d *Desktop) SaveProject(p Project, wrapID string) (Project, error) {
	return localCall[Project](d.client, "saveProject", desktopArgs{Project: p, ID: wrapID})
}
func (d *Desktop) DeleteProject(id string) error {
	return d.invoke("deleteProject", desktopArgs{ID: id})
}
func (d *Desktop) SaveProvider(p Provider, key string) (Provider, error) {
	return localCall[Provider](d.client, "saveProvider", desktopArgs{Provider: p, Key: key})
}
func (d *Desktop) DeleteProvider(id string) error {
	return d.invoke("deleteProvider", desktopArgs{ID: id})
}
func (d *Desktop) SelectModel(ref string) error { return d.invoke("selectModel", desktopArgs{ID: ref}) }
func (d *Desktop) FetchModels(ctx context.Context, p Provider, key string) ([]string, error) {
	var out []string
	err := d.client.call(ctx, "fetch", desktopArgs{Provider: p, Key: key}, &out)
	return out, err
}
func (d *Desktop) DetectProtocol(ctx context.Context, p Provider, key, modelID string) ([]Check, error) {
	var out []Check
	err := d.client.call(ctx, "detect", desktopArgs{Provider: p, Key: key, ID: modelID}, &out)
	return out, err
}
func (d *Desktop) CheckModel(ctx context.Context, p Provider, key string, m Model) ([]Check, error) {
	var out []Check
	err := d.client.call(ctx, "check", desktopArgs{Provider: p, Key: key, Model: m}, &out)
	return out, err
}
func (d *Desktop) CheckEnvironment(ctx context.Context) ([]Check, error) {
	var out []Check
	err := d.client.call(ctx, "checkEnvironment", desktopArgs{}, &out)
	return out, err
}
func (d *Desktop) Current() (*Run, error) { return localCall[*Run](d.client, "current", desktopArgs{}) }
func (d *Desktop) Board() (TaskBoard, error) {
	return localCall[TaskBoard](d.client, "board", desktopArgs{})
}
func (d *Desktop) History() ([]Run, error) {
	return localCall[[]Run](d.client, "history", desktopArgs{})
}
func (d *Desktop) Search(query SearchQuery) (SearchPage, error) {
	page, err := localCall[SearchPage](d.client, "search", desktopArgs{Search: query})
	if !errors.Is(err, errServiceUpgrade) || d.media == nil {
		return page, err
	}
	// The original desktop service already exposes these snapshots. Keep the
	// search UI usable during an upgrade without restarting an active batch.
	board, err := d.Board()
	if err != nil {
		return page, err
	}
	s, err := d.Library()
	if err != nil {
		return page, err
	}
	if query.Kind == "" || query.Kind == "draft" {
		s.Drafts, err = d.Drafts()
		if err != nil {
			return page, err
		}
	}
	// A legacy service cannot update this process's in-memory run index.
	if (query.Kind == "" || query.Kind == "run") && strings.TrimSpace(query.Query) == "" {
		d.media.invalidateSummaries()
	}
	return d.media.searchIn(query, false, s, board.Revision, board.Active)
}
func (d *Desktop) Start(ids []string, browser string, smoke bool, workers int) (Run, error) {
	return localCall[Run](d.client, "start", desktopArgs{Options: launchOptions{IDs: ids, Browser: browser, Smoke: smoke, Workers: workers, Source: "desktop"}})
}
func (d *Desktop) StopRun(id string) error { return d.invoke("stop", desktopArgs{ID: id}) }
func (d *Desktop) RetryFailed(id string) (Run, error) {
	return localCall[Run](d.client, "retry", desktopArgs{ID: id})
}
func (d *Desktop) Diagnose(id, baseID string) ([]Finding, error) {
	return localCall[[]Finding](d.client, "diagnose", desktopArgs{ID: id, BaseID: baseID})
}
func (d *Desktop) Drafts() ([]Draft, error) {
	return localCall[[]Draft](d.client, "drafts", desktopArgs{})
}
func (d *Desktop) Review(items []ReviewItem, action string) error {
	return d.invoke("review", desktopArgs{Review: items, Action: action})
}
func (d *Desktop) InitializeLimit(workers int) error {
	return d.invoke("initialize", desktopArgs{Settings: AgentSettings{Workers: workers}})
}
func (d *Desktop) Configure(settings AgentSettings) error {
	return d.invoke("configure", desktopArgs{Settings: settings})
}
func (d *Desktop) Audit() ([]AuditEntry, error) {
	return localCall[[]AuditEntry](d.client, "audit", desktopArgs{})
}
func (d *Desktop) ExportYAML(name, source string) (bool, error) {
	return d.media.ExportYAML(name, source)
}
func (d *Desktop) MediaURL(id, kind string, index int) (string, error) {
	return d.media.MediaURL(id, kind, index)
}
func (d *Desktop) Screenshot(id string, index int) (string, error) {
	return d.media.Screenshot(id, index)
}
func (d *Desktop) FrameImage(id, image string) (string, error) { return d.media.FrameImage(id, image) }
func (d *Desktop) Replay(ctx context.Context, id string) ([]Frame, error) {
	return d.media.Replay(ctx, id)
}
func (d *Desktop) GeneratedScript(ctx context.Context, id string, index int) (string, error) {
	return d.media.GeneratedScript(ctx, id, index)
}

type Setup struct {
	Codex  string `json:"codex"`
	Claude string `json:"claude"`
	MCP    string `json:"mcp"`
	CLI    string `json:"cli"`
}

func quoteShell(s string) string { return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'" }
func (d *Desktop) Setup() (Setup, error) {
	exe, err := os.Executable()
	if err != nil {
		return Setup{}, err
	}
	entry := map[string]any{"command": exe, "args": []string{"mcp"}}
	prefix := ""
	if os.Getenv("MIDSCENE_WORKBENCH_HOME") != "" {
		entry["env"] = map[string]string{"MIDSCENE_WORKBENCH_HOME": d.client.home}
		prefix = "MIDSCENE_WORKBENCH_HOME=" + quoteShell(d.client.home) + " "
	}
	data, err := json.MarshalIndent(map[string]any{"mcpServers": map[string]any{"midscene": entry}}, "", "  ")
	if err != nil {
		return Setup{}, err
	}
	if runtime.GOOS == "windows" {
		return windowsSetup(exe, d.client.home, prefix != "", string(data)), nil
	}
	command := quoteShell(exe) + " mcp"
	if prefix != "" {
		command = "/usr/bin/env " + prefix + command
	}
	cli := "cd " + quoteShell(filepath.Clean(d.client.root)) + " && " + prefix + "pnpm agent doctor --json"
	if packagedRuntime(exe) != "" {
		cli = prefix + quoteShell(exe) + " agent doctor --json"
	}
	return Setup{Codex: "codex mcp add midscene -- " + command, Claude: "claude mcp add --transport stdio midscene -- " + command, MCP: string(data), CLI: cli}, nil
}

// PowerShell single-quoted strings double embedded apostrophes. A pipeline
// also makes PowerShell wait for the GUI-subsystem executable to exit.
func windowsSetup(exe, home string, custom bool, config string) Setup {
	quote := func(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }
	args, prefix := "", ""
	if custom {
		args = " --env " + quote("MIDSCENE_WORKBENCH_HOME="+home)
		prefix = "$env:MIDSCENE_WORKBENCH_HOME = " + quote(home) + "; "
	}
	command := " -- " + quote(exe) + " mcp"
	return Setup{Codex: "codex mcp add midscene" + args + command, Claude: "claude mcp add --transport stdio" + args + " midscene" + command, MCP: config, CLI: prefix + "& " + quote(exe) + " agent doctor --json | Out-Host"}
}
func (d *Desktop) SaveSuite(row Suite) (Suite, error) {
	return localCall[Suite](d.client, "saveSuite", desktopArgs{Suite: row})
}
func (d *Desktop) DeleteSuite(id string) error { return d.invoke("deleteSuite", desktopArgs{ID: id}) }
func (d *Desktop) SaveEnvironment(row SiteEnvironment) (SiteEnvironment, error) {
	return localCall[SiteEnvironment](d.client, "saveEnvironment", desktopArgs{Environment: row})
}
func (d *Desktop) DeleteEnvironment(id string) error {
	return d.invoke("deleteEnvironment", desktopArgs{ID: id})
}
func (d *Desktop) PreviewRun(in LaunchRequest) (RunPreview, error) {
	preview, err := localCall[RunPreview](d.client, "previewRun", desktopArgs{Request: in})
	if d.useTrialV9(in, err) {
		return d.previewTrialV9(in)
	}
	return preview, err
}
func (d *Desktop) StartRun(in LaunchRequest) (Run, error) {
	run, err := localCall[Run](d.client, "startRun", desktopArgs{Request: in})
	if d.useTrialV9(in, err) {
		return d.startTrialV9(in)
	}
	return run, err
}
func (d *Desktop) RunDetail(id string) (Run, error) {
	return localCall[Run](d.client, "run", desktopArgs{ID: id, Enabled: true})
}
func (d *Desktop) HistoryPage(q HistoryQuery) (HistoryPage, error) {
	page, err := localCall[HistoryPage](d.client, "historyPage", desktopArgs{History: q})
	if errors.Is(err, errServiceUpgrade) && d.media != nil {
		q.Refresh = true
		return d.media.historyPage(q)
	}
	return page, err
}
func (d *Desktop) RecentResults() (RecentResults, error) {
	recent, err := localCall[RecentResults](d.client, "recentResults", desktopArgs{})
	if err == nil && d.client.prePlanning.Load() && !d.client.preMatrix.Load() {
		return d.filterTrialsV9(recent)
	}
	if errors.Is(err, errServiceUpgrade) && d.media != nil {
		d.media.invalidateSummaries()
		return d.media.recentResults()
	}
	return recent, err
}
func (d *Desktop) SaveRunSettings(settings RunSettings) error {
	return d.invoke("runSettings", desktopArgs{RunSettings: settings})
}
func (d *Desktop) VideoUsage(before int64, passedOnly bool) (VideoUsage, error) {
	return localCall[VideoUsage](d.client, "videoUsage", desktopArgs{Before: before, PassedOnly: passedOnly})
}
func (d *Desktop) CleanVideos(before int64, passedOnly bool, previewKey string) (VideoUsage, error) {
	return localCall[VideoUsage](d.client, "cleanVideos", desktopArgs{Before: before, PassedOnly: passedOnly, Key: previewKey})
}
func (d *Desktop) Insights(q InsightQuery) (InsightPage, error) {
	return localCall[InsightPage](d.client, "insights", desktopArgs{Insights: q})
}
func (d *Desktop) SaveSharedStep(row SharedStep) (SharedStep, error) {
	return localCall[SharedStep](d.client, "saveShared", desktopArgs{Shared: row})
}
func (d *Desktop) DeleteSharedStep(id string) error {
	return d.invoke("deleteShared", desktopArgs{ID: id})
}
func (d *Desktop) CaseVersions(id string) ([]CaseRevision, error) {
	return localCall[[]CaseRevision](d.client, "versions", desktopArgs{ID: id})
}

func (d *Desktop) SaveAPIFlowSites(sites APIFlowSites) error {
	return d.invoke("api.flowSites", desktopArgs{FlowSites: sites})
}
func (d *Desktop) APIFlow(ref APIFlowRef) (APIFlow, error) {
	return localCall[APIFlow](d.client, "api.flow", desktopArgs{Flow: APIFlow{Ref: ref}})
}
func (d *Desktop) SaveAPIFlow(flow APIFlow) (APIFlow, error) {
	return localCall[APIFlow](d.client, "api.saveFlow", desktopArgs{Flow: flow})
}
func (d *Desktop) PreviewAPIDocument(source, raw string) (APIDocument, error) {
	return localCall[APIDocument](d.client, "api.document", desktopArgs{ID: source, BaseID: raw})
}
func (d *Desktop) ImportAPICases(input APIImport) (APIImportResult, error) {
	return localCall[APIImportResult](d.client, "api.import", desktopArgs{APIImport: input})
}
func (d *Desktop) ManageAPISecret(ref APISecretRef, action, value string) (bool, error) {
	return localCall[bool](d.client, "api.secret", desktopArgs{APISecret: ref, Action: action, Key: value})
}
func (d *Desktop) PreviewAPIRequest(input APIDebugInput) (APITarget, error) {
	return localCall[APITarget](d.client, "api.target", desktopArgs{APIDebug: input})
}
func (d *Desktop) SendAPIRequest(input APIDebugInput) (APIResponse, error) {
	return localCall[APIResponse](d.client, "api.debug", desktopArgs{APIDebug: input})
}
func (d *Desktop) CancelAPIRequest(id string) error {
	return d.invoke("api.cancel", desktopArgs{ID: id})
}
func (d *Desktop) BoardChanges(version string) (BoardUpdate, error) {
	update, err := localCall[BoardUpdate](d.client, "boardChanges", desktopArgs{ID: version})
	if errors.Is(err, errServiceUpgrade) {
		board, err := d.Board()
		return BoardUpdate{Board: &board}, err
	}
	return update, err
}
func (d *Desktop) RuntimeStatus() (RuntimeInfo, error) {
	return localCall[RuntimeInfo](d.client, "runtime.status", desktopArgs{})
}
func (d *Desktop) CheckRuntime() (RuntimeInfo, error) {
	return localCall[RuntimeInfo](d.client, "runtime.check", desktopArgs{})
}
func (d *Desktop) InstallRuntime(component string) (RuntimeInstall, error) {
	return localCall[RuntimeInstall](d.client, "runtime.install", desktopArgs{ID: component})
}
func (d *Desktop) RuntimeInstallStatus(id string) (RuntimeInstall, error) {
	return localCall[RuntimeInstall](d.client, "runtime.progress", desktopArgs{ID: id})
}
func (d *Desktop) CancelRuntimeInstall(id string) error {
	return d.invoke("runtime.cancel", desktopArgs{ID: id})
}
func (d *Desktop) ChooseNode(automatic bool) error {
	path := ""
	if !automatic {
		files, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Title: nodePickerTitle, ShowHiddenFiles: true})
		if err != nil || len(files) == 0 {
			return err
		}
		path = files[0]
	}
	return d.invoke("runtime.node", desktopArgs{ID: path})
}
func (d *Desktop) OpenNodeDownload() error {
	return mygo.Shell.OpenExternal("https://nodejs.org/zh-cn/download")
}
