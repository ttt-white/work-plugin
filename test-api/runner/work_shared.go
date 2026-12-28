//go:build workrunner

package main

import (
	"fmt"
	"slices"
	"strings"
)

// Reconstruct the reference set inside the runner, from the same revision as the
// editor. A subsequent host approval always passes through write's version check.
func (v *workSession) editShared(p workPacket, a workArgs, dataset bool) (any, error) {
	w := v.w
	state := w.Library()
	var review SharedReview
	name, id, what := a.Shared.Name, a.Shared.ID, "公共步骤"
	if dataset {
		name, id, what = a.Dataset.Name, a.Dataset.ID, "共享数据集"
		if id == "" {
			return w.saveDataset(a.Dataset, nil)
		}
		for _, d := range state.Datasets {
			if d.ID == id {
				review.Dataset = &d
				break
			}
		}
		if review.Dataset == nil {
			return nil, errSharedChanged
		}
	} else {
		if id == "" {
			return w.saveShared(a.Shared, nil)
		}
		for _, d := range state.SharedSteps {
			if d.ID == id {
				review.Step = &d
				break
			}
		}
		if review.Step == nil {
			return nil, errSharedChanged
		}
	}
	used := map[string]bool{}
	var names []string
	for _, c := range state.Cases {
		if (dataset && c.DatasetID == id) || (!dataset && c.usesStep(id)) {
			used[c.ID] = true
			review.CaseIDs = append(review.CaseIDs, c.ID)
			names = append(names, c.Name)
		}
	}
	for _, s := range state.Suites {
		if slices.ContainsFunc(s.CaseIDs, func(k string) bool { return used[k] }) {
			review.SuiteIDs = append(review.SuiteIDs, s.ID)
		}
	}
	for _, t := range state.Timed {
		if slices.Contains(review.SuiteIDs, t.SuiteID) {
			review.TimedIDs = append(review.TimedIDs, t.SuiteID)
		}
	}
	if !p.Approved && len(names) > 0 {
		return workApproval("更新"+what, fmt.Sprintf("%s 将影响 %d 个用例、%d 个套件、%d 项定时回归。\n%s", name, len(names), len(review.SuiteIDs), len(review.TimedIDs), strings.Join(names, "\n")), "")
	}
	if dataset {
		return w.saveDataset(a.Dataset, &review)
	}
	return w.saveShared(a.Shared, &review)
}
