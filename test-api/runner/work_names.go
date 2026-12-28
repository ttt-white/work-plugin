package main

import "regexp"

var workRowSuffix = regexp.MustCompile(" · 数据 [0-9]+$")
var workFlowSuffix = regexp.MustCompile(" · 调用 [0-9]+ · /[^ ]*$")

func workBatchName(r Run) string {
	if r.SuiteName != "" || len(r.Cases) == 0 {
		return r.SuiteName
	}
	first := r.Cases[0]
	if first.Flow != nil {
		for _, c := range r.Cases[1:] {
			if c.Flow == nil || c.Flow.Ref.CaseID != first.Flow.Ref.CaseID {
				return "批量调用动线"
			}
		}
		// The canonical row name contains the source, optional data row, then the call.
		source := workFlowSuffix.ReplaceAllString(first.Name, "")
		if source == first.Name || source == "" {
			return "调用动线"
		}
		return workRowSuffix.ReplaceAllString(source, "") + " · 动线"
	}
	for _, c := range r.Cases[1:] {
		if c.subject() != first.subject() {
			return "批量回归"
		}
	}
	if first.BaseID != "" {
		return workRowSuffix.ReplaceAllString(first.Name, "")
	}
	return first.Name
}
