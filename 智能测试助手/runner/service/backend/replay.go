package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// Only structured, displayable data crosses the bridge. The original report
// contains executable HTML and provider payloads and is never loaded in MyGo.
type Frame struct {
	Index       int     `json:"index"`
	Title       string  `json:"title"`
	Instruction string  `json:"instruction"`
	Detail      string  `json:"detail"`
	At          int64   `json:"at"`
	Duration    int64   `json:"duration"`
	Tokens      int64   `json:"tokens"`
	Status      string  `json:"status"`
	Image       string  `json:"image"`
	X           float64 `json:"x"`
	Y           float64 `json:"y"`
}
type replayData struct {
	Frames  []Frame        `json:"frames"`
	Scripts map[int]string `json:"scripts"`
}

func (r replayData) script(index int) string { return r.Scripts[index] }

// The worker writes this before the SDK's report teardown. A missing or
// interrupted write can still be recovered from the merged report.
func (w *Workbench) caseDraft(id string, index int) string {
	path, err := w.artifact(id, "draft", index)
	if err != nil {
		return ""
	}
	var draft struct{ Script string }
	b, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(b, &draft) != nil || strings.TrimSpace(draft.Script) == "" {
		return ""
	}
	return draft.Script
}
func (w *Workbench) readReplay(ctx context.Context, id string) (replayData, error) {
	return w.cachedReplay(ctx, id, "timeline.json")
}
func (w *Workbench) cachedReplay(ctx context.Context, id, cacheName string) (replayData, error) {
	var result replayData
	dir, err := w.runDirectory(id)
	if err != nil {
		return result, err
	}
	w.replayMu.Lock()
	defer w.replayMu.Unlock()
	// A valid legacy index already contains its scripts, even if the HTML
	// attachment was cleaned up after the run.
	cache := filepath.Join(dir, cacheName)
	if fileExists(cache) {
		if b, err := os.ReadFile(cache); err == nil && json.Unmarshal(b, &result) == nil && (len(result.Frames) > 0 || len(result.Scripts) > 0) {
			return result, nil
		}
		result = replayData{}
	}
	path, err := w.artifact(id, "replay", 0)
	if err != nil {
		return result, err
	}
	// Older runs have only the original Midscene HTML. Build their index on demand.
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	lease, err := w.runtimeLease(false)
	if err != nil {
		return result, err
	}
	defer lease.Close()
	p, err := w.runnerPaths(ctx, false, true, "", false)
	if err != nil {
		return result, err
	}
	cmd := p.command(ctx, connection{}.env(), filepath.Join(w.root, "e2e", "replay.mjs"), path)
	cmd.Dir = filepath.Dir(path)
	data, err := cmd.Output()
	if err != nil || json.Unmarshal(data, &result) != nil || len(result.Frames) == 0 {
		return replayData{}, errors.New("未找到可回放的步骤，请检查 Midscene 报告是否完整")
	}
	_ = writeAtomic(cache, data)
	return result, nil
}
func (w *Workbench) Replay(ctx context.Context, id string) ([]Frame, error) {
	r, err := w.readReplay(ctx, id)
	return r.Frames, err
}
func (w *Workbench) GeneratedScript(ctx context.Context, id string, index int) (string, error) {
	run, err := w.findRun(id)
	if err != nil {
		return "", err
	}
	if index < 0 || index >= len(run.Cases) || run.Smoke || run.Browser == "api" || run.Cases[index].Mode == "script" {
		return "", errors.New("请选择包含 AI 或 YAML 操作的用例")
	}
	cache := "timeline.json"
	if run.Source == "trial" {
		if run.Status != "passed" || index != 0 || len(run.Cases) != 1 || run.Cases[0].Status != "passed" || run.Cases[0].Mode != "ai" {
			return "", errors.New("仅通过的 AI 试跑可以生成脚本")
		}
		// A v9 service may treat quoted controls in the goal as proof of
		// success. Derive trial assertions with the current desktop parser.
		if run.InputHash != "" {
			cache = "timeline-trial.json"
		}
	}
	if script := w.caseDraft(id, index); script != "" {
		return script, nil
	}
	// Older caches dropped assertion-only cases and split reports. Rebuild
	// the script on demand without modifying the original timeline.
	r, err := w.cachedReplay(ctx, id, cache)
	if err == nil && strings.TrimSpace(r.script(index)) == "" && cache == "timeline.json" {
		r, err = w.cachedReplay(ctx, id, "timeline-draft.json")
	}
	if err != nil {
		return "", err
	}
	script := r.script(index)
	if strings.TrimSpace(script) == "" {
		return "", errors.New("此用例没有可转换的 AI 操作记录")
	}
	return script, nil
}
func (w *Workbench) Screenshot(id string, index int) (string, error) {
	path, err := w.artifact(id, "screenshot", index)
	if err != nil {
		return "", err
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	if !bytes.HasPrefix(b, []byte("\x89PNG\r\n\x1a\n")) {
		return "", errors.New("截图格式无效")
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(b), nil
}

var imageID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,96}$`)

func (w *Workbench) FrameImage(id, image string) (string, error) {
	if !imageID.MatchString(image) {
		return "", errors.New("无效的回放图片标识")
	}
	path, err := w.artifact(id, "replay", 0)
	if err != nil {
		return "", err
	}
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	prefix := []byte(fmt.Sprintf(`<script type="midscene-image" data-id="%s">`, image))
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 64<<10), 64<<20)
	// The merged reporter places each inline image on a separate line.
	for scanner.Scan() {
		_, tail, ok := bytes.Cut(scanner.Bytes(), prefix)
		if !ok {
			continue
		}
		data, _, ok := bytes.Cut(tail, []byte("</script>"))
		if ok && (bytes.HasPrefix(data, []byte("data:image/jpeg;base64,")) || bytes.HasPrefix(data, []byte("data:image/png;base64,")) || bytes.HasPrefix(data, []byte("data:image/webp;base64,"))) {
			return string(data), nil
		}
	}
	return "", errors.New("无法读取此帧截图")
}
