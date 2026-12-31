package main

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

// CaseBundle contains just the selected definitions and their dependencies.
// File IDs are local references, never IDs to update in the destination.
type CaseBundle struct {
	Datasets    []Dataset    `json:"datasets,omitempty"`
	Projects    []Project    `json:"projects"`
	Cases       []TestCase   `json:"cases"`
	SharedSteps []SharedStep `json:"sharedSteps"`
}

// The same encoder prepares the file for a browser download and a native save.
func (d *Desktop) ExportCases(format, content string) (bool, error) {
	if content == "" || len(content) > 32<<20 {
		return false, errors.New("用例文件不能为空或超过 32 MB，请分批导出")
	}
	switch format {
	case "csv-template":
		return saveDocument("保存 CSV 用例模板", appName+"-cases-template", "csv", []byte(content))
	case "api-template":
		return saveDocument("保存 CSV 接口模板", appName+"-api-template", "csv", []byte(content))
	case "json", "csv":
		return saveDocument("导出测试用例", appName+"-cases-"+time.Now().Format("20060102-150405.000"), format, []byte(content))
	default:
		return false, errors.New("请选择 JSON 或 CSV 格式")
	}
}

func (d *Desktop) ImportCases(bundle CaseBundle, separate bool, projectID string) (string, error) {
	return localCall[string](d.client, "importCases", desktopArgs{CaseBundle: bundle, Enabled: separate, ID: projectID})
}

func (w *Workbench) checkImportedYAML(cases []TestCase) error {
	checked := slices.Clone(cases)
	if _, err := w.prepareYAML(checked); err != nil {
		return err
	}
	for i, c := range checked {
		if c.URL != cases[i].URL {
			return fmt.Errorf("第 %d 条用例的 YAML 目标与入口网址不一致", i+1)
		}
	}
	return nil
}

// Never hold the workspace lock while Node checks YAML. Commit the entire
// batch once, and never replace changes made during validation.
func (w *Workbench) importCases(b CaseBundle, separate bool, projectID string) (string, error) {
	if len(b.Cases) == 0 {
		return "", errors.New("请至少选择一条用例")
	}
	for i, c := range b.Cases {
		if strings.TrimSpace(c.Name) == "" {
			return "", fmt.Errorf("第 %d 条用例缺少名称", i+1)
		}
	}
	w.mu.Lock()
	next, generation := w.state, w.generation
	w.mu.Unlock()
	if separate {
		projectID = next.newImportGroup("导入用例").ID
	} else {
		if projectID != "" && next.projectIndex(projectID) < 0 {
			return "", errNoProject
		}
		b.Projects = nil
		b.Cases = slices.Clone(b.Cases)
		for i := range b.Cases {
			b.Cases[i].ProjectID = ""
		}
	}
	start := len(next.Cases)
	if err := next.appendCaseCopies(b, projectID, map[string]string{}, map[string]string{}); err != nil {
		return "", err
	}
	if err := w.checkImportedYAML(next.Cases[start:]); err != nil {
		return "", err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.generation != generation {
		return "", errors.New("工作区已变化，请重新确认导入")
	}
	if err := w.save(next); err != nil {
		return "", err
	}
	return next.Cases[start].ID, nil
}
