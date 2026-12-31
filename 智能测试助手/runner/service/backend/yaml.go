package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/egoist/mygo"
)

func (w *Workbench) ExportYAML(name, source string) (bool, error) {
	path, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Title: "导出 YAML 脚本", DefaultPath: filepath.Base(name) + ".yaml", Filters: []mygo.FileFilter{{Name: "YAML", Extensions: []string{"yaml", "yml"}}}, CreateDirectories: true})
	if err != nil || path == "" {
		return false, err
	}
	if ext := strings.ToLower(filepath.Ext(path)); ext != ".yaml" && ext != ".yml" {
		return false, errors.New("请使用 .yaml 或 .yml 文件名")
	}
	if err := writeAtomic(path, []byte(source)); err != nil {
		return false, err
	}
	return true, nil
}

// Desktop saves and CLI runs share the editor's YAML parser. Parsing runs
// without model credentials, before Playwright starts or a provider is selected.
type caseRequirements struct{ model, script bool }

func (w *Workbench) prepareYAML(cases []TestCase) (bool, error) {
	return w.inspectCases(cases, map[string]caseRequirements{})
}
func (w *Workbench) inspectCases(cases []TestCase, requirements map[string]caseRequirements) (bool, error) {
	var rows []TestCase
	model := false
	for _, c := range cases {
		requirements[c.ID] = caseRequirements{model: c.Mode == "ai", script: c.Mode == "script"}
		if c.Mode == "yaml" {
			rows = append(rows, c)
		} else if c.Mode == "ai" {
			model = true
		}
	}
	if len(rows) == 0 {
		return model, nil
	}
	data, err := json.Marshal(rows)
	if err != nil {
		return false, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	lease, err := w.runtimeLease(false)
	if err != nil {
		return false, err
	}
	defer lease.Close()
	p, err := w.runnerPaths(ctx, true, false, "", false)
	if err != nil {
		return false, err
	}
	cmd := p.command(ctx, connection{}.env(), "e2e/yaml-check.mjs")
	cmd.Dir = w.root
	cmd.Stdin = bytes.NewReader(data)
	out, err := cmd.Output()
	var checked []struct {
		YAML, URL, Name, Error string
		Model, Javascript      bool
	}
	if err != nil || json.Unmarshal(out, &checked) != nil || len(checked) != len(rows) {
		return false, errors.New("无法校验 YAML，请检查 Node.js 版本及项目依赖")
	}
	j := 0
	for i, c := range cases {
		if c.Mode != "yaml" {
			continue
		}
		row := checked[j]
		j++
		if row.Error != "" {
			return false, fmt.Errorf("%s · %s", c.Name, row.Error)
		}
		if strings.TrimSpace(row.URL) == "" {
			return false, errors.New("请填写目标网址，或在 YAML 中指定 web.url")
		}
		if err := httpURL(row.URL); err != nil {
			return false, err
		}
		cases[i].Name = row.Name
		cases[i].URL = row.URL
		cases[i].YAML = row.YAML
		requirements[c.ID] = caseRequirements{model: row.Model, script: row.Javascript}
		model = model || row.Model
	}
	return model, nil
}
