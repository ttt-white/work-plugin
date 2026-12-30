// Work testing/1. The host provides an already selected asset bundle, never a path.
// This file belongs to the testing service, not to the iframe package.
package main

import (
	"errors"
	"fmt"
	"strings"
)

// The panel sends the dependency closure for the selected case IDs. Recheck it
// against the actual payload, then use Test's single-copy transaction. Never mix
// existing and imported IDs or import previous grants/settings/history.
func (v *workSession) importAssets(p workPacket, a workArgs) (any, error) {
	if len(a.Text) > 8<<20 || len(a.IDs) == 0 || len(a.IDs) > 5000 {
		return nil, errors.New("请提供 8 MiB 以内的备份，选择 1 至 5000 条用例")
	}
	if v.kind != "api" && v.kind != "web" && v.kind != "trial" {
		return nil, workInvalid
	}
	bundle, err := readBackup(a.Text)
	if err != nil {
		return nil, err
	}
	ids := map[string]bool{}
	for _, id := range a.IDs {
		if id == "" || ids[id] {
			return nil, workInvalid
		}
		ids[id] = true
	}
	if len(ids) != len(bundle.Cases) {
		return nil, errors.New("选择的用例和备份内容不一致")
	}
	if v.kind != "api" && len(bundle.Catalogs) > 0 {
		return nil, workInvalid
	}
	if v.kind == "trial" && len(bundle.Suites) > 0 {
		return nil, workInvalid
	}
	kinds := map[string]string{}
	var review strings.Builder
	for i, c := range bundle.Cases {
		if !ids[c.ID] || kinds[c.ID] != "" || (c.Mode == "api" && v.kind != "api") || (c.Mode != "api" && c.API != nil) || (v.kind == "trial" && c.EgoScript != "") {
			return nil, workInvalid
		}
		if c.API != nil && len(c.API.Extracts) > 0 {
			return nil, errors.New("请先移除调用动线的临时变量")
		}
		if c.Mode == "" {
			c.Mode = "ai"
		}
		kinds[c.ID] = c.Mode
		fmt.Fprintf(&review, "%d. %s · %s\n", i+1, c.Mode, c.Name)
	}
	for _, suite := range bundle.Suites {
		if suite.Flow && v.kind != "api" || suite.Browser == "api" && v.kind != "api" {
			return nil, workInvalid
		}
		for _, id := range suite.CaseIDs {
			if kinds[id] == "" {
				return nil, errors.New("套件依赖的用例缺失，请重新选择完整备份")
			}
			if (kinds[id] == "api") != (suite.Browser == "api" && !suite.Flow) {
				return nil, errors.New("套件与用例类型不匹配")
			}
		}
	}
	v.w.mu.Lock()
	state, generation := v.w.state, v.w.generation
	v.w.mu.Unlock()
	next, preview, err := restorePlan(state, bundle)
	if err != nil {
		return nil, err
	}
	if preview.Missing != 0 {
		return nil, errors.New("导入依赖不完整，未写入项目")
	}
	if err = v.w.checkImportedYAML(next.Cases[len(state.Cases):]); err != nil {
		return nil, err
	}
	if !p.Approved {
		return workApproval("导入独立副本", fmt.Sprintf("%d 个分组、%d 个用例、%d 个数据集、%d 个公共步骤、%d 个环境、%d 个套件。\n不执行测试，不导入授权、密钥、历史、定时任务或运行设置。调用动线需重新采集。\n%s", preview.Projects, preview.Cases, preview.Datasets, preview.Steps, preview.Environments, preview.Suites, review.String()), "")
	}
	v.w.mu.Lock()
	defer v.w.mu.Unlock()
	if v.w.generation != generation {
		return nil, errors.New("测试库已改变，请重新预览备份")
	}
	if err = v.w.save(next); err != nil {
		return nil, err
	}
	return preview, nil
}
