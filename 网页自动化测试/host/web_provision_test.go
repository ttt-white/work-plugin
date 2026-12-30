package backend

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWebTestingRuntimeDownload(t *testing.T) {
	content := []byte("reviewed runtime archive fixture")
	served := content
	requests := 0
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests++
		_, _ = w.Write(served)
	}))
	defer server.Close()
	previous := webArchiveClient
	webArchiveClient = server.Client()
	t.Cleanup(func() { webArchiveClient = previous })
	a := webArchive{Name: "runtime.zip", Target: webTarget(), Pin: strings.Repeat("a", 64), SHA: webDigest(content), Size: int64(len(content)), URL: server.URL + "/runtime.zip"}
	r := newWebRuntime(t.TempDir())
	dest := r.offlineFiles(a)[0]
	valid := func() bool { return true }
	if err := r.downloadArchive(context.Background(), a, valid); err != nil {
		t.Fatal(err)
	}
	for _, damaged := range [][]byte{[]byte("short"), []byte(strings.Repeat("x", len(content))), append(content, 'x')} {
		served = damaged
		if err := r.downloadArchive(context.Background(), a, valid); err == nil {
			t.Fatal("accepted damaged download")
		}
		if kept, _ := os.ReadFile(dest); string(kept) != string(content) {
			t.Fatal("overwrote verified cache")
		}
	}
	files, err := os.ReadDir(filepath.Dir(dest))
	if err != nil || len(files) != 1 {
		t.Fatal("download staging files leaked", files, err)
	}
	before := requests
	if err := r.downloadArchive(context.Background(), a, func() bool { return false }); err == nil || requests != before {
		t.Fatal("revoked request downloaded an archive")
	}
	for _, url := range []string{"http://example.invalid/runtime.zip", "https://example.invalid/other.zip", "https://example.invalid/runtime.zip?override=1"} {
		a.URL = url
		if a.downloadable() {
			t.Fatal("accepted invalid reviewed URL", url)
		}
	}
}

func TestWebTestingRuntimeDownloadReview(t *testing.T) {
	previous := webRelease
	webRelease = webArchive{Name: "review-fixture.zip", Target: webTarget(), Pin: strings.Repeat("b", 64), SHA: strings.Repeat("c", 64), Size: 10, URL: "https://example.invalid/review-fixture.zip"}
	t.Cleanup(func() { webRelease = previous })
	r := newWebRuntime(t.TempDir())
	defer r.close()
	p := webEnvelope{Method: "testing.runtime.ensure", Params: json.RawMessage(`{"component":"tools"}`)}
	raw, err := r.request(context.Background(), p, func() bool { return true })
	if err != nil {
		t.Fatal(err)
	}
	var reply struct{ Approval *webReview }
	if json.Unmarshal(raw, &reply) != nil || reply.Approval == nil || reply.Approval.Form != "download" {
		t.Fatal("missing download review", string(raw))
	}
	p.Approved = true
	if _, err = r.request(context.Background(), p, func() bool { return true }); err == nil {
		t.Fatal("unbound approval accepted")
	}
}
