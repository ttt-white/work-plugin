//go:build workrunner

// The application signs the archive along with its other resources. The
// runner also pins its SHA-256 and always extracts a fresh, complete tree.
package main

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
)

const webToolDigest = "__WEB_TOOLS_SHA256__"

var setupTools sync.Mutex
var toolsUnavailable = errors.New("网页采集组件不可用，请核对 Work 运行包。独立 HTTP 不受影响")

func apiRunnerRoot(home string) string {
	return filepath.Join(home, "components", webToolDigest, "runner")
}
func prepareAPITools(ctx context.Context, w *Workbench) error {
	setupTools.Lock()
	defer setupTools.Unlock()
	if w.root != apiRunnerRoot(w.work.server.home) {
		return toolsUnavailable
	}
	dest := filepath.Dir(w.root)
	if st, e := os.Lstat(dest); e == nil {
		if st.IsDir() && executable(filepath.Join(w.root, "tools", nodeName)) && fileExists(filepath.Join(w.root, "runtime", "manifest.json")) {
			return nil
		}
		return toolsUnavailable
	}
	exe, e := os.Executable()
	if e != nil {
		return toolsUnavailable
	}
	file, e := os.Open(filepath.Join(filepath.Dir(exe), "web-tools.zip"))
	if e != nil {
		return toolsUnavailable
	}
	defer file.Close()
	h := sha256.New()
	size, e := io.Copy(h, io.LimitReader(file, 512<<20))
	if e != nil || hex.EncodeToString(h.Sum(nil)) != webToolDigest {
		return toolsUnavailable
	}
	files, e := zip.NewReader(file, size)
	if e != nil || len(files.File) > 40000 {
		return toolsUnavailable
	}
	if e := os.MkdirAll(filepath.Dir(dest), 0700); e != nil {
		return toolsUnavailable
	}
	temp, e := os.MkdirTemp(filepath.Dir(dest), ".work-tools-")
	if e != nil {
		return toolsUnavailable
	}
	defer os.RemoveAll(temp)
	var expanded uint64
	for _, f := range files.File {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		name := filepath.FromSlash(f.Name)
		if !strings.HasPrefix(f.Name, "runner/") || !filepath.IsLocal(name) || strings.Contains(f.Name, "\\") {
			return toolsUnavailable
		}
		if f.FileInfo().IsDir() {
			continue
		}
		if !f.Mode().IsRegular() || f.UncompressedSize64 > 512<<20 {
			return toolsUnavailable
		}
		expanded += f.UncompressedSize64
		if expanded > 1024<<20 {
			return toolsUnavailable
		}
		destFile := filepath.Join(temp, name)
		if err := os.MkdirAll(filepath.Dir(destFile), 0700); err != nil {
			return toolsUnavailable
		}
		if err := unpackAPITool(f, destFile); err != nil {
			return toolsUnavailable
		}
	}
	if !executable(filepath.Join(temp, "runner", "tools", nodeName)) || !fileExists(filepath.Join(temp, "runner", "runtime", "manifest.json")) || os.Rename(temp, dest) != nil {
		return toolsUnavailable
	}
	return nil
}
func unpackAPITool(f *zip.File, path string) error {
	r, e := f.Open()
	if e != nil {
		return e
	}
	defer r.Close()
	mode := os.FileMode(0600)
	if f.Mode()&0111 != 0 {
		mode = 0700
	}
	out, e := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if e != nil {
		return e
	}
	n, err := io.Copy(out, io.LimitReader(r, int64(f.UncompressedSize64)+1))
	closeErr := out.Close()
	if uint64(n) != f.UncompressedSize64 || err != nil {
		return toolsUnavailable
	}
	return closeErr
}
