//go:build workrunner

package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func isolateSharedHome(t *testing.T, home string) {
	t.Helper()
	t.Setenv("HOME", home)
	t.Setenv("APPDATA", home)
	t.Setenv("XDG_CONFIG_HOME", home)
}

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
	isolateSharedHome(t, home)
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
	isolateSharedHome(t, shared)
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

func TestSharedWorkbenchComponents(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("APPDATA", home)
	t.Setenv("XDG_CONFIG_HOME", home)
	homes := localRuntimeHomes()
	if len(homes) != 1 {
		t.Fatal("missing native config directory")
	}
	local := homes[0]
	oldRoots := sharedModuleRoots
	sharedModuleRoots = func(string, string) []string { return nil }
	t.Cleanup(func() { sharedModuleRoots = oldRoots })
	w := &Workbench{root: t.TempDir(), home: t.TempDir()}
	w.work = &workSession{server: &workServer{home: t.TempDir()}}
	for _, component := range []string{"base", "midscene", "playwright"} {
		dir := filepath.Join(local, "runtime", component, "99.0.0")
		install := filepath.Join(dir, "install-existing")
		if err := os.MkdirAll(install, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "active"), []byte(filepath.Base(install)), 0600); err != nil {
			t.Fatal(err)
		}
		if component == "base" {
			sharedFixture(t, install, "js-yaml", "99.0.0")
			sharedFixture(t, install, "dotenv", "99.0.0")
		} else if component == "midscene" {
			for _, name := range []string{"core", "shared", "web"} {
				sharedFixture(t, install, "@midscene/"+name, "99.0.0")
			}
		} else {
			sharedFixture(t, install, "playwright", "99.0.0")
			_ = os.WriteFile(filepath.Join(install, "node_modules/playwright/cli.js"), nil, 0600)
		}
		if component != "playwright" {
			if actual := w.sharedComponent(component); actual != install {
				t.Fatalf("%s: got %s, want existing %s", component, actual, install)
			}
		} else {
			p := w.paths("/missing/node")
			p.locateNPM(context.Background(), w.home)
			if p.playwright != filepath.Join(install, "node_modules/playwright") {
				t.Fatal("existing Playwright ignored", p.playwright)
			}
		}
	}
	// Ignore an incomplete higher-version install and retain the bundled fallback.
	sharedFixture(t, filepath.Join(local, "runtime/midscene/99.0.0/install-existing"), "@midscene/web", "1.0.0")
	if got := w.sharedComponent("midscene"); got != filepath.Join(w.root, "tools/midscene") {
		t.Fatal("incomplete existing SDK accepted", got)
	}
}

func TestSharedWorkerInstallLock(t *testing.T) {
	isolateSharedHome(t, t.TempDir())
	w := &Workbench{work: &workSession{server: &workServer{home: t.TempDir()}}}
	unlock, err := w.sharedInstallLock(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(w.runtimeHome(), ".install-lock")
	ownerFile := filepath.Join(path, "owner.json")
	var owner sharedInstallOwner
	raw, err := os.ReadFile(ownerFile)
	if err != nil || json.Unmarshal(raw, &owner) != nil || owner.PID != os.Getpid() || owner.CreatedAt <= 0 || owner.Token == "" {
		t.Fatal("invalid shared owner", string(raw), err)
	}
	// The Node Worker uses the same JSON shape. A live old owner is retained.
	owner.CreatedAt = 1
	if err := writeJSON(ownerFile, owner); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Millisecond)
	defer cancel()
	if release, err := w.sharedInstallLock(ctx); !errors.Is(err, context.DeadlineExceeded) {
		if release != nil {
			release()
		}
		t.Fatal("live Worker lock ignored", err)
	}
	unlock()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("lock not released", err)
	}
	// A lock whose owner never committed can be recovered after ten minutes.
	if err := os.Mkdir(path, 0700); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-11 * time.Minute)
	if err := os.Chtimes(path, old, old); err != nil {
		t.Fatal(err)
	}
	unlock, err = w.sharedInstallLock(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	// A replaced owner token belongs to another installation.
	owner.Token = "different-worker"
	if err := writeJSON(ownerFile, owner); err != nil {
		t.Fatal(err)
	}
	unlock()
	if _, err := os.Stat(path); err != nil {
		t.Fatal("released another owner's lock", err)
	}
}

func TestSharedModulesAcrossNodePrefixes(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Unix version-manager layout")
	}
	home := t.TempDir()
	oldNodes := sharedNodeCandidates
	t.Cleanup(func() { sharedNodeCandidates = oldNodes })
	selected := filepath.Join(home, "system/bin/node")
	other := filepath.Join(home, "nvm/versions/node/v26.0.0/bin/node")
	if err := os.MkdirAll(filepath.Dir(other), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(other, []byte("#!/bin/sh\necho v26.0.0\n"), 0700); err != nil {
		t.Fatal(err)
	}
	sharedNodeCandidates = func() []string { return []string{selected, other, other} }
	want := filepath.Join(home, "nvm/versions/node/v26.0.0/lib")
	count := 0
	for _, root := range moduleRoots(selected, home) {
		if root == want {
			count++
		}
	}
	if count != 1 {
		t.Fatal("other Node prefix missing or duplicated", count)
	}
}
