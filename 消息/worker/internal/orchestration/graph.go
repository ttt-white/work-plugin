package orchestration

import "errors"

const MaxTasks = 16
const MaxFailures = 3
const DefaultConcurrency = 4

func Agent(id string) bool {
	switch id {
	case "pi", "claude", "codex", "antigravity":
		return true
	}
	return false
}

// Task positions are stable for the lifetime of a Run. Editing a pending edge
// may reference a later task, so admission must check the whole graph.
func Validate(edges [][]int) error {
	if len(edges) > MaxTasks {
		return errors.New("每次编排最多允许 16 个工作者")
	}
	state := make([]byte, len(edges))
	var visit func(int) error
	visit = func(i int) error {
		if i < 0 || i >= len(edges) {
			return errors.New("找不到依赖的任务")
		}
		switch state[i] {
		case 1:
			return errors.New("任务依赖形成循环")
		case 2:
			return nil
		}
		state[i] = 1
		for _, d := range edges[i] {
			if err := visit(d); err != nil {
				return err
			}
		}
		state[i] = 2
		return nil
	}
	for i := range edges {
		if err := visit(i); err != nil {
			return err
		}
	}
	return nil
}
