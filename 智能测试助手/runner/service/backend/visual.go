package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"math"
	"os"
	"path/filepath"
)

type VisualResult struct {
	State       string `json:"state"`
	Message     string `json:"message"`
	CurrentHash string `json:"currentHash,omitempty"`
	BaseHash    string `json:"baseHash,omitempty"`
	Pixels      int    `json:"pixels"`
	Total       int    `json:"total"`
	Allowed     int    `json:"allowed"`
	Tolerance   int    `json:"tolerance"`
}

func visualFile(index int, kind string) string { return fmt.Sprintf("visual-%d-%s.png", index, kind) }

// A threshold change reuses the same reference. A different simulated
// response, mask, browser mode or test environment needs separate approval.
func (p *PageChecks) visualScope(browser, environment string) string {
	return digest([]any{browser, environment, p.Visual.Masks, p.Mocks})
}
func (w *Workbench) baseline(c CaseResult) string {
	// Engine upgrades are compared to the approved baseline. A change of OS,
	// viewport, scale, mode, site or dataset must never inherit another image.
	s := c.Snapshot
	return filepath.Join(w.home, "baselines", digest([]any{c.ID, c.ProjectID, c.Origin, c.Mode, s.Engine, s.Width, s.Height, s.Color, s.Scale, s.Platform, c.VisualScope})+".png")
}
func readPNG(path string) ([]byte, string, error) {
	st, err := os.Lstat(path)
	if err != nil {
		return nil, "", err
	}
	if !st.Mode().IsRegular() || st.Size() > 80<<20 {
		return nil, "", errors.New("截图过大或格式异常")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, "", err
	}
	info, err := png.DecodeConfig(bytes.NewReader(b))
	if err != nil || int64(info.Width)*int64(info.Height) > 16777216 {
		return nil, "", errors.New("截图无效或大于 16777216 像素")
	}
	return b, fmt.Sprintf("%x", sha256.Sum256(b)), nil
}
func framePNG(b []byte) (*image.NRGBA, error) {
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	if n, ok := img.(*image.NRGBA); ok {
		return n, nil
	}
	out := image.NewNRGBA(img.Bounds())
	draw.Draw(out, out.Bounds(), img, image.Point{}, draw.Src)
	return out, nil
}
func (w *Workbench) compareVisual(dir string, index int, c CaseResult, v VisualPolicy) *VisualResult {
	res := &VisualResult{State: "error", Message: "无法读取页面截图或执行配置", Tolerance: v.Tolerance}
	if c.Snapshot == nil || c.Origin == "" {
		return res
	}
	current, hash, err := readPNG(filepath.Join(dir, shotName(index)))
	if err != nil {
		return res
	}
	frame, err := framePNG(current)
	if err != nil {
		return res
	}
	res.CurrentHash = hash
	res.Total = frame.Bounds().Dx() * frame.Bounds().Dy()
	res.Allowed = max(v.Pixels, int(math.Floor(v.Percent*float64(res.Total)/100)))
	base, prev, err := readPNG(w.baseline(c))
	if errors.Is(err, os.ErrNotExist) {
		res.State = "pending"
		res.Message = "尚无基线，请在运行报告中审核当前截图"
		return res
	}
	res.Message = "读取或保存基线证据失败"
	if err != nil {
		return res
	}
	reference, err := framePNG(base)
	if err != nil || writeAtomic(filepath.Join(dir, visualFile(index, "base")), base) != nil {
		return res
	}
	res.BaseHash = prev
	if !frame.Bounds().Eq(reference.Bounds()) {
		res.State = "size"
		res.Message = fmt.Sprintf("截图尺寸不一致 · 当前 %d × %d · 基线 %d × %d", frame.Bounds().Dx(), frame.Bounds().Dy(), reference.Bounds().Dx(), reference.Bounds().Dy())
		return res
	}
	for i := 0; i < len(frame.Pix); i += 4 {
		a, b := frame.Pix[i:i+4], reference.Pix[i:i+4]
		changed := false
		for k := range 4 {
			if int(max(a[k], b[k])-min(a[k], b[k])) > v.Tolerance {
				changed = true
				break
			}
		}
		if changed {
			res.Pixels++
			a[0], a[1], a[2], a[3] = 246, 43, 97, 255
		} else {
			g := byte(85 + (int(a[0])*299+int(a[1])*587+int(a[2])*114)*65/100000)
			a[0], a[1], a[2] = g, g, g
		}
	}
	if res.Pixels > res.Allowed {
		var out bytes.Buffer
		if png.Encode(&out, frame) != nil || writeAtomic(filepath.Join(dir, visualFile(index, "diff")), out.Bytes()) != nil {
			res.Message = "差异图保存失败"
			return res
		}
		res.State = "changed"
	} else {
		res.State = "passed"
	}
	res.Message = fmt.Sprintf("差异 %d / %d 像素 · 允许 %d · 单通道容差 %d", res.Pixels, res.Total, res.Allowed, res.Tolerance)
	return res
}
func (w *Workbench) visualImage(id string, index int, kind string) (string, error) {
	if kind != "base" && kind != "diff" {
		return "", errors.New("无效的图片类型")
	}
	path, err := w.artifact(id, "screenshot", index)
	if err != nil {
		return "", err
	}
	b, _, err := readPNG(filepath.Join(filepath.Dir(path), visualFile(index, kind)))
	if err != nil {
		return "", errors.New("该批次未保存此对照图")
	}
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(b), nil
}
func (w *Workbench) approveVisual(id string, index int, hash string) error {
	r, err := w.findRun(id)
	if err != nil || !complete(r) || agentSource(r.Source) || index < 0 || index >= len(r.Cases) {
		return errors.New("请选择已结束的本机网页测试")
	}
	c := r.Cases[index]
	v := c.Visual
	if v == nil || c.Snapshot == nil || v.State == "error" || v.CurrentHash == "" || hash != v.CurrentHash {
		return errors.New("没有可审核的页面截图")
	}
	path, err := w.artifact(id, "screenshot", index)
	if err != nil {
		return err
	}
	b, actual, err := readPNG(path)
	if err != nil || actual != hash {
		return errors.New("当前截图已变化，请重新运行")
	}
	w.visualMu.Lock()
	defer w.visualMu.Unlock()
	dest := w.baseline(c)
	_, current, err := readPNG(dest)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return errors.New("读取原基线失败")
	}
	if current == hash {
		return nil
	}
	if current != v.BaseHash {
		return errors.New("基线已由其他审核更新，请重新运行后再批准")
	}
	if err = os.MkdirAll(filepath.Dir(dest), 0700); err != nil {
		return err
	}
	return writeAtomic(dest, b)
}
func (d *Desktop) VisualImage(id string, index int, kind string) (string, error) {
	return localCall[string](d.client, "visual.image", desktopArgs{ID: id, Index: index, Action: kind})
}
func (d *Desktop) ApproveVisual(id string, index int, hash string) error {
	return d.invoke("visual.approve", desktopArgs{ID: id, Index: index, Key: hash})
}
