package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	runtimedata "example.com/test/runtime"
)

var verified = func() (v struct {
	Node                       int
	Playwright, Base, Midscene string
}) {
	if err := json.Unmarshal(runtimedata.Manifest, &v); err != nil {
		panic(err)
	}
	return
}()
var errRuntime = errors.New("[RUNTIME_MISSING]")
var errRuntimeBusy = errors.New("[RUNTIME_BUSY] 正在安装组件或使用执行环境，请稍后重试")

// A shared lease also covers the desktop's recorder and legacy report parser,
// which live outside the service. No install or Node switch during those calls.
func (w *Workbench) runtimeLease(exclusive bool) (*os.File, error) {
	if err := os.MkdirAll(w.runtimeHome(),0700); err != nil { return nil,err }; f, err := os.OpenFile(filepath.Join(w.runtimeHome(), "runtime.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err = lockHandle(f, exclusive, true); err != nil {
		f.Close()
		return nil, errRuntimeBusy
	}
	return f, nil
}
func (w *Workbench) runtimeHome() string {
 if w.work != nil {return sharedRuntimeHome()}; return w.home
}
func (w *Workbench) external() bool {
	return filepath.Base(w.root) == "runner" && fileExists(filepath.Join(w.root, "runtime", "manifest.json"))
}
func compareVersions(left, right string) int {
	parse := func(value string) [4]int {
		core, _, pre := strings.Cut(strings.TrimPrefix(value, "v"), "-")
		var parts [4]int
		for i, v := range strings.Split(core, ".") {
			if i < 3 {
				parts[i], _ = strconv.Atoi(v)
			}
		}
		if pre {
			parts[3] = -1
		}
		return parts
	}
	a, b := parse(left), parse(right)
	return slices.Compare(a[:], b[:])
}
func nodeBinary() string {
	for _, bin := range nodeCandidates() {
		if _, err := exec.LookPath(bin); err == nil {
			return bin
		}
	}
	return nodeName
}
func toolsEnv(node string) []string {
	env := slices.DeleteFunc(connection{}.env(), func(item string) bool {
		key := envKey(item)
		return key == "NODE_OPTIONS" || key == "NODE_PATH" || key == "PATH"
	})
	return append(env, "PATH="+filepath.Dir(node)+string(os.PathListSeparator)+os.Getenv("PATH"), "NO_COLOR=1", "PLAYWRIGHT_SKIP_BROWSER_GC=1")
}

const nodePickerTitle = "请选择 Node.js 24+ 的 " + nodeName + " 可执行文件"

func toolCommand(ctx context.Context, node, program string, args ...string) *exec.Cmd {
	// Windows npm.cmd cannot be launched directly. Run npm's JS entry point
	// with the selected node.exe, keeping arguments out of cmd.exe entirely.
	if filepath.Base(program) == "npm-cli.js" {
		args = append([]string{program}, args...)
		program = node
	}
	cmd := exec.CommandContext(ctx, program, args...)
	hideConsole(cmd)
	return cmd
}
func toolOutput(ctx context.Context, dir, node, program string, args ...string) string {
	timeout := 5 * time.Second
	// A cold npm CLI on Windows can take longer than a simple Node version
	// probe. Do not mistake a slow global-prefix lookup for a missing npm.
	if runtime.GOOS == "windows" && filepath.Base(program) == "npm-cli.js" {
		timeout = 15 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := toolCommand(ctx, node, program, args...)
	cmd.Dir = dir
	cmd.Env = toolsEnv(node)
	cmd.WaitDelay = time.Second
	data, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}
func (w *Workbench) selectNode(ctx context.Context) (path, version string, manual bool) {
	if w.work != nil {return w.sharedNode(ctx)}; paths := nodeCandidates()
	if raw, err := os.ReadFile(filepath.Join(w.home, "node-path")); err == nil && len(raw) > 0 {
		path = string(raw)
		manual = true
		paths = []string{path}
	}
	for _, candidate := range paths {
		if !filepath.IsAbs(candidate) || !strings.EqualFold(filepath.Base(candidate), nodeName) || !executable(candidate) {
			continue
		}
		v := strings.TrimPrefix(toolOutput(ctx, w.home, candidate, candidate, "--version"), "v")
		if v == "" {
			continue
		}
		if compareVersions(v, strconv.Itoa(verified.Node)) >= 0 {
			return candidate, v, manual
		}
		if version == "" {
			path, version = candidate, v
		}
	}
	return
}
func (w *Workbench) setNode(path string) error {
	lease, err := w.runtimeLease(true)
	if err != nil {
		return err
	}
	defer lease.Close()
	file := filepath.Join(w.home, "node-path")
	if path == "" {
		err = os.Remove(file)
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	if !filepath.IsAbs(path) || !strings.EqualFold(filepath.Base(path), nodeName) || compareVersions(toolOutput(context.Background(), w.home, path, path, "--version"), strconv.Itoa(verified.Node)) < 0 {
		return errors.New(nodePickerTitle)
	}
	return writeAtomic(file, []byte(path))
}
func packageVersion(root string) string {
	if root == "" {
		return ""
	}
	data, err := os.ReadFile(filepath.Join(root, "package.json"))
	if err != nil {
		return ""
	}
	var p struct{ Version string }
	_ = json.Unmarshal(data, &p)
	return p.Version
}
func componentMatches(dir, id string) bool {
	if dir == "" {
		return false
	}
	modules := filepath.Join(dir, "node_modules")
	if id == "midscene" {
		for _, pkg := range []string{"core", "shared", "web"} {
			if compareVersions(packageVersion(filepath.Join(modules, "@midscene", pkg)), verified.Midscene) < 0 {
				return false
			}
		}
		return true
	}
	versions := strings.SplitN(verified.Base,"-",2); return id == "base" && len(versions)==2 && compareVersions(packageVersion(filepath.Join(modules,"js-yaml")),versions[0])>=0 && compareVersions(packageVersion(filepath.Join(modules,"dotenv")),versions[1])>=0
}
func sizeOf(root string) int64 {
	if root == "" {
		return 0
	}
	path, err := filepath.EvalSymlinks(root)
	if err != nil {
		return 0
	}
	var bytes int64
	_ = filepath.WalkDir(path, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				bytes += info.Size()
			}
		}
		return nil
	})
	return bytes
}
func (w *Workbench) runtimeDir(component string) string {
	version := verified.Base
	if component == "midscene" {
		version = verified.Midscene
	}
	if component == "playwright" { version = verified.Playwright }; return filepath.Join(w.runtimeHome(), "runtime", component, version)
}
func (w *Workbench) activeDir(component string) string {
	if w.work != nil {return w.sharedComponent(component)}; if !w.external() {
		return w.root
	}
	dir := w.runtimeDir(component)
	data, _ := os.ReadFile(filepath.Join(dir, "active"))
	name := string(data)
	if !strings.HasPrefix(name, "install-") || filepath.Base(name) != name {
		return ""
	}
	return filepath.Join(dir, name)
}

type RuntimeComponent struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Version     string `json:"version"`
	Path        string `json:"path"`
	Status      string `json:"status"`
	Message     string `json:"message"`
	Size        int64  `json:"size"`
	Installable bool   `json:"installable"`
}
type RuntimeInfo struct {
	Components []RuntimeComponent `json:"components"`
	External   bool               `json:"external"`
	Manual     bool               `json:"manual"`
	Install    RuntimeInstall     `json:"install"`
}
type runtimePaths struct{ node, npm, playwright, base, sdk, loader, channel, sharedHome, fallback string }

func (p runtimePaths) cli() string { return filepath.Join(p.playwright, "cli.js") }
func loaderURL(path string) string {
	path = filepath.ToSlash(path)
	u := url.URL{Scheme: "file", Path: path}
	if strings.HasPrefix(path, "//") {
		host, rest, _ := strings.Cut(path[2:], "/")
		u.Host, u.Path = host, "/"+rest
	} else if !strings.HasPrefix(path, "/") {
		u.Path = "/" + path
	}
	return u.String()
}
func (p runtimePaths) command(ctx context.Context, env []string, args ...string) *exec.Cmd {
	// Match child tools to the explicitly selected Node installation, even
	// when the app was launched from the desktop with only the system PATH.
	env = slices.DeleteFunc(env, func(kv string) bool {
		k := envKey(kv)
		return k == "PATH" || k == "NODE_OPTIONS" || k == "NODE_PATH" || k == "WB_BASE_ROOT" || k == "WB_PLAYWRIGHT_ROOT" || k == "WB_SDK_ROOT"
	})
	env = append(env, "PATH="+filepath.Dir(p.node)+string(os.PathListSeparator)+os.Getenv("PATH"))
	if p.loader != "" {
		args = append([]string{"--import=" + loaderURL(p.loader)}, args...)
		env = append(env, "WB_BASE_ROOT="+p.base, "WB_PLAYWRIGHT_ROOT="+p.playwright, "WB_SDK_ROOT="+p.sdk)
	}
	if p.channel != "" {
		env = append(env, "WB_BROWSER_CHANNEL="+p.channel)
	}
	cmd := exec.CommandContext(ctx, p.node, args...)
	hideConsole(cmd)
	cmd.Env = env
	return cmd
}
func (w *Workbench) paths(node string) runtimePaths { if w.work != nil {return w.sharedPaths(node)};
	p := runtimePaths{node: node, base: w.activeDir("base"), sdk: w.activeDir("midscene")}
	if w.external() {
		p.loader = filepath.Join(w.root, "e2e", "runtime-loader.mjs")
	} else {
		p.playwright = filepath.Join(w.root, "node_modules", "playwright")
	}
	return p
}
func (p *runtimePaths) locateNPM(ctx context.Context, home string) { if p.sharedHome != "" {p.locateSharedNPM(ctx);return};
	if p.loader != "" && filepath.Dir(p.node)==filepath.Join(filepath.Dir(filepath.Dir(p.loader)), "tools") {p.playwright=filepath.Join(filepath.Dir(p.node),"node_modules","playwright");return}; p.npm = npmPath(p.node)
	if p.loader != "" {
		p.playwright = ""
	}
	if p.npm != "" && p.loader != "" {
		if root := toolOutput(ctx, home, p.node, p.npm, "root", "-g"); filepath.IsAbs(root) && !strings.ContainsAny(root, "\n\r") {
			p.playwright = filepath.Join(root, "playwright")
		}
	}
}

var errNPMRoot = fmt.Errorf("%w 无法读取 npm 全局目录，请重试。若仍失败，请检查 npm root -g 和 npm 配置", errRuntime)

type runtimeBrowser struct {
	Path, Directory, Version string
	Ready, Failed            bool
}

// Only an explicit local check launches browsers. Keep its negative results
// across the service and the separate desktop recorder so a fast path check
// cannot select a known broken executable. A replaced browser, a different
// runtime, or a successful recheck invalidates the result. Never retry a test
// after it might have interacted with the target site.
func (w *Workbench) browserChecks(p runtimePaths, browsers map[string]runtimeBrowser, checked bool) {
	path := filepath.Join(w.home, "browser-checks.json")
	failed := map[string]string{}
	if !checked {
		data, err := os.ReadFile(path)
		if err != nil || json.Unmarshal(data, &failed) != nil || len(failed) == 0 {
			return
		}
	}
	version := packageVersion(p.playwright)
	for name, b := range browsers {
		if checked && !b.Failed || !checked && (!b.Ready || failed[name] == "") {
			continue
		}
		info, err := os.Stat(b.Path)
		if err != nil {
			continue
		}
		id := digest([]any{p.node, p.playwright, version, b.Path, info.Size(), info.ModTime().UnixNano()})
		if checked {
			failed[name] = id
		} else if failed[name] == id {
			b.Ready, b.Failed = false, true
			browsers[name] = b
		}
	}
	if checked {
		if len(failed) == 0 {
			_ = os.Remove(path)
		} else {
			_ = writeJSON(path, failed)
		}
	}
}

// Firefox on a clean macOS account may not have a profile service directory.
// Provide an isolated home for its first start, leaving personal profiles alone.
func isolatedFirefox() (string, func(), error) {
	if runtime.GOOS != "darwin" {
		return "", func() {}, nil
	}
	path, err := os.MkdirTemp("", "wb-firefox-")
	if err != nil {
		return "", nil, err
	}
	clean := func() { _ = os.RemoveAll(path) }
	if err = os.MkdirAll(filepath.Join(path, "Library", "Application Support"), 0700); err != nil {
		clean()
		return "", nil, err
	}
	return "WB_FIREFOX_HOME=" + path, clean, nil
}
func (w *Workbench) probe(ctx context.Context, p runtimePaths, feature string) (map[string]runtimeBrowser, error) {
	ctx, cancel := context.WithTimeout(ctx, 75*time.Second)
	defer cancel()
	cmd := p.command(ctx, toolsEnv(p.node), filepath.Join(w.root, "e2e", "runtime-check.mjs"), feature)
	cmd.Dir = w.home
	cmd.WaitDelay = time.Second
	var data []byte
	var err error
	if feature == "check" {
		env, clean, e := isolatedFirefox()
		if e != nil {
			return nil, e
		}
		defer clean()
		if env != "" {
			cmd.Env = append(cmd.Env, env)
		}
		var out bytes.Buffer
		cmd.Stdout = &out
		wait, e := startManaged(ctx, cmd, false)
		if e != nil {
			return nil, e
		}
		err = wait()
		data = out.Bytes()
	} else {
		data, err = cmd.Output()
	}
	var browsers map[string]runtimeBrowser
	if err == nil && (feature == "playwright" || feature == "check") {
		err = json.Unmarshal(data, &browsers)
		if err == nil && runtime.GOOS == "windows" {
			w.browserChecks(p, browsers, feature == "check")
		}
	}
	return browsers, err
}
func missing(component string) error {
	return fmt.Errorf("%w 请前往「运行环境」安装或修复 %s", errRuntime, component)
}
func (w *Workbench) runnerPaths(ctx context.Context, base, sdk bool, browser string, video bool) (runtimePaths, error) {
	node, v, _ := w.selectNode(ctx)
	p := w.paths(node)
	if compareVersions(v, strconv.Itoa(verified.Node)) < 0 {
		return p, missing("Node.js 24+ 和 npm")
	}
	if p.loader != "" {
		if !base {
			p.base = ""
		} else if !componentMatches(p.base, "base") {
			return p, missing("YAML 基础组件")
		}
		if !sdk {
			p.sdk = ""
		} else if !componentMatches(p.sdk, "midscene") {
			return p, missing("Midscene " + verified.Midscene)
		}
		if browser == "" {
			return p, nil
		}
		p.locateNPM(ctx, w.home)
		if p.npm != "" && p.playwright == "" {
			return p, errNPMRoot
		}
	} else if browser == "" || browser == "ego" {
		return p, nil
	} else if runtime.GOOS != "windows" && browser != "alternate" {
		// On macOS the development checkout prefers stable Chrome for headed
		// tests. Windows uses the same browser selection in both builds.
		if browser != "headless" && executable(systemBrowserPath("chrome")) {
			p.channel = "chrome"
		}
		return p, nil
	}
	if p.playwright == "" || !fileExists(p.cli()) || compareVersions(packageVersion(p.playwright), verified.Playwright) < 0 {
		if p.loader == "" {
			return p, missing("项目 Playwright，请运行 pnpm install --frozen-lockfile")
		}
		return p, missing("全局 Playwright " + verified.Playwright)
	}
	check := p
	check.base = ""
	check.sdk = ""
	browsers, err := w.probe(ctx, check, "playwright")
	if err != nil {
		if p.loader == "" {
			return p, missing("项目 Playwright，请运行 pnpm install --frozen-lockfile")
		}
		return p, missing("兼容的全局 Playwright（不自动降级）")
	}
	if browser == "ego" {
		return p, nil
	}
	if browser == "alternate" {
		return p, nil
	}
	if browser == "headless" {
		if !browsers["chromium-headless-shell"].Ready {

			for _, name := range []string{"chromium", "chrome", "msedge"} {
				if browsers[name].Ready {
					p.channel = name
					break
				}
			}
			if p.channel == "" {
				return p, missing("Chromium Headless Shell 或本机 Chrome / Edge")
			}
		}
	} else if browsers["chrome"].Ready {
		p.channel = "chrome"
	} else if browsers["msedge"].Ready {
		p.channel = "msedge"
	} else if !browsers["chromium"].Ready {
		if runtime.GOOS == "windows" {
			return p, missing("Chromium 或本机 Chrome / Edge")
		}
		return p, missing("Chromium 或本机 Chrome")
	}
	if video && !browsers["ffmpeg"].Ready {
		return p, missing("Playwright FFmpeg 录屏组件，或在运行设置中关闭录屏")
	}
	return p, nil
}

func executable(path string) bool { _, err := exec.LookPath(path); return err == nil }
func (w *Workbench) runtimeInfo(ctx context.Context, check bool) RuntimeInfo {
	node, version, manual := w.selectNode(ctx)
	p := w.paths(node)
	external := w.external()
	info := RuntimeInfo{Manual: manual, External: external}
	add := func(id, name, path, ver, status, message string, installable bool, size int64) {
		info.Components = append(info.Components, RuntimeComponent{id, name, ver, path, status, message, size, installable})
	}
	state := func(ready bool) string {
		if ready {
			return "ready"
		}
		return "missing"
	}
	nodeOK := compareVersions(version, strconv.Itoa(verified.Node)) >= 0
	nodeMessage := "脚本运行环境 · 需要 Node.js 24 或更高版本"
	if !nodeOK {
		nodeMessage = "请选择或安装 Node.js 24 及以上版本，然后重新检测"
	}
	add("node", "Node.js", node, version, state(nodeOK), nodeMessage, false, sizeOf(node))
	npmVersion := ""
	if nodeOK {
		p.locateNPM(ctx, w.home)
		if p.npm != "" {
			npmVersion = toolOutput(ctx, w.home, node, p.npm, "--version")
		}
	}
	npmState, npmMessage := state(npmVersion != ""), "随 Node.js 安装，用于管理执行依赖"
	if p.npm != "" && npmVersion == "" {
		npmState, npmMessage = "incompatible", "未能读取 npm 版本，请重新检测或检查 Node.js 安装"
	}
	add("npm", "npm", p.npm, npmVersion, npmState, npmMessage, false, 0)
	pwVersion := packageVersion(p.playwright)
	pwState := "missing"
	pwMessage := "npm 全局安装 · 验证版本 " + verified.Playwright
	if !external {
		pwMessage = "开发环境 · 使用项目 pnpm 依赖"
	} else if p.npm != "" && p.playwright == "" {
		pwState = "unknown"
		pwMessage = "无法读取 npm 全局目录，请重新检测或检查 npm root -g"
	}
	var browsers map[string]runtimeBrowser
	if pwVersion != "" && nodeOK {
		switch compareVersions(pwVersion, verified.Playwright) {
		case -1:
			pwState = "update"
			pwMessage = "建议升级到 " + verified.Playwright
		default:
			probe := p
			probe.base = ""
			probe.sdk = ""
			feature := "playwright"
			if check {
				feature = "check"
			}
			var err error
			browsers, err = w.probe(ctx, probe, feature)
			if err == nil {
				pwState = "ready"
				if pwVersion != verified.Playwright {
					pwMessage = "兼容性自检通过，沿用已安装的更高版本"
				}
			} else {
				pwState = "incompatible"
				pwMessage = "Node.js 加载 Playwright 失败，请检查组件版本和所选 Node.js"
				if compareVersions(pwVersion, verified.Playwright) > 0 {
					pwMessage = errNewerPlaywright.Error()
				}
			}
		}
	}
	add("playwright", "Playwright", p.playwright, pwVersion, pwState, pwMessage, external && compareVersions(pwVersion, verified.Playwright) <= 0, sizeOf(p.playwright))
	for _, id := range []string{"base", "midscene"} {
		dir, ver, name, description := p.base, verified.Base, "YAML 基础组件", "js-yaml 和 dotenv · 校验、配置、脚本执行"
		probe := p
		probe.playwright = ""
		probe.sdk = ""
		var size int64
		if id == "midscene" {
			dir, ver, name, description = p.sdk, verified.Midscene, "Midscene", "AI、YAML 执行和旧版回放解析"
			probe.base = ""
			probe.sdk = p.sdk
			if pwState == "ready" {
				probe.playwright = p.playwright
			}
		}
		status := "missing"
		if dir != "" {
			if componentMatches(dir, id) {
				status = "ready"
				if check && nodeOK {
					if _, err := w.probe(ctx, probe, id); err != nil {
						status = "incompatible"
						description = "本地加载失败，请修复组件"
					}
				}
			} else {
				status = "incompatible"
			}
		}
		if external {
			size = sizeOf(filepath.Dir(w.runtimeDir(id)))
		}
		add(id, name, dir, ver, status, description, external, size)
	}
	for _, row := range []struct{ id, name, message string }{
		{"chromium", "Chromium", "可视化执行与录制 · 复用匹配版本的缓存"},
		{"chromium-headless-shell", "Chromium Headless Shell", "仅无头执行需要"},
		{"firefox", "Firefox", "可选 · 跨引擎 Playwright 脚本"},
		{"webkit", "WebKit", "可选 · 跨引擎 Playwright 脚本"},
		{"ffmpeg", "Playwright FFmpeg", "仅 Playwright 录屏需要"},
		{"chrome", "Google Chrome", "优先用于可视化执行和录制，使用临时配置"},
		{"msedge", "Microsoft Edge", "未安装 Chrome 时用于可视化执行和录制，使用临时配置"},
	} {
		if row.id == "msedge" && runtime.GOOS != "windows" {
			continue
		}
		system := row.id == "chrome" || row.id == "msedge"
		b := browsers[row.id]
		if system && b.Path == "" && pwState != "ready" {
			b.Path = systemBrowserPath(row.id)
			b.Ready = b.Path != "" && executable(b.Path)
		}
		status := state(b.Ready)
		if b.Failed {
			status = "incompatible"
			row.message = "启动失败，请检查浏览器与系统权限后重新运行「本地自检」"
		} else if pwState != "ready" && !system {
			status = "unknown"
			row.message = "Playwright 就绪后自动检测"
		}
		add(row.id, row.name, b.Path, b.Version, status, row.message, !system && pwState == "ready", sizeOf(b.Directory))
	}
	ffmpeg, ego := ffmpegBinary(), egoBinary()
	add("system-ffmpeg", "系统 FFmpeg", ffmpeg, "", state(ffmpeg != ""), "可选 · MP4 转码与 ego lite 录屏", false, sizeOf(ffmpeg))
	add("ego", "ego lite", ego, "", state(ego != ""), "可选 · 安装 ego lite 后启用 CLI", false, sizeOf(ego))
	info.Install, _ = w.installStatus("")
	return info
}
