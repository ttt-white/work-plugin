package messages

import (
	"slices"

	"unicode/utf8"
	"work-messages/internal/orchestration"
)

func validateGraph(tasks []WorkerTask) error {
	edges := make([][]int, len(tasks))
	for i, t := range tasks {
		edges[i] = t.DependsOn
	}
	return orchestration.Validate(edges)
}

func taskPaths(c OrchestrationRequest, t WorkerTask) (string, string) {
	project, path := t.ProjectPath, t.WorkspacePath
	if project == "" {
		project = c.ProjectPath
	}
	if path == "" {
		path = project
		if project == c.ProjectPath {
			path = c.WorkspacePath
		}
	}
	return project, path
}

// Call only after graph validation. Tasks ordered transitively cannot overlap.

func (c OrchestrationRequest) dependsOn(i, target int) bool {
	var seen [workerLimit]bool
	var visit func(int) bool
	visit = func(i int) bool {
		if seen[i] {
			return false
		}
		seen[i] = true
		for _, dep := range c.Tasks[i].DependsOn {
			if dep == target || visit(dep) {
				return true
			}
		}
		return false
	}
	return visit(i)
}

func (r *OrchestrationRun) taskIndex(id string) int {
	return slices.IndexFunc(r.Tasks, func(t OrchestrationTask) bool { return t.ID == id })
}

func (r *OrchestrationRun) dispatch(id string) *WorkerDispatch {
	for i := range r.Dispatches {
		if r.Dispatches[i].ID == id {
			return &r.Dispatches[i]
		}
	}
	return nil
}
func workerText(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	for limit > 0 && !utf8.RuneStart(text[limit]) {
		limit--
	}
	return text[:limit] + "…"
}
func (list AutomationList) index(id string, revision int) (int, error) {
	i := slices.IndexFunc(list.Automations, func(a Automation) bool { return id == a.ID })
	if i < 0 || list.Automations[i].Revision != revision {
		return -1, errAutomationChanged
	}
	return i, nil
}

func (list AutomationList) run(id string) (AutomationRun, error) {
	for _, run := range list.Runs {
		if run.ID == id {
			return run, nil
		}
	}
	return AutomationRun{}, errAutomationRunGone
}
