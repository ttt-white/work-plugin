package backend

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// Install only in the temporary Work test service. The synthetic agent checks
// the isolation flags and records exactly what the host sent to the process.
func installKnowledgeTestModel(t *testing.T, s *PluginService) string {
	t.Helper()
	bin := t.TempDir()
	agent := filepath.Join(bin, "pi")
	stub := `#!/bin/sh
set -eu
case "$*" in
  *--no-session*--no-tools*--no-mcp*--no-extensions*--provider\ test*--model\ synthetic) ;;
  *) exit 2;;
esac
cat > "$KB_FIXTURE_PROMPT"
echo call >> "$KB_FIXTURE_CALLS"
echo '{"matches":[{"id":1,"line":2}],"terms":[]}'
`
	if err := os.WriteFile(agent, []byte(stub), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("KB_FIXTURE_PROMPT", filepath.Join(bin, "prompt"))
	t.Setenv("KB_FIXTURE_CALLS", filepath.Join(bin, "calls"))
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	if path, err := exec.LookPath("pi"); err != nil || path != agent {
		t.Fatal("test agent not isolated")
	}
	s.app.Models.mu.Lock()
	defer s.app.Models.mu.Unlock()
	s.app.Models.Models = []Model{{Agent: "pi", Value: "test/synthetic", Label: "测试模型", Default: true}}
	return bin
}
