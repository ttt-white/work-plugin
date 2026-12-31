package main

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/egoist/mygo"
)

type junitIssue struct {
	Type    string `xml:"type,attr"`
	Message string `xml:"message,attr"`
	Detail  string `xml:",chardata"`
}
type junitCase struct {
	Name     string      `xml:"name,attr"`
	Group    string      `xml:"classname,attr"`
	Duration string      `xml:"time,attr"`
	Failure  *junitIssue `xml:"failure,omitempty"`
	Skipped  *junitIssue `xml:"skipped,omitempty"`
}
type junitSuite struct {
	XMLName   xml.Name    `xml:"testsuite"`
	Name      string      `xml:"name,attr"`
	Timestamp string      `xml:"timestamp,attr"`
	Duration  string      `xml:"time,attr"`
	Total     int         `xml:"tests,attr"`
	Failures  int         `xml:"failures,attr"`
	Skipped   int         `xml:"skipped,attr"`
	Cases     []junitCase `xml:"testcase"`
}

func junitReport(r Run) ([]byte, error) {
	seconds := func(ms int64) string { return fmt.Sprintf("%.3f", float64(ms)/1000) }
	s := junitSuite{Name: r.SuiteName, Timestamp: time.UnixMilli(r.Started).UTC().Format(time.RFC3339), Duration: seconds(r.Duration)}
	if s.Name == "" {
		s.Name = appName
	}
	for _, c := range r.Cases {
		item := junitCase{Name: c.Name, Group: r.Browser + "." + c.Mode, Duration: seconds(c.Duration)}
		switch c.Status {
		case "passed":
		case "failed":
			kind, advice := classify(c, r.Error)
			item.Failure = &junitIssue{Type: kind, Message: c.Error, Detail: advice}
			s.Failures++
		default:
			item.Skipped = &junitIssue{Message: statusName(c.Status)}
			s.Skipped++
		}
		s.Cases = append(s.Cases, item)
	}
	if r.Status == "failed" && s.Failures == 0 {
		s.Cases = append(s.Cases, junitCase{Name: "批次执行", Group: appName, Duration: "0.000", Failure: &junitIssue{Type: "批次", Message: r.Error}})
		s.Failures++
	}
	s.Total = len(s.Cases)
	b, err := xml.MarshalIndent(s, "", "  ")
	return append([]byte(xml.Header), b...), err
}

// A strict allowlist keeps names, URLs, IDs, screenshots, prompts and raw
// errors out of the shareable summary, including old unstructured reports.
func summaryReport(r Run) ([]byte, error) {
	counts := map[string]int{"通过": 0, "失败": 0, "未完成": 0}
	failures := map[string]int{}
	for _, c := range r.Cases {
		switch c.Status {
		case "passed":
			counts["通过"]++
		case "failed":
			counts["失败"]++
			kind, _ := classify(c, r.Error)
			failures[kind]++
		case "skipped":
			counts["已跳过"]++
		default:
			counts["未完成"]++
		}
	}
	return json.MarshalIndent(map[string]any{"总数": len(r.Cases), "耗时毫秒": r.Duration, "结果": counts, "失败分类": failures, "批次状态": statusName(r.Status)}, "", "  ")
}
func reportBytes(r Run, format string) ([]byte, string, error) {
	if !complete(r) {
		return nil, "", errors.New("请等待批次完成后导出")
	}
	switch format {
	case "html", "html-source":
		copy := r.snapshot()
		// An error stack from the original runner can also contain workstation
		// paths. Do not let it bypass filtering through the pre-existing fields.
		hidePath := func(s string) string { return localPath.ReplaceAllString(s, "[本机路径]") }
		copy.Error = hidePath(copy.Error)
		copy.SuiteName = hidePath(copy.SuiteName)
		copy.EnvironmentName = hidePath(copy.EnvironmentName)
		copy.Model = hidePath(copy.Model)
		copy.Replay = false
		for i := range copy.Cases {
			c := &copy.Cases[i]
			c.Video = ""
			c.Screenshot = false
			c.Name = hidePath(c.Name)
			c.Error = hidePath(c.Error)
			for j := range c.Steps {
				c.Steps[j].Text = hidePath(c.Steps[j].Text)
				c.Steps[j].Error = hidePath(c.Steps[j].Error)
			}
			c.SourceDetails = sharedDiagnosis(*c, format == "html-source")
		}
		var out bytes.Buffer
		err := report.Execute(&out, copy)
		return out.Bytes(), "html", err
	case "junit":
		b, err := junitReport(r)
		return b, "xml", err
	case "summary":
		b, err := summaryReport(r)
		return b, "json", err
	}
	return nil, "", errors.New("不支持的报告格式")
}
func saveDocument(title, name, ext string, content []byte) (bool, error) {
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Title: title, DefaultPath: filepath.Base(name) + "." + ext, Filters: []mygo.FileFilter{{Name: strings.ToUpper(ext), Extensions: []string{ext}}}, CreateDirectories: true})
	if err != nil || path == "" {
		return false, err
	}
	if !strings.EqualFold(filepath.Ext(path), "."+ext) {
		return false, errors.New("请使用 ." + ext + " 后缀")
	}
	if err = writeAtomic(path, content); err != nil {
		return false, err
	}
	return true, nil
}
func (d *Desktop) ExportReport(id, format string) (bool, error) {
	r, err := d.RunDetail(id)
	if err != nil {
		return false, err
	}
	data, ext, err := reportBytes(r, format)
	if err != nil {
		return false, err
	}
	return saveDocument("导出测试报告", appName+"-"+format+"-"+time.UnixMilli(r.Started).Format("20060102-150405"), ext, data)
}

// Opt-in export has a narrower allowlist than the private HTML. Do not attach
// git information, identifiers, method names, snippets or workstation paths.
func sharedDiagnosis(c CaseResult, include bool) *SourceDetails {
	if !include || c.Status != "failed" || c.SourceDetails == nil || len(c.SourceDetails.Records) == 0 {
		return nil
	}
	records := c.SourceDetails.Records
	latest := records[len(records)-1]
	safe := SourceDiagnosis{At: latest.At, Manual: latest.Manual, Fact: cleanSourceText(latest.Fact, 480), Summary: cleanSourceText(latest.Summary, 500), Advice: cleanSourceText(latest.Advice, 500)}
	for _, h := range latest.Hits {
		if !allowedSource(h.Path) || strings.ContainsAny(h.Alias, "/\\:") {
			return nil
		}
		safe.Hits = append(safe.Hits, SourceHit{Alias: cleanSourceText(h.Alias, 180), Path: h.Path, Line: h.Line, Strength: cleanSourceText(h.Strength, 12), Reason: cleanSourceText(h.Reason, 200)})
	}
	if ai := latest.AI; ai != nil {
		safe.AI = &SourceConclusion{Overview: cleanSourceText(ai.Overview, 1500), Cause: cleanSourceText(ai.Cause, 1500), Fix: cleanSourceText(ai.Fix, 1500), Verify: cleanSourceText(ai.Verify, 1500), References: ai.References}
	}
	return &SourceDetails{Records: []SourceDiagnosis{safe}}
}
