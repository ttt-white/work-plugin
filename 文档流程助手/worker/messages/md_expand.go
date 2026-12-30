package messages

import (
	"errors"
	"fmt"
	"slices"
	"strings"
)

type MDRetry struct {
	MaxRetries int    `json:"maxRetries" yaml:"max_retries"`
	Repair     string `json:"repair" yaml:"repair"`
}
type MDRepair struct {
	ID           string            `json:"id" yaml:"id"`
	Role         string            `json:"role" yaml:"role"`
	Prompt       string            `json:"prompt" yaml:"prompt"`
	Verification *TaskVerification `json:"verification" yaml:"verification"`
}
type MDNode struct {
	ID          string `json:"id"`
	LogicalStep string `json:"logicalStep"`
	Kind        string `json:"kind"`
	Attempt     int    `json:"attempt"`
}
type mdExpanded struct {
	MDStep
	Node         MDNode
	DependsOn    []int
	RecoveryOf   []int
	ReadOnly     bool
	logicalNeeds []string
}

// Expand before confirmation. No provider can add attempts or repair grants at
// runtime. The terminal collector exposes one logical outcome to dependants.
func expandMDWorkflow(d MDDocument, roles map[string]MDDocument, policy MDDocument) ([]mdExpanded, error) {
	repairs := map[string]MDRepair{}
	for _, repair := range d.Repairs {
		if !mdID.MatchString(repair.ID) {
			return nil, errors.New("修复模板 id 无效")
		}
		if _, ok := repairs[repair.ID]; ok {
			return nil, errors.New("重复修复模板 id")
		}
		role, ok := roles[repair.Role]
		if !ok || !slices.Contains(policy.Permissions, role.Permission) {
			return nil, errors.New("修复模板角色缺失或超出 policy 权限")
		}
		if strings.TrimSpace(repair.Prompt) == "" || len(repair.Prompt) > 16<<10 || repair.Verification == nil {
			return nil, errors.New("修复模板必须定义 prompt 和 verification")
		}
		if err := validateVerification(repair.Verification); err != nil {
			return nil, err
		}
		if len(repair.Verification.Commands) > 0 && (!policy.AllowCommands || role.Permission != "edit") {
			return nil, errors.New("修复命令需要 policy.allow_commands 和 edit 权限")
		}
		repairs[repair.ID] = repair
	}
	steps := append([]MDStep{}, d.Steps...)
	logical := OrchestrationRequest{Tasks: make([]WorkerTask, len(steps))}
	logicalIndex := map[string]int{}
	for i, step := range steps {
		logicalIndex[step.ID] = i
	}
	exclusive := make([]bool, len(steps))
	for i, step := range steps {
		for _, dep := range step.Needs {
			logical.Tasks[i].DependsOn = append(logical.Tasks[i].DependsOn, logicalIndex[dep])
		}
		exclusive[i] = roles[step.Role].Permission != "read"
		if step.Retry != nil {
			if step.Retry.MaxRetries < 1 || step.Retry.MaxRetries > 3 {
				return nil, errors.New("max_retries 必须为 1..3；不重试时省略 retry")
			}
			repair, ok := repairs[step.Retry.Repair]
			if !ok {
				return nil, errors.New("retry 引用了不存在的修复模板")
			}
			exclusive[i] = exclusive[i] || roles[repair.Role].Permission != "read"
		}
	}
	// Order logical groups, never depend on a skipped internal repair node.
	for i := range steps {
		for j := 0; j < i; j++ {
			if (exclusive[i] || exclusive[j]) && !logical.dependsOn(i, j) && !logical.dependsOn(j, i) {
				if steps[i].When != "" || steps[j].When != "" {
					return nil, errors.New("共用可写工作区的条件步骤必须显式声明依赖顺序")
				}
				logical.Tasks[i].DependsOn = append(logical.Tasks[i].DependsOn, j)
			}
		}
	}
	if err := validateGraph(logical.Tasks); err != nil {
		return nil, err
	}
	for i := range steps {
		steps[i].Needs = nil
		for _, j := range logical.Tasks[i].DependsOn {
			steps[i].Needs = append(steps[i].Needs, steps[j].ID)
		}
	}
	out := []mdExpanded{}
	terminal := map[string]int{}
	for _, step := range steps {
		start := len(out)
		base := step
		base.Retry = nil
		base.Needs = nil
		out = append(out, mdExpanded{MDStep: base, Node: MDNode{step.ID, step.ID, "attempt", 1}, logicalNeeds: step.Needs})
		attempts := []int{start}
		group := []int{start}
		previous := start
		if step.Retry != nil {
			repair := repairs[step.Retry.Repair]
			for n := 1; n <= step.Retry.MaxRetries; n++ {
				repairIndex := len(out)
				repairID := fmt.Sprintf("%s/repair/%d", step.ID, n)
				out = append(out, mdExpanded{MDStep: MDStep{ID: repairID, Role: repair.Role, Prompt: repair.Prompt, When: "failure", Verification: repair.Verification}, Node: MDNode{repairID, step.ID, "repair", n}, DependsOn: []int{previous}})
				retryIndex := len(out)
				retryID := fmt.Sprintf("%s/attempt/%d", step.ID, n+1)
				retry := base
				retry.ID = retryID
				retry.When = ""
				out = append(out, mdExpanded{MDStep: retry, Node: MDNode{retryID, step.ID, "attempt", n + 1}, DependsOn: []int{repairIndex}})
				group = append(group, repairIndex, retryIndex)
				attempts = append(attempts, retryIndex)
				previous = retryIndex
			}
			collectorID := step.ID + "/result"
			out = append(out, mdExpanded{MDStep: MDStep{ID: collectorID, Role: step.Role, When: "any_success", Prompt: "只读汇总本逻辑任务中已经验收通过的尝试及其交付。不得编辑、重复执行任务或改变规则。说明失败与修复历史，引用成功尝试的结果。"}, Node: MDNode{collectorID, step.ID, "result", 0}, DependsOn: attempts, RecoveryOf: group, ReadOnly: true})
			previous = len(out) - 1
		}
		terminal[step.ID] = previous
	}
	if len(out) > policy.MaxTasks || len(out) > 16 {
		return nil, fmt.Errorf("展开后共 %d 项任务，超过 policy.max_tasks 或宿主上限 16", len(out))
	}
	graph := make([]WorkerTask, len(out))
	for i := range out {
		for _, dep := range out[i].logicalNeeds {
			out[i].DependsOn = append(out[i].DependsOn, terminal[dep])
		}
		graph[i].DependsOn = out[i].DependsOn
	}
	if err := validateGraph(graph); err != nil {
		return nil, err
	}
	return out, nil
}
