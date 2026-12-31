package main

import (
	"errors"
	"strings"
)

// PromptTrial is a desktop-only, single-use input. It cannot select a saved
// case, inherit a login, expand a shared step or override a site's mapping.
type PromptTrial struct {
	ReplanningLimit *int64 `json:"replanningLimit,omitempty"`
	URL             string `json:"url"`
	Steps           string `json:"steps"`
	Expected        string `json:"expected"`
	Script          string `json:"script,omitempty"`
	TrialRunID      string `json:"trialRunID,omitempty"`
}

func trialOptions(in LaunchRequest, findRun func(string) (Run, error)) (launchOptions, error) {
	var opts launchOptions
	if len(in.Flows)+len(in.CaseIDs)+len(in.KeepOrigins) != 0 || in.SuiteID != "" || in.RetryID != "" ||
		(in.EnvironmentID != "" && in.EnvironmentID != "original") || in.Workers != 1 ||
		(in.Browser != "headed" && in.Browser != "headless") {
		return opts, errors.New("提示词试跑仅支持在原址单独运行一条 Chromium 用例")
	}
	t := in.Trial
	if err := validateReplanning(t.ReplanningLimit); err != nil {
		return opts, err
	}
	row := TestCase{Mode: "ai", Name: "提示词试跑", URL: t.URL, Steps: t.Steps, Expected: t.Expected}
	if err := row.validate(); err != nil {
		return opts, err
	}
	if strings.Contains(row.Steps, "{{step:") || strings.Contains(t.Script, "{{step:") {
		return opts, errors.New("请将公共步骤展开后再试跑")
	}
	title := []rune(strings.SplitN(row.Steps, "\n", 2)[0])
	row.Name += " · " + string(title[:min(len(title), 36)])
	row.ID = "trial-" + caseVersion(row)
	if t.TrialRunID != "" || t.Script != "" {
		run, err := findRun(t.TrialRunID)
		if err != nil || run.Source != "trial" || run.Status != "passed" || run.Browser != in.Browser || len(run.Cases) != 1 ||
			run.Cases[0].ID != row.ID || run.Cases[0].Status != "passed" || run.Cases[0].Mode != "ai" ||
			run.Cases[0].Version != caseVersion(row) {
			return opts, errors.New("请先用相同的网址、提示词、预期和浏览器完成试跑")
		}
		row.Mode = "script"
		row.Script = t.Script
		row.Name = strings.Replace(row.Name, "提示词试跑", "脚本复跑", 1)
		if err := row.validate(); err != nil {
			return opts, err
		}
	}
	return launchOptions{Source: "trial", Files: []TestCase{row}, IDs: []string{row.ID}, Browser: in.Browser, Workers: 1, PreviewKey: in.PreviewKey, ReplanningLimit: t.ReplanningLimit}, nil
}

func (d *Desktop) ExportPlaywright(name, source string) (bool, error) {
	if strings.TrimSpace(source) == "" {
		return false, errors.New("没有可导出的 Playwright 脚本")
	}
	return saveDocument("导出 Playwright 测试文件", name+".spec", "ts", []byte(source))
}
