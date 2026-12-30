//go:build workrunner

package main

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func sharedFixture(t *testing.T, root, name, version string) {
	t.Helper()
	dir := filepath.Join(root, "node_modules", filepath.FromSlash(name))
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := writeJSON(filepath.Join(dir, "package.json"), map[string]string{"version": version}); err != nil {
		t.Fatal(err)
	}
}
func TestSharedMinimumComponents(t *testing.T) {
	for _, entry := range []struct {
		version string
		ready   bool
	}{{verified.Midscene, true}, {"99.0.0", true}, {"1.0.0", false}, {verified.Midscene + "-beta.1", false}, {"", false}} {
		root := t.TempDir()
		for _, name := range []string{"core", "shared", "web"} {
			sharedFixture(t, root, "@midscene/"+name, entry.version)
		}
		if got := componentMatches(root, "midscene"); got != entry.ready {
			t.Fatalf("version %q: %v", entry.version, got)
		}
	}
	root := t.TempDir()
	sharedFixture(t, root, "js-yaml", "99.0.0")
	sharedFixture(t, root, "dotenv", "99.0.0")
	if !componentMatches(root, "base") {
		t.Fatal("newer base components rejected")
	}
	sharedFixture(t, root, "dotenv", "1.0.0")
	if componentMatches(root, "base") {
		t.Fatal("old dotenv accepted")
	}
}
func TestSharedLocalNodeAndModules(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture")
	}
	home, root, local := t.TempDir(), t.TempDir(), t.TempDir()
	oldNodes, oldRoots := sharedNodeCandidates, sharedModuleRoots
	t.Cleanup(func() { sharedNodeCandidates = oldNodes; sharedModuleRoots = oldRoots })
	node := filepath.Join(local, "node")
	fallback := filepath.Join(root, "tools", nodeName)
	_ = os.MkdirAll(filepath.Dir(fallback), 0700)
	_ = os.WriteFile(fallback, []byte("#!/bin/sh\necho v24.2.0\n"), 0700)
	sharedNodeCandidates = func() []string { return []string{node} }
	sharedModuleRoots = func(string, string) []string { return []string{local} }
	w := &Workbench{root: root, home: t.TempDir()}
	w.work = &workSession{server: &workServer{home: home}}
	for _, version := range []string{"24.0.0", "26.15.1", "23.9.9"} {
		_ = os.WriteFile(node, []byte("#!/bin/sh\necho v"+version+"\n"), 0700)
		path, actual, _ := w.selectNode(context.Background())
		want := node
		if version == "23.9.9" {
			want = fallback
		}
		if path != want || actual == "" {
			t.Fatalf("node %s: %s %s", version, path, actual)
		}
	}
	_ = os.WriteFile(node, []byte("#!/bin/sh\necho v26.15.1\n"), 0700)
	for _, name := range []string{"core", "shared", "web"} {
		sharedFixture(t, local, "@midscene/"+name, "99.0.0")
	}
	if w.activeDir("midscene") != local {
		t.Fatal("newer local SDK not preferred")
	}
	sharedFixture(t, local, "@midscene/web", "1.0.0")
	if w.activeDir("midscene") == local {
		t.Fatal("incomplete local SDK accepted")
	}
	sharedFixture(t, local, "playwright", "99.0.0")
	_ = os.WriteFile(filepath.Join(local, "node_modules/playwright/cli.js"), nil, 0600)
	p := w.paths(node)
	p.locateNPM(context.Background(), w.home)
	if p.playwright != filepath.Join(local, "node_modules/playwright") {
		t.Fatal("newer local Playwright not preferred")
	}
}
func TestSharedInstallAcrossProjects(t *testing.T) {
	shared := t.TempDir()
	makeWorkbench := func() *Workbench {
		w := &Workbench{home: t.TempDir()}
		w.work = &workSession{server: &workServer{home: shared}}
		return w
	}
	a, b := makeWorkbench(), makeWorkbench()
	if a.runtimeDir("base") != b.runtimeDir("base") || a.runtimeInstaller() != b.runtimeInstaller() {
		t.Fatal("runtime duplicated across projects")
	}
	i := a.runtimeInstaller()
	i.mu.Lock()
	i.job = RuntimeInstall{ID: "shared-job", Status: "running"}
	canceled := false
	i.cancel = func() { canceled = true }
	i.mu.Unlock()
	status, err := b.installStatus("shared-job")
	if err != nil || status.ID != "shared-job" {
		t.Fatal(status, err)
	}
	if err := b.cancelInstall("shared-job"); err != nil || !canceled {
		t.Fatal("shared install cannot be canceled", err)
	}
	lease, err := a.runtimeLease(true)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Close()
	if other, err := b.runtimeLease(true); err == nil {
		other.Close()
		t.Fatal("duplicate install lease granted")
	}
}
