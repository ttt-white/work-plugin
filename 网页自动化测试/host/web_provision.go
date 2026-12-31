package backend

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// Filled from Work's reviewed release configuration. Nothing from an iframe
// (including a URL or a destination path) is used to install native programs.
type webArchive struct {
	Name, Target, Pin, SHA, Node, Playwright, Midscene, URL string
	Size                                                    int64
}

var webRelease = webArchive{ /* release at build */ }
var errWebArchive = errors.New("运行包校验或安装失败，已保留原有版本。请检查文件与磁盘空间后重试")
var webArchiveClient = &http.Client{CheckRedirect: func(req *http.Request, via []*http.Request) error {
	if req.URL.Scheme != "https" || len(via) >= 10 {
		return errWebArchive
	}
	return nil
}}

func (a webArchive) available() bool {
	return a.Target == webTarget() && len(a.Pin) == 64 && len(a.SHA) == 64 && a.Size > 0 && a.Size <= 512<<20 && a.Name != "" && filepath.Base(a.Name) == a.Name
}
func (r *webRuntime) offlineFiles(a webArchive) []string {
	files := []string{filepath.Join(filepath.Dir(r.bins), "incoming", a.Name)}
	if cwd, err := os.Getwd(); err == nil {
		files = append(files, filepath.Join(cwd, "resources", webTarget(), "work-testing", a.Name))
	}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		if runtime.GOOS == "darwin" {
			dir = filepath.Join(dir, "..", "Resources")
		}
		files = append(files, filepath.Join(dir, "work-testing", a.Name))
	}
	return files
}
func (r *webRuntime) findArchive(a webArchive) string {
	for _, file := range r.offlineFiles(a) {
		if info, err := os.Lstat(file); err == nil && info.Mode().IsRegular() {
			return file
		}
	}
	return ""
}
func (a webArchive) downloadable() bool {
	u, err := url.Parse(a.URL)
	return a.available() && err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil && u.RawQuery == "" && u.Fragment == "" && filepath.Base(u.Path) == a.Name
}
func (r *webRuntime) downloadArchive(ctx context.Context, a webArchive, valid func() bool) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	if !a.downloadable() || !valid() || ctx.Err() != nil {
		return errPluginChanged
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, a.URL, nil)
	if err != nil {
		return errWebArchive
	}
	response, err := webArchiveClient.Do(req)
	if err != nil {
		return errors.New("无法下载测试运行服务，请检查网络后重试")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK || response.ContentLength > a.Size {
		return errWebArchive
	}
	dest := r.offlineFiles(a)[0]
	if err = os.MkdirAll(filepath.Dir(dest), 0700); err != nil {
		return errWebArchive
	}
	f, err := os.CreateTemp(filepath.Dir(dest), ".runtime-download-")
	if err != nil {
		return errWebArchive
	}
	defer os.Remove(f.Name())
	sum := sha256.New()
	n, readErr := io.Copy(io.MultiWriter(f, sum), io.LimitReader(response.Body, a.Size+1))
	closeErr := f.Close()
	if readErr != nil || closeErr != nil || n != a.Size || hex.EncodeToString(sum.Sum(nil)) != a.SHA {
		return errWebArchive
	}
	if !valid() || ctx.Err() != nil {
		return errPluginChanged
	}
	return os.Rename(f.Name(), dest)
}
func (a webArchive) description() string {
	return fmt.Sprintf("准备本地共享运行环境，所有测试插件共用，只需安装一次。\n%s · %.1f MiB\n最低 Node.js 24 · Playwright %s · Midscene %s\n优先使用本机达到最低版本的组件，更高版本直接使用。缺失时使用共享组件，不修改全局 npm。\nSHA-256 %s", a.Target, float64(a.Size)/(1<<20), a.Playwright, a.Midscene, a.SHA)
}
func unpackWebArchive(ctx context.Context, source io.ReaderAt, size int64, dir string) error {
	zr, err := zip.NewReader(source, size)
	if err != nil || len(zr.File) > 75000 {
		return errWebArchive
	}
	var total uint64
	for _, entry := range zr.File {
		if err = ctx.Err(); err != nil {
			return err
		}
		name := filepath.FromSlash(entry.Name)
		if !entry.Mode().IsRegular() || strings.ContainsAny(entry.Name, "\\:") || !filepath.IsLocal(name) || name != filepath.Clean(name) || entry.UncompressedSize64 > 512<<20 {
			return errWebArchive
		}
		total += entry.UncompressedSize64
		if total > 1<<30 {
			return errWebArchive
		}
		path := filepath.Join(dir, name)
		if os.MkdirAll(filepath.Dir(path), 0700) != nil {
			return errWebArchive
		}
		mode := os.FileMode(0600)
		if entry.Mode().Perm()&0111 != 0 {
			mode = 0700
		}
		src, e := entry.Open()
		if e != nil {
			return errWebArchive
		}
		f, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
		if e != nil {
			src.Close()
			return errWebArchive
		}
		n, e := io.Copy(f, io.LimitReader(src, int64(entry.UncompressedSize64)+1))
		readErr := src.Close()
		writeErr := f.Close()
		if e != nil || readErr != nil || writeErr != nil || uint64(n) != entry.UncompressedSize64 {
			return errWebArchive
		}
	}
	return nil
}
func (r *webRuntime) provision(ctx context.Context, a webArchive, valid func() bool) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed || !valid() || ctx.Err() != nil {
		return errPluginChanged
	}
	if !a.available() {
		return errWebRuntime
	}
	if _, err := verifyWebPackage(ctx, r.bins, a.Pin); err == nil {
		return nil
	}
	if r.cmd != nil {
		return errors.New("正在使用兼容版本，请在任务结束后重新打开 Work 更新组件")
	}
	src, err := os.Open(r.findArchive(a))
	if err != nil {
		return errWebArchive
	}
	defer src.Close()
	if os.MkdirAll(filepath.Join(r.bins, a.Target), 0700) != nil {
		return errWebArchive
	}
	stage, err := os.MkdirTemp(r.bins, ".staging-")
	if err != nil {
		return errWebArchive
	}
	defer os.RemoveAll(stage)
	temp, err := os.CreateTemp(stage, "download-")
	if err != nil {
		return errWebArchive
	}
	defer temp.Close()
	sum := sha256.New()
	n, err := io.Copy(io.MultiWriter(temp, sum), io.LimitReader(src, a.Size+1))
	if err != nil || n != a.Size || hex.EncodeToString(sum.Sum(nil)) != a.SHA {
		return errWebArchive
	}
	ready := filepath.Join(stage, a.Target, a.Pin)
	if err = unpackWebArchive(ctx, temp, a.Size, ready); err != nil {
		return errWebArchive
	}
	if _, err = verifyWebPackage(ctx, stage, a.Pin); err != nil {
		return errWebArchive
	}
	if ctx.Err() != nil || !valid() {
		return errPluginChanged
	}
	dest := filepath.Join(r.bins, a.Target, a.Pin)
	if _, err = os.Lstat(dest); err == nil {
		// No executable was launched from a damaged copy. Quarantine it only once
		// the replacement is complete and restore it if publication itself fails.
		old := filepath.Join(stage, "incomplete")
		if os.Rename(dest, old) != nil {
			return errWebArchive
		}
		if os.Rename(ready, dest) != nil {
			if os.Rename(old, dest) != nil {
				return errWebArchive
			}
			return errWebArchive
		}
	} else if !os.IsNotExist(err) || os.Rename(ready, dest) != nil {
		return errWebArchive
	}
	return nil
}
func (r *webRuntime) request(ctx context.Context, p webEnvelope, valid func() bool) (json.RawMessage, error) {
	raw, err := r.call(ctx, p, valid, true)
	if !errors.Is(err, errWebRuntime) || !webRelease.available() {
		return raw, err
	}
	a := webRelease
	// Load the trusted service before any first request, including asset reads.
	// This never installs Node, npm packages or browsers.
	if r.findArchive(a) != "" {
		if err = r.provision(ctx, a, valid); err != nil {
			return nil, err
		}
		return r.call(ctx, p, valid, true)
	}
	if p.Method == "testing.runtime.status" {
		return json.Marshal(map[string]any{"tools": false, "nodeVersion": a.Node, "node": 24, "midscene": a.Midscene, "playwright": a.Playwright, "limit": 2, "ego": false})
	}
	var params struct{ Component string }
	if p.Method != "testing.runtime.ensure" || json.Unmarshal(p.Params, &params) != nil || params.Component != "tools" {
		return nil, err
	}

	if !p.Approved {
		if r.findArchive(a) == "" {
			if !a.downloadable() {
				return nil, errors.New("测试运行服务尚未安装，且当前 Work 未配置下载来源，请更新 Work 后重试")
			}
			return json.Marshal(map[string]any{"approval": webReview{Title: "准备测试运行服务", Detail: a.description() + "\n将下载经过固定摘要校验的运行服务，然后优先检测并使用本机已有组件。", Form: "download"}})
		}
		return json.Marshal(map[string]any{"approval": webReview{Title: "准备共享运行环境", Detail: a.description(), Form: "offline"}})
	}
	// The source is bound to the trusted review and cannot change after approval.
	if p.provision != "offline" && p.provision != "download" {
		return nil, errPluginChanged
	}
	if p.provision == "download" && r.findArchive(a) == "" {
		if err = r.downloadArchive(ctx, a, valid); err != nil {
			return nil, err
		}
	}
	if err = r.provision(ctx, a, valid); err != nil {
		return nil, err
	}
	return r.call(ctx, webEnvelope{Scope: p.Scope, Frame: p.Frame, Kind: p.Kind, Method: "testing.runtime.status"}, valid, true)
}
