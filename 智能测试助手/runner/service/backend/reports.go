package main

import (
	"bytes"
	"errors"
	"fmt"
	"html/template"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

func statusName(status string) string {
	switch status {
	case "passed":
		return "通过"
	case "failed":
		return "失败"
	case "skipped":
		return "已跳过"
	case "canceled":
		return "已停止"
	case "interrupted":
		return "已中断"
	case "running":
		return "运行中"
	default:
		return "等待中"
	}
}
func shotName(index int) string { return fmt.Sprintf("case-%d.png", index) }
func fileExists(path string) bool {
	info, err := os.Lstat(path)
	return err == nil && info.Mode().IsRegular()
}
func collectReplay(dir string) bool {
	root := filepath.Join(dir, "midscene", "report")
	entries, _ := os.ReadDir(root)
	for _, f := range entries {
		if f.Type().IsRegular() && strings.HasSuffix(f.Name(), ".html") && strings.Contains(f.Name(), "merged") {
			return os.Rename(filepath.Join(root, f.Name()), filepath.Join(dir, "midscene.html")) == nil
		}
	}
	return false
}
func (w *Workbench) History() ([]Run, error) { return w.scanHistory(false) }
func (w *Workbench) scanHistory(summary bool) ([]Run, error) {
	runs := []Run{}
	if err := w.walkHistory(summary, func(r Run) { runs = append(runs, r) }); err != nil {
		return nil, err
	}
	slices.SortFunc(runs, byStart)
	return runs, nil
}

// Full-text indexing only holds a single unmasked report at a time.
func (w *Workbench) walkHistory(summary bool, visit func(Run)) error {
	root := filepath.Join(w.home, "runs")
	dirs, err := os.ReadDir(root)
	if err != nil {
		return err
	}
	for _, dir := range dirs {
		if !dir.IsDir() {
			continue
		}
		if r, ok := readHistoryRow(filepath.Join(root, dir.Name()), summary); ok {
			visit(r)
		}
	}
	return nil
}
func (w *Workbench) runDirectory(id string) (string, error) {
	if !filepath.IsLocal(id) || filepath.Base(id) != id || id == "." {
		return "", errors.New("无效的运行记录")
	}
	dir := filepath.Join(w.home, "runs", id)
	f, err := os.Lstat(dir)
	if err != nil || !f.IsDir() {
		return "", errors.New("运行目录不存在")
	}
	return dir, nil
}
func (w *Workbench) artifact(id, kind string, index int) (string, error) {
	dir, err := w.runDirectory(id)
	if err != nil {
		return "", err
	}
	var name string
	switch kind {
	case "report":
		name = "index.html"
	case "replay":
		name = "midscene.html"
	case "draft":
		name = fmt.Sprintf("playwright-%d.json", index)
	case "video":
		name = videoName(index, "mp4")
		if !fileExists(filepath.Join(dir, name)) {
			name = videoName(index, "webm")
		}
	case "screenshot":
		name = shotName(index)
	default:
		return "", errors.New("不支持的报告类型")
	}
	path := filepath.Join(dir, name)
	if !fileExists(path) {
		return "", errors.New("文件不存在，请检查是否已被清理")
	}
	return path, nil
}

func (c CaseResult) failedStep() *Step {
	if n := c.FailedStep; c.Status == "failed" && n > 0 && n <= len(c.Steps) && c.Steps[n-1].Status == "failed" {
		return &c.Steps[n-1]
	}
	return nil
}

var report = template.Must(template.New("report").Funcs(template.FuncMap{
	"sourceRef": func(hits []SourceHit, n int) string {
		if n < 1 || n > len(hits) {
			return ""
		}
		hit := hits[n-1]
		return fmt.Sprintf("[%d] %s · %s:%d", n, hit.Alias, hit.Path, hit.Line)
	},
	"sourceLatest": func(c CaseResult) *SourceDiagnosis {
		if c.Status != "failed" || c.SourceDetails == nil || len(c.SourceDetails.Records) == 0 {
			return nil
		}
		rows := c.SourceDetails.Records
		return &rows[len(rows)-1]
	},
	"appName":    func() string { return appName },
	"failedStep": CaseResult.failedStep,
	"stepNumber": func(i int) int { return i + 1 },
	"caseError": func(c CaseResult) bool {
		step := c.failedStep()
		return c.Error != "" && (c.API != nil || step == nil || step.Error != c.Error)
	},
	"status": statusName, "time": func(ms int64) string { return time.UnixMilli(ms).Format("2006-01-02 15:04:05") },
	"seconds": func(ms int64) string { return fmt.Sprintf("%.2f 秒", float64(ms)/1000) }, "shot": shotName, "video": videoName,
}).Parse(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{{appName}} · 测试报告</title>
<style>body{font:15px/1.65 system-ui,sans-serif;background:#f6f7fa;color:#192031;max-width:880px;margin:48px auto;padding:0 18px;overflow-wrap:anywhere}article{background:white;border:1px solid #e0e4ee;padding:18px 26px;border-radius:16px;margin:18px 0}h2{margin:0;font-size:18px}a{color:#155ed5}time,small{font-size:13px;color:#707589}p{margin:6px 0}.passed{color:#058558}.failed{color:#b52f44}img{max-width:100%;border:1px solid #eee;border-radius:9px}summary{cursor:pointer;margin:12px 0}</style>
<style>.diagnosis{margin-top:18px;padding:0 16px;border:1px solid #dbe4f1;border-radius:10px;background:#f8faff}.diagnosis[open]{padding-bottom:12px}.diagnosis summary{color:#163e79}.diagnosis ol{padding-left:1.5em}.diagnosis li+li{margin-top:8px}.diagnosis small{color:#53647b}.diagnosis code{font-size:13px}.diagnosis .conclusion{margin-top:16px;padding:12px 14px 6px;border-left:3px solid #3263b8;background:white}.diagnosis .conclusion strong{color:#163e79}@media(max-width:520px){body{margin:20px auto;padding:0 10px}article{padding:12px}.diagnosis{padding-inline:10px}.diagnosis .conclusion{padding-inline:8px}}</style>
<main><small>{{appName}}　/　{{time .Started}}</small><h1>{{if .Smoke}}浏览器自检{{else if eq .Browser "api"}}{{if and .Cases (index .Cases 0).Flow}}接口动线{{else}}接口测试{{end}}{{else}}浏览器自动化测试{{end}} · <span class="{{.Status}}">{{status .Status}}</span></h1>
<p>{{if .Model}}执行模型 · {{.Model}}{{else}}测试执行未调用模型{{end}}　/　{{if eq .Browser "api"}}HTTP{{else if eq .Browser "ego"}}ego lite{{else if .Headless}}无头{{if not (and .Cases (index .Cases 0).Profile)}} 1920 × 1080{{end}}{{else}}可视化窗口{{end}}　/　{{seconds .Duration}}{{if gt .Workers 1}}　/　并行 {{.Workers}} 条{{end}}</p>
{{if .SuiteName}}<p>套件 · {{.SuiteName}}</p>{{end}}{{if .EnvironmentName}}<p>环境 · {{.EnvironmentName}}</p>{{end}}
{{if .Replay}}<a href="midscene.html">打开 Midscene 详细回放 →</a>{{end}}
{{if .Error}}<p class="failed">{{.Error}}</p>{{end}}
{{range $i,$case:=.Cases}}<article><h2>{{.Name}} {{if eq .Mode "script"}}· {{if eq $.Browser "ego"}}ego lite{{else}}Playwright{{end}} 脚本{{else if eq .Mode "yaml"}}· YAML{{end}}　<span class="{{.Status}}">{{status .Status}}</span>　<small>{{seconds .Duration}}</small></h2>
{{with .Visual}}<p>视觉回归 · {{.Message}}</p>{{end}}{{with .Evidence}}<p>控制台错误 {{.Console}} · 未捕获异常 {{.Exceptions}} · 网络失败 {{.Network}} · 模拟命中 {{.MockHits}}</p>{{end}}
{{with .Snapshot}}<p>{{.Engine}} {{.Version}} · {{.Platform}} · {{.Width}} × {{.Height}} · DPR {{.Scale}} · {{.Color}}</p>{{end}}
{{if .API}}<p>{{.API.Method}} {{.API.URL}}　{{if .API.Status}}HTTP {{.API.Status}}{{else}}未收到响应{{end}} · {{.API.Elapsed}} ms · {{.API.Bytes}} B</p>{{else if .Origin}}<small>{{.Origin}}</small>{{end}}
{{range $j,$step:=.Steps}}<p><time>{{time .At}}</time>　{{if and (eq $case.FailedStep (stepNumber $j)) (failedStep $case)}}<strong class="failed">失败位置 · 第 {{stepNumber $j}} 步</strong>{{else}}第 {{stepNumber $j}} 步{{end}} · {{.Text}} {{if .Status}}<small class="{{.Status}}">{{status .Status}} · {{seconds .Duration}}</small>{{end}}{{if .Error}} <span class="failed">{{.Error}}</span>{{end}}</p>{{end}}
{{if and (eq .Status "failed") (not (failedStep .))}}<p>定位信息不足，无法确定具体失败步骤。</p>{{end}}
{{if caseError .}}<p class="failed">{{if and .API .FailureKind}}{{.FailureKind}} · {{end}}{{.Error}}</p>{{end}}
{{with sourceLatest .}}<details class="diagnosis" open><summary><strong>源码排查</strong> · {{if .Manual}}按当前源码补查{{else}}自动排查{{end}} · {{time .At}}</summary>
<p>运行事实 · {{.Fact}}</p><p>{{.Summary}}</p>
{{range .Versions}}<small>{{.Alias}} · {{.Kind}} · {{.State}}{{if .Commit}} · {{.Commit}} · {{.Worktree}}{{end}}</small><br>{{end}}
{{if .Hits}}<ol>{{range .Hits}}<li>{{.Alias}} · <code>{{.Path}}:{{.Line}}</code>{{if .Symbol}} · {{.Symbol}}{{end}} · 关联度{{.Strength}}<br><small>{{.Reason}}</small></li>{{end}}</ol>
<small>本机源码可能与部署版本不同。关联位置仅供排查，根因仍需验证。</small>{{end}}
<p>排查建议 · {{.Advice}}</p>
{{$hits := .Hits}}{{with .AI}}<div class="conclusion"><strong>AI 分析 · 待验证</strong>{{if .At}} <small>{{.Model}} · {{time .At}}</small>{{end}}<p>{{.Overview}}</p><p>可能根因 · {{.Cause}}</p><p>源码依据{{range .References}}<br><code>{{sourceRef $hits .}}</code>{{end}}</p><p>修复建议 · {{.Fix}}</p><p>验证方法 · {{.Verify}}</p></div>{{end}}</details>{{end}}
{{if .Video}}<details><summary>连续录屏</summary><video controls playsinline preload="metadata" style="width:100%" src="{{video $i .Video}}"></video></details>{{end}}
{{if .Screenshot}}<details><summary>页面截图</summary><a href="{{shot $i}}"><img src="{{shot $i}}" alt="{{.Name}} 页面截图"></a></details>{{end}}</article>{{end}}</main></html>`))

func makeReport(dir string, r Run) error {
	if h, err := loadSourceHistory(dir, r.ID); err == nil && len(h.Cases) > 0 {
		r.Cases = slices.Clone(r.Cases)
		for i, c := range r.Cases {
			if records := h.Cases[c.ID]; len(records) > 0 {
				r.Cases[i].SourceDetails = &SourceDetails{Records: records}
			}
		}
	}
	var out bytes.Buffer
	if err := report.Execute(&out, r); err != nil {
		return err
	}
	return writeAtomic(filepath.Join(dir, "index.html"), out.Bytes())
}
