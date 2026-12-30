// Added only to a temporary Go test build. No plugin code can load this file.
package main

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// Use the real Work test service and scheduler, with a temporary project,
// in-memory credentials and the loopback-only counting model in runner.mjs.
func TestTrialPluginRunner(t *testing.T) {
	origin, err := url.Parse(os.Getenv("TRIAL_FIXTURE"))
	if err != nil || origin.Scheme != "http" || origin.Hostname() != "127.0.0.1" || origin.Port() == "" || origin.User != nil || origin.Path != "" {
		t.Fatal("requires a local fixture")
	}
	root := filepath.Join(t.TempDir(), "runner")
	if err := os.MkdirAll(filepath.Join(root, "tools"), 0700); err != nil {
		t.Fatal(err)
	}
	// The local Homebrew Node executable resolves its libraries relative to its install path.
	node := os.Getenv("TRIAL_NODE")
	if !filepath.IsAbs(node) || strings.ContainsAny(node, "$`\"\\\n") {
		t.Fatal("invalid node path")
	}
	if err := os.WriteFile(filepath.Join(root, "tools", nodeName), []byte("#!/bin/sh\nexec "+strconv.Quote(node)+" \"$@\"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	playwright, err := filepath.EvalSymlinks(filepath.Join(projectRoot(), "node_modules", "playwright"))
	if err != nil {
		t.Fatal(err)
	}
	for link, src := range map[string]string{
		"tools/base": projectRoot(), "tools/midscene": projectRoot(),
		"tools/node_modules": filepath.Dir(playwright), "e2e": filepath.Join(projectRoot(), "e2e"),
		"runtime": filepath.Join(projectRoot(), "runtime"), "package.json": filepath.Join(projectRoot(), "package.json"),
	} {
		if err := os.Symlink(src, filepath.Join(root, link)); err != nil {
			t.Fatal(err)
		}
	}
	s := newWorkServer(root, t.TempDir(), 2)
	s.secrets = func(string) keyStore { return memoryKeys{} }
	v, err := s.session(workPacket{Scope: strings.Repeat("a", 64), Kind: "trial", Frame: "trial_plugin_page"})
	if err != nil {
		t.Fatal(err)
	}
	provider, err := v.w.SaveProvider(mockProvider(origin.String()+"/v1"), demoKey)
	if err != nil {
		t.Fatal(err)
	}
	if err = v.w.SelectModel(provider.ID + ":deepseek-flash"); err != nil {
		t.Fatal(err)
	}
	if err = v.w.saveRunSettings(RunSettings{Video: "all", Workers: 2}); err != nil {
		t.Fatal(err)
	}
	if err = s.serve(t.Context(), os.Stdin, os.Stdout); err != nil {
		t.Fatal(err)
	}
	// Validate the generated YAML with Test's parser, without executing it or
	// asking the counting model to interpret another task.
	var yaml []TestCase
	for _, c := range v.w.Library().Cases {
		if c.Mode == "yaml" {
			yaml = append(yaml, TestCase{Mode: "yaml", YAML: c.YAML})
		}
	}
	if len(yaml) != 1 {
		t.Fatal("missing YAML copy")
	}
	if needsModel, checkErr := v.w.prepareYAML(yaml); checkErr != nil || !needsModel || yaml[0].URL != origin.String()+"/" || !strings.Contains(yaml[0].YAML, "aiAssert") {
		t.Fatal("saved YAML did not round-trip", checkErr)
	}
	fmt.Fprintln(os.Stderr, "Verified the saved YAML with the Test parser without executing it")
	history, err := v.w.History()
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range history {
		if r.Source != "trial" || r.Browser != "headless" || len(r.Cases) != 1 {
			t.Fatal("invalid trial history")
		}
		if r.Cases[0].Mode == "ai" && r.Status == "passed" {
			dir := filepath.Join(v.w.home, "runs", r.ID)
			if !r.Replay || !r.Report || !fileExists(filepath.Join(dir, "midscene.html")) || !fileExists(filepath.Join(dir, "playwright-0.json")) {
				t.Fatal("missing Midscene report or standalone draft")
			}
			fmt.Fprintln(os.Stderr, "Verified Midscene HTML, independent draft and replay index")
			// The fixture owns this temporary directory. Verify the two independent
			// recovery paths without touching the user's history or issuing a run.
			if err = os.Remove(filepath.Join(dir, "midscene.html")); err != nil {
				t.Fatal(err)
			}
			body, readErr := v.w.GeneratedScript(t.Context(), r.ID, 0)
			if readErr != nil || !strings.Contains(body, "准备周报") {
				t.Fatal("draft lost when the report was removed", readErr)
			}
			for _, name := range []string{"playwright-0.json", "timeline.json", "timeline-draft.json", "timeline-trial.json"} {
				if err = os.Remove(filepath.Join(dir, name)); err != nil && !os.IsNotExist(err) {
					t.Fatal(err)
				}
			}
			if _, err = v.w.GeneratedScript(t.Context(), r.ID, 0); err == nil {
				t.Fatal("draft invented without evidence")
			}
			fmt.Fprintln(os.Stderr, "Verified draft-only recovery and missing-evidence rejection")
		}
	}
}
