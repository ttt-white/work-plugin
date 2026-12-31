package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"time"
)

// Run recording in the UI process. A fresh, unauthenticated browser owns the
// recorder. No saved login data or model configuration is passed to it.
func (d *Desktop) CaptureActions(ctx context.Context, id, rawURL string) (string, error) {
	if id == "" || d.media == nil || httpURL(rawURL) != nil || strings.Contains(rawURL, "\\") {
		return "", errors.New("请填写不含账号密码的 HTTP(S) 网址")
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	lease, err := d.media.runtimeLease(false)
	if err != nil {
		return "", err
	}
	defer lease.Close()
	p, err := d.media.runnerPaths(ctx, false, false, "chromium", false)
	if err != nil {
		return "", err
	}
	cmd := p.command(ctx, connection{}.env(), "e2e/capture.mjs")
	cmd.Dir = d.media.root
	cmd.WaitDelay = 4 * time.Second
	in, err := cmd.StdinPipe()
	if err != nil {
		return "", err
	}
	defer in.Close()
	if _, loaded := d.captures.LoadOrStore(id, in); loaded {
		return "", errors.New("此录制已经开始")
	}
	defer d.captures.Delete(id)
	var out bytes.Buffer
	cmd.Stdout = &out
	wait, err := startManaged(ctx, cmd, false)
	if err != nil {
		return "", errors.New("无法打开录制浏览器，请检查本机 Node.js 和 Playwright 安装")
	}
	err = json.NewEncoder(in).Encode(map[string]string{"url": rawURL})
	if err != nil {
		cancel()
	}
	if e := wait(); e != nil || err != nil {
		return "", errors.New("录制已中止，请检查入口网址与 Chromium 安装后重试")
	}
	var captured struct{ Script string }
	if json.Unmarshal(out.Bytes(), &captured) != nil || captured.Script == "" {
		return "", errors.New("未录到可用操作。请在入口站点主页面或有唯一 ID 或 data-testid 的同源一级内嵌页中点击、输入或滚动")
	}
	return captured.Script, nil
}
func (d *Desktop) EndCapture(id string) {
	if in, ok := d.captures.Load(id); ok {
		_ = in.(io.WriteCloser).Close()
	}
}
func (d *Desktop) closeCaptures() {
	d.captures.Range(func(k, v any) bool { d.EndCapture(k.(string)); return true })
}
