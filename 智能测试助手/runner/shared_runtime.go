//go:build workrunner

package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Only dependencies are shared. Project assets, credentials and reports retain
// their original per-scope homes. The filesystem lease covers all sessions.
var sharedInstallers sync.Map
var sharedNodeCandidates = nodeCandidates
var sharedModuleRoots = moduleRoots

func sharedRuntimeHome() string {
	if config, err := os.UserConfigDir(); err == nil {
		return filepath.Join(config, "Work", "testing-runtime")
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".config", "Work", "testing-runtime")
	}
	return ""
}

// The Worker and Go sidecar use one cross-process install lock. Running tests
// keep their existing install directories while new active pointers commit.
type sharedInstallOwner struct {
	PID       int    `json:"pid"`
	CreatedAt int64  `json:"createdAt"`
	Token     string `json:"token"`
}

func (w *Workbench) sharedInstallLock(ctx context.Context) (func(), error) {
	if w.work == nil {
		return func() {}, nil
	}
	home := w.runtimeHome()
	if home == "" {
		return nil, errors.New("无法定位共享测试组件目录")
	}
	if err := os.MkdirAll(home, 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(home, ".install-lock")
	ownerFile := filepath.Join(path, "owner.json")
	owner := sharedInstallOwner{os.Getpid(), time.Now().UnixMilli(), rand.Text()}
	readOwner := func() sharedInstallOwner {
		var current sharedInstallOwner
		raw, _ := os.ReadFile(ownerFile)
		_ = json.Unmarshal(raw, &current)
		return current
	}
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		err := os.Mkdir(path, 0700)
		if err == nil {
			raw, _ := json.Marshal(owner)
			if err = os.WriteFile(ownerFile, raw, 0600); err != nil {
				_ = os.RemoveAll(path)
				return nil, err
			}
			return func() {
				if readOwner().Token == owner.Token {
					_ = os.RemoveAll(path)
				}
			}, nil
		}
		if !os.IsExist(err) {
			return nil, err
		}
		previous := readOwner()
		stale := previous.PID > 0 && !sharedProcessAlive(previous.PID)
		if previous.PID <= 0 {
			info, statErr := os.Stat(path)
			stale = statErr == nil && time.Since(info.ModTime()) > 10*time.Minute
		}
		if stale && readOwner() == previous {
			_ = os.RemoveAll(path)
			continue
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(200 * time.Millisecond):
		}
	}
}

func (w *Workbench) runtimeInstaller() *runtimeInstaller {
	if w.work == nil {
		return &w.installer
	}
	value, _ := sharedInstallers.LoadOrStore(w.runtimeHome(), &runtimeInstaller{})
	return value.(*runtimeInstaller)
}
func (w *Workbench) sharedNode(ctx context.Context) (string, string, bool) {
	_ = os.MkdirAll(w.runtimeHome(), 0700)
	for _, path := range sharedNodeCandidates() {
		if !filepath.IsAbs(path) || !executable(path) {
			continue
		}
		version := strings.TrimPrefix(toolOutput(ctx, w.runtimeHome(), path, path, "--version"), "v")
		if compareVersions(version, strconv.Itoa(verified.Node)) >= 0 {
			return path, version, false
		}
	}
	path := filepath.Join(w.root, "tools", nodeName)
	version := strings.TrimPrefix(toolOutput(ctx, w.runtimeHome(), path, path, "--version"), "v")
	return path, version, false
}
func activeShared(home, component, version string) string {
	versions, _ := os.ReadDir(filepath.Join(home, "runtime", component))
	slices.SortFunc(versions, func(a, b os.DirEntry) int { return compareVersions(b.Name(), a.Name()) })
	for _, entry := range versions {
		if !entry.IsDir() {
			continue
		}
		candidate := readSharedPointer(home, component, entry.Name())
		if component == "playwright" {
			if compareVersions(packageVersion(filepath.Join(candidate, "node_modules", "playwright")), version) >= 0 {
				return candidate
			}
		} else if componentMatches(candidate, component) {
			return candidate
		}
	}
	return ""
}
func readSharedPointer(home, component, version string) string {
	dir := filepath.Join(home, "runtime", component, version)
	raw, _ := os.ReadFile(filepath.Join(dir, "active"))
	name := string(raw)
	if !strings.HasPrefix(name, "install-") || filepath.Base(name) != name {
		return ""
	}
	return filepath.Join(dir, name)
}
func moduleRoots(node, home string) []string {
	roots := []string{filepath.Join(filepath.Dir(filepath.Dir(node)), "lib"), filepath.Dir(node)}
	if npm := npmPath(node); npm != "" {
		global := toolOutput(context.Background(), home, node, npm, "root", "-g")
		if filepath.IsAbs(global) && filepath.Base(global) == "node_modules" && !strings.ContainsAny(global, "\n\r") {
			roots = append([]string{filepath.Dir(global)}, roots...)
		}
	}
	// Finder and other desktop launchers do not inherit shell version-manager
	// setup. Packages may belong to another installed Node prefix.
	for _, candidate := range sharedNodeCandidates() {
		if filepath.IsAbs(candidate) && executable(candidate) {
			roots = append(roots, filepath.Join(filepath.Dir(filepath.Dir(candidate)), "lib"), filepath.Dir(candidate))
		}
	}
	return uniqueRuntimePaths(roots)
}
func uniqueRuntimePaths(paths []string) []string {
	seen := map[string]bool{}
	result := []string{}
	for _, path := range paths {
		if filepath.IsAbs(path) && !seen[path] {
			seen[path] = true
			result = append(result, path)
		}
	}
	return result
}
func localRuntimeHomes() []string {
	// Read dependency pointers only. Never import another application's
	// workspace, providers, credentials, browser profiles or reports.
	if config, err := os.UserConfigDir(); err == nil {
		return []string{filepath.Join(config, "Midscene Workbench")}
	}
	return nil
}
func localSharedComponent(component, version string) string {
	for _, home := range localRuntimeHomes() {
		if path := activeShared(home, component, version); path != "" {
			return path
		}
	}
	return ""
}
func (w *Workbench) sharedComponent(component string) string {
	node, _, _ := w.sharedNode(context.Background())
	for _, root := range sharedModuleRoots(node, w.runtimeHome()) {
		if componentMatches(root, component) {
			return root
		}
	}
	version := verified.Base
	if component == "midscene" {
		version = verified.Midscene
	}
	if local := localSharedComponent(component, version); local != "" {
		return local
	}
	installed := activeShared(w.runtimeHome(), component, version)
	if componentMatches(installed, component) {
		return installed
	}
	return filepath.Join(w.root, "tools", component)
}
func (w *Workbench) sharedPaths(node string) runtimePaths {
	return runtimePaths{node: node, base: w.sharedComponent("base"), sdk: w.sharedComponent("midscene"), loader: filepath.Join(w.root, "e2e", "runtime-loader.mjs"), sharedHome: w.runtimeHome(), fallback: filepath.Join(w.root, "tools")}
}
func (p *runtimePaths) locateSharedNPM(ctx context.Context) {
	p.npm = npmPath(p.node)
	// Keep newer local modules first; private installs never modify npm -g.
	candidates := []string{}
	for _, root := range sharedModuleRoots(p.node, p.sharedHome) {
		candidates = append(candidates, filepath.Join(root, "node_modules", "playwright"))
	}
	if local := localSharedComponent("playwright", verified.Playwright); local != "" {
		candidates = append(candidates, filepath.Join(local, "node_modules", "playwright"))
	}
	installed := activeShared(p.sharedHome, "playwright", verified.Playwright)
	if installed != "" {
		candidates = append(candidates, filepath.Join(installed, "node_modules", "playwright"))
	}
	candidates = append(candidates, filepath.Join(p.fallback, "node_modules", "playwright"))
	p.playwright = ""
	for _, candidate := range candidates {
		if fileExists(filepath.Join(candidate, "cli.js")) && compareVersions(packageVersion(candidate), verified.Playwright) >= 0 {
			p.playwright = candidate
			return
		}
	}
}
func (w *Workbench) installSharedPlaywright(ctx context.Context, p runtimePaths, progress func(int)) error {
	if compareVersions(packageVersion(p.playwright), verified.Playwright) >= 0 {
		return w.verifyInstall(ctx, p, "playwright")
	}
	if p.npm == "" {
		return missing("npm")
	}
	dir := w.runtimeDir("playwright")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	next, err := os.MkdirTemp(dir, "install-")
	if err != nil {
		return err
	}
	active := false
	defer func() {
		if !active {
			_ = os.RemoveAll(next)
		}
	}()
	if err = writeJSON(filepath.Join(next, "package.json"), workMap{"private": true, "dependencies": workMap{"playwright": verified.Playwright}}); err != nil {
		return err
	}
	if err = installCommand(ctx, p, next, progress, p.npm, "install", "--ignore-scripts", "--no-audit", "--no-fund"); err != nil {
		return err
	}
	p.playwright = filepath.Join(next, "node_modules", "playwright")
	if compareVersions(packageVersion(p.playwright), verified.Playwright) < 0 {
		return errComponentVersion
	}
	if err = w.verifyInstall(ctx, p, "playwright"); err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err = writeAtomic(filepath.Join(dir, "active"), []byte(filepath.Base(next))); err != nil {
		return err
	}
	active = true
	return nil
}
func (v *workSession) sharedRuntime(ctx context.Context, p workPacket, a workArgs) (any, error) {
	w := v.w
	node, version, _ := w.selectNode(ctx)
	paths := w.paths(node)
	paths.locateNPM(ctx, w.runtimeHome())
	nodeOK := compareVersions(version, strconv.Itoa(verified.Node)) >= 0
	components := []workMap{}
	add := func(id, name, minimum, actual, path string, ready bool) {
		source := "local"
		if strings.HasPrefix(path, filepath.Join(w.runtimeHome(), "runtime")+string(os.PathSeparator)) || strings.HasPrefix(path, filepath.Join(w.root, "tools")+string(os.PathSeparator)) {
			source = "shared"
		}
		state := "missing"
		if ready {
			state = "ready"
		} else if actual != "" {
			state = "update"
		}
		components = append(components, workMap{"id": id, "name": name, "minimumVersion": minimum, "version": actual, "path": path, "source": source, "status": state})
	}
	add("node", "Node.js", strconv.Itoa(verified.Node)+".0.0", version, node, nodeOK)
	available := map[string]bool{}
	pwOK := nodeOK && compareVersions(packageVersion(paths.playwright), verified.Playwright) >= 0
	if pwOK {
		probe := paths
		probe.base = ""
		probe.sdk = ""
		items, err := w.probe(ctx, probe, "playwright")
		pwOK = err == nil
		for key, b := range items {
			available[key] = b.Ready
		}
	}
	add("playwright", "Playwright", verified.Playwright, packageVersion(paths.playwright), paths.playwright, pwOK)
	ready := nodeOK && pwOK
	for _, id := range []string{"base", "midscene"} {
		path, minimum, actual := paths.base, verified.Base, ""
		if id == "midscene" {
			path = paths.sdk
			minimum = verified.Midscene
			actual = packageVersion(filepath.Join(path, "node_modules", "@midscene", "core"))
		} else {
			actual = packageVersion(filepath.Join(path, "node_modules", "js-yaml")) + "-" + packageVersion(filepath.Join(path, "node_modules", "dotenv"))
		}
		ok := nodeOK && componentMatches(path, id)
		if ok {
			probe := paths
			if id == "base" {
				probe.sdk = ""
				probe.playwright = ""
			} else {
				probe.base = ""
			}
			_, err := w.probe(ctx, probe, id)
			ok = err == nil
		}
		add(id, id, minimum, actual, path, ok)
		ready = ready && ok
	}
	info := workMap{"tools": ready, "shared": true, "node": verified.Node, "nodeVersion": version, "playwright": packageVersion(paths.playwright), "midscene": packageVersion(filepath.Join(paths.sdk, "node_modules", "@midscene", "core")), "ego": egoBinary() != "", "limit": cap(v.server.slots), "browsers": available, "components": components}
	if p.Method != "testing.runtime.ensure" {
		return info, nil
	}
	component := a.Component
	if component != "tools" && component != "playwright" && component != "base" && component != "midscene" && component != "chromium" && component != "chromium-headless-shell" && component != "firefox" && component != "webkit" && component != "ffmpeg" {
		return nil, workInvalid
	}
	localBrowser := available["chrome"] || available["msedge"] || component == "chromium-headless-shell" && available["chromium"]
	if component == "tools" && ready || available[component] || (component == "chromium" || component == "chromium-headless-shell") && localBrowser {
		return info, nil
	}
	if !p.Approved {
		return workApproval("安装共享运行组件", "优先使用本机达到最低版本的组件，只补充缺失或过低的组件。安装到本地公共运行目录，所有测试插件共用，不修改全局 npm。", "")
	}
	if !nodeOK {
		return nil, errors.New("共享 Node.js 不可用，请在运行环境重新准备组件")
	}
	if component == "tools" {
		component = "all"
	}
	return w.installRuntime(component)
}
