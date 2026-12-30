package main

import (
	"bytes"
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/egoist/mygo"
)

func TestWorkLocalCredentialsPersistAndStayIsolated(t *testing.T) {
	home := t.TempDir()
	scope := strings.Repeat("a", 64)
	open := func(kind string) (*workServer, keyStore) {
		s := newWorkServer(t.TempDir(), home, 1)
		v, err := s.session(workPacket{Scope: scope, Kind: kind, Frame: rand.Text()})
		if err != nil {
			t.Fatal(err)
		}
		return s, v.w.store
	}
	first, store := open("api")
	value := []byte("local-private-fixture")
	if err := store.Set("../../login", value); err != nil {
		t.Fatal(err)
	}
	first.close()
	second, reloaded := open("api")
	defer second.close()
	got, err := reloaded.Get("../../login")
	if err != nil || !bytes.Equal(got, value) {
		t.Fatalf("restart lost credential: %q, %v", got, err)
	}
	for _, kind := range []string{"web", "trial", "desktop"} {
		server, other := open(kind)
		if _, err := other.Get("../../login"); !errors.Is(err, mygo.ErrSecretNotFound) {
			t.Fatalf("shared %s credentials: %v", kind, err)
		}
		server.close()
	}
	local := reloaded.(*workLocalKeys)
	if filepath.Dir(local.path("../../login")) != local.dir {
		t.Fatal("credential key escaped project")
	}
	if runtime.GOOS != "windows" {
		for path, mode := range map[string]os.FileMode{local.dir: 0700, local.path("../../login"): 0600} {
			info, err := os.Stat(path)
			if err != nil || info.Mode().Perm() != mode {
				t.Fatalf("unsafe permissions: %s %v %v", path, info, err)
			}
		}
	}
	if err := reloaded.Set("../../login", []byte{}); err != nil {
		t.Fatal(err)
	}
	if data, err := reloaded.Get("../../login"); err != nil || len(data) != 0 {
		t.Fatalf("empty credential: %q %v", data, err)
	}
	if err := reloaded.Delete("../../login"); err != nil {
		t.Fatal(err)
	}
	if _, err := reloaded.Get("../../login"); !errors.Is(err, mygo.ErrSecretNotFound) {
		t.Fatal("deleted credential survived")
	}
}
