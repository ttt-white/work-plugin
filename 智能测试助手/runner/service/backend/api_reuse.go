package main

import (
	"errors"
	"os"
	"slices"
)

// Only suggest one-to-one matches within the same source, data row, project
// and destination. Never silently transfer user inputs when a flow changes.
type FlowSuggestion struct {
	Index    int        `json:"index"`
	Previous int        `json:"previous"`
	Request  APIRequest `json:"request"`
	Disabled bool       `json:"disabled"`
}

func stepIdentity(c ObservedCall) string {
	keys := slices.Clone(c.Query)
	slices.Sort(keys)
	return digest([]any{c.Origin, c.Method, c.Path, keys, c.Body})
}
func matchFlowSteps(before, now []APIFlowStep) []FlowSuggestion {
	unique := map[string]int{}
	counts := map[string]int{}
	for i, s := range before {
		key := stepIdentity(s.Call)
		counts[key]++
		unique[key] = i
	}
	for _, s := range now {
		counts[stepIdentity(s.Call)]++
	}
	var out []FlowSuggestion
	for i, s := range now {
		key := stepIdentity(s.Call)
		idx, ok := unique[key]
		if !ok || counts[key] != 2 {
			continue
		}
		prev := before[idx]
		if !prev.Disabled && digest(prev.Request) == digest(prev.Call.template()) {
			continue
		}
		out = append(out, FlowSuggestion{Index: i, Previous: idx, Request: *prev.Request.portable(), Disabled: prev.Disabled})
	}
	return out
}
func (w *Workbench) suggestFlow(s Workspace, current resolvedFlow, started int64) []FlowSuggestion {
	if _, err := os.Stat(current.path); !errors.Is(err, os.ErrNotExist) {
		return nil
	}
	history, err := w.summaries()
	if err != nil {
		return nil
	}
	for _, r := range history {
		if r.ID == current.Ref.RunID || r.Started >= started || r.Browser == "api" || !complete(r) || agentSource(r.Source) {
			continue
		}
		if !slices.ContainsFunc(r.Cases, func(c CaseResult) bool {
			return c.ID == current.Ref.RowID && c.subject() == current.source.ID && c.ProjectID == current.source.ProjectID && c.Origin == current.origin && c.Capture != nil && !c.Capture.Truncated && !c.Capture.Unavailable
		}) {
			continue
		}
		prev, err := w.findRun(r.ID)
		if err != nil {
			return nil
		}
		ref := current.Ref
		ref.RunID = r.ID
		old, err := w.resolveFlow(s, ref, prev)
		if err != nil || !fileExists(old.path) {
			return nil
		}
		return matchFlowSteps(old.Steps, current.Steps)
	}
	return nil
}
