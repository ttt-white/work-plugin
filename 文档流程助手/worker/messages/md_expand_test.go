package messages

import (
	"testing"
)

func expansionFixture() (MDDocument, map[string]MDDocument, MDDocument) {
	v := &TaskVerification{Manual: true}
	d := MDDocument{Steps: []MDStep{{ID: "build", Role: "dev", Prompt: "build", Verification: v, Retry: &MDRetry{MaxRetries: 2, Repair: "fix"}}, {ID: "report", Role: "dev", Prompt: "report", Needs: []string{"build"}, Verification: v}}, Repairs: []MDRepair{{ID: "fix", Role: "fixer", Prompt: "fix only the reported failure", Verification: v}}}
	roles := map[string]MDDocument{"dev": {ID: "dev", Permission: "edit"}, "fixer": {ID: "fixer", Permission: "edit"}}
	return d, roles, MDDocument{MaxTasks: 16, Permissions: []string{"edit"}}
}
func TestMDExpansionIsBoundedAndDownstreamUsesLogicalResult(t *testing.T) {
	d, roles, policy := expansionFixture()
	nodes, err := expandMDWorkflow(d, roles, policy)
	if err != nil {
		t.Fatal(err)
	}
	if len(nodes) != 7 || nodes[5].When != "any_success" || !nodes[5].ReadOnly || nodes[5].Verification != nil {
		t.Fatal(nodes)
	}
	if len(nodes[5].RecoveryOf) != 5 || len(nodes[5].DependsOn) != 3 || nodes[6].DependsOn[0] != 5 {
		t.Fatal("downstream bypassed recovery collector", nodes)
	}
	if nodes[1].When != "failure" || nodes[1].Role != "fixer" || nodes[2].DependsOn[0] != 1 || nodes[3].DependsOn[0] != 2 || nodes[4].Node.Attempt != 3 {
		t.Fatal(nodes)
	}
	if d.Steps[0].Retry.MaxRetries != 2 || len(d.Steps[1].Needs) != 1 {
		t.Fatal("expansion mutated source")
	}
	policy.MaxTasks = 6
	if _, err = expandMDWorkflow(d, roles, policy); err == nil {
		t.Fatal("expanded cap ignored")
	}
	policy.MaxTasks = 16
	d.Steps[0].Retry.MaxRetries = 4
	if _, err = expandMDWorkflow(d, roles, policy); err == nil {
		t.Fatal("unbounded retries")
	}
}
func TestMDExpansionRequiresDeclaredRepairAndPolicy(t *testing.T) {
	d, roles, policy := expansionFixture()
	d.Steps[0].Retry.Repair = "missing"
	if _, err := expandMDWorkflow(d, roles, policy); err == nil {
		t.Fatal("missing repair")
	}
	d.Steps[0].Retry.Repair = "fix"
	delete(roles, "fixer")
	if _, err := expandMDWorkflow(d, roles, policy); err == nil {
		t.Fatal("missing repair role")
	}
	roles["fixer"] = MDDocument{Permission: "read"}
	if _, err := expandMDWorkflow(d, roles, policy); err == nil {
		t.Fatal("repair exceeded policy")
	}
}
func TestMDExpansionSerializesGroupsThroughCollector(t *testing.T) {
	d, roles, policy := expansionFixture()
	d.Steps[1].Needs = nil
	nodes, err := expandMDWorkflow(d, roles, policy)
	if err != nil {
		t.Fatal(err)
	}
	if len(nodes[6].DependsOn) != 1 || nodes[6].DependsOn[0] != 5 {
		t.Fatal("serialization depended on skipped repair", nodes[6])
	}
	d.Steps[1].When = "failure"
	if _, err = expandMDWorkflow(d, roles, policy); err == nil {
		t.Fatal("implicit edges changed a failure predicate")
	}
}
