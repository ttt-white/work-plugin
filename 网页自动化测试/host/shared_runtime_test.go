package backend

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSharedRuntimeProvisionAndReuse(t *testing.T) {
	r := newWebRuntime(t.TempDir())
	defer r.close()
	if source := os.Getenv("WEB_ARCHIVE"); source != "" {
		input, err := os.Open(source)
		if err != nil {
			t.Fatal(err)
		}
		defer input.Close()
		path := r.offlineFiles(webRelease)[0]
		if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		output, err := os.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		_, err = io.Copy(output, input)
		closeErr := output.Close()
		if err != nil || closeErr != nil {
			t.Fatal(err, closeErr)
		}
	}
	if r.findArchive(webRelease) == "" {
		t.Skip("shared runtime resource not built for this platform")
	}
	ctx := context.Background()
	valid := func() bool { return true }
	packet := webEnvelope{Kind: "web", Scope: strings.Repeat("a", 64), Frame: strings.Repeat("b", 22), Method: "testing.runtime.status"}
	packet.Method = "testing.assets.list"
	if _, err := r.request(ctx, packet, valid); err != nil {
		t.Fatal("first asset read did not load cached service", err)
	}
	packet.Method = "testing.runtime.status"
	raw, err := r.request(ctx, packet, valid)
	if err != nil {
		_, verifyErr := verifyWebPackage(ctx, r.bins, webRelease.Pin)
		t.Fatalf("status: %v; available: %v; archive: %s; pins: %v; verification: %v", err, webRelease.available(), r.findArchive(webRelease), r.pins, verifyErr)
	}
	var cold struct{ Tools bool }
	if json.Unmarshal(raw, &cold) != nil || !cold.Tools {
		t.Fatal("cached service did not inspect local components", string(raw))
	}
	packet.Method = "testing.runtime.ensure"
	packet.Params = json.RawMessage(`{"component":"tools"}`)
	raw, err = r.request(ctx, packet, valid)
	if err != nil {
		t.Fatal(err)
	}
	var installed struct {
		Tools, Shared bool
		Components    []struct{ ID, Path, Version, MinimumVersion string }
	}
	if json.Unmarshal(raw, &installed) != nil || !installed.Tools || !installed.Shared || len(installed.Components) < 4 {
		t.Fatal("shared runtime not ready", string(raw))
	}
	path := filepath.Join(r.bins, webTarget(), webRelease.Pin, "integrity.json")
	first, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	packet.Kind = "trial"
	packet.Scope = strings.Repeat("c", 64)
	packet.Method = "testing.runtime.status"
	packet.Approved = false
	raw, err = r.request(ctx, packet, valid)
	if err != nil {
		t.Fatal(err)
	}
	var trial struct {
		Tools      bool
		Components json.RawMessage
	}
	if json.Unmarshal(raw, &trial) != nil || !trial.Tools {
		t.Fatal("trial cannot reuse", string(raw))
	}
	packet.Method = "testing.runtime.ensure"
	raw, err = r.request(ctx, packet, valid)
	if err != nil {
		t.Fatal(err)
	}
	var repeated struct {
		Tools bool
		ID    string
	}
	if json.Unmarshal(raw, &repeated) != nil || !repeated.Tools || repeated.ID != "" {
		t.Fatal("duplicate install", string(raw))
	}
	last, err := os.Stat(path)
	if err != nil || !last.ModTime().Equal(first.ModTime()) {
		t.Fatal("runtime installed again", err)
	}
}
