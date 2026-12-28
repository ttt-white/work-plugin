package backend

import (
	"context"
	"crypto/rand"
	"os"
	"strings"
	"testing"
	"time"

	"ttjl/work/internal/desktoptest"
)

// Exercise the actual signed-off local runtime package over Work's private
// pipe. No business libraries, HTTP requests, browser or desktop actions.
func TestDesktopSharedSlot(t *testing.T) {
	bins := os.Getenv("WORK_DESKTOP_BINS")
	if bins == "" {
		t.Skip("set WORK_DESKTOP_BINS to the testing runtime root")
	}
	r := newWebRuntime(t.TempDir())
	defer r.close()
	o := desktoptest.Owner{Granted: true, Scope: strings.Repeat("a", 64), Frame: rand.Text(), Valid: func() bool { return true }}
	ctx, cancel := context.WithTimeout(t.Context(), 18*time.Second)
	defer cancel()
	_, alone, e := r.desktopSlot(ctx, o, rand.Text())
	if e != nil || !r.localDesktop {
		t.Fatal("standalone unavailable", e)
	}
	alone()
	r.bins = bins
	one, release1, e := r.desktopSlot(ctx, o, rand.Text())
	if e != nil || r.cmd == nil {
		t.Fatal("runtime not started", e)
	}
	defer release1()
	two, release2, e := r.desktopSlot(ctx, o, rand.Text())
	if e != nil {
		t.Fatal(e)
	}
	defer release2()
	full, stop := context.WithTimeout(ctx, 320*time.Millisecond)
	defer stop()
	if _, _, e := r.desktopSlot(full, o, rand.Text()); e == nil || full.Err() == nil {
		t.Fatal("third grant exceeded global limit")
	}
	if one.Err() != nil || two.Err() != nil {
		t.Fatal("cancelled queue disrupted active slots")
	}
	release1()
	release1()
	three, release3, e := r.desktopSlot(ctx, o, rand.Text())
	if e != nil || one.Err() == nil || two.Err() != nil {
		t.Fatal("incorrect release", e)
	}
	defer release3()
	if e := r.cmd.Process.Kill(); e != nil {
		t.Fatal(e)
	} // only the test's own subprocess
	for _, lease := range []context.Context{two, three} {
		select {
		case <-lease.Done():
		case <-time.After(3 * time.Second):
			t.Fatal("disconnected process retained a grant")
		}
	}
	t.Log("limit=2, cancelled queued request held no capacity, released slot reused, both live leases stopped on disconnect")
}
