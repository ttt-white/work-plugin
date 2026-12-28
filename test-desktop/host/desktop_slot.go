// Included only in Work builds that also ship the shared testing runtime.
package backend

import (
	"context"
	"encoding/json"
	"os"
	"sync"
	"time"

	"ttjl/work/internal/desktoptest"
)

// The runner only receives opaque scope, frame and batch identifiers. Its
// shared pipe is serialized with other kinds, and each lease belongs to one
// exact process lifetime. A new process must never inherit an approval.
func (r *webRuntime) desktopSlot(ctx context.Context, o desktoptest.Owner, id string) (context.Context, func(), error) {
	params, _ := json.Marshal(map[string]string{"id": id})
	request := webEnvelope{Frame: o.Frame, Scope: o.Scope, Kind: "desktop", Method: "internal.acquire", Params: params}
	var lifetime <-chan struct{}
	for {
		if ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}
		if !o.Granted || o.Valid == nil || !o.Valid() {
			return nil, nil, errPluginChanged
		}
		if r.mu.TryLock() {
			if r.closed {
				r.mu.Unlock()
				return nil, nil, errWebRestart
			}
			if r.cmd == nil {
				if lifetime != nil {
					r.mu.Unlock()
					return nil, nil, errWebRestart
				}
				if _, err := os.Stat(r.bins); os.IsNotExist(err) {
					// Standalone installation. Also defer launching a newly installed
					// shared runner until the local foreground batch finishes.
					r.localDesktop = true
					r.mu.Unlock()
					return ctx, sync.OnceFunc(func() { r.mu.Lock(); r.localDesktop = false; r.mu.Unlock() }), nil
				}
				start, cancel := context.WithTimeout(ctx, 30*time.Second)
				err := r.launch(start)
				cancel()
				if err != nil {
					r.mu.Unlock()
					return nil, nil, err
				}
			}
			if lifetime == nil {
				lifetime = r.done
			}
			if lifetime != r.done || ctx.Err() != nil {
				r.mu.Unlock()
				return nil, nil, errWebRestart
			}
			select {
			case <-lifetime:
				r.stopLocked()
				r.mu.Unlock()
				return nil, nil, errWebRestart
			default:
			}
			// A user cancellation must never kill another plugin's process. Finish
			// this bounded request, then release any late grant without dispatching.
			deadline, end := context.WithTimeout(context.Background(), 5*time.Second)
			data, err := r.exchange(deadline, request)
			end()
			var accepted bool
			if err != nil || json.Unmarshal(data, &accepted) != nil {
				r.mu.Unlock()
				return nil, nil, errWebRestart
			}
			r.mu.Unlock()
			if accepted {
				break
			}
		}
		select {
		case <-ctx.Done():
			return nil, nil, ctx.Err()
		case <-lifetime:
			return nil, nil, errWebRestart
		case <-time.After(120 * time.Millisecond):
		}
	}
	lease, cancel := context.WithCancel(ctx)
	go func() {
		select {
		case <-lifetime:
			cancel()
		case <-lease.Done():
		}
	}()
	release := sync.OnceFunc(func() {
		cancel()
		r.mu.Lock()
		defer r.mu.Unlock()
		if r.closed || r.cmd == nil || r.done != lifetime {
			return
		}
		select {
		case <-lifetime:
			return
		default:
		}
		request.Method = "internal.release"
		deadline, end := context.WithTimeout(context.Background(), 5*time.Second)
		defer end()
		_, _ = r.exchange(deadline, request)
	})
	select {
	case <-lifetime:
		release()
		return nil, nil, errWebRestart
	default:
	}
	if ctx.Err() != nil || !o.Valid() {
		release()
		return nil, nil, errPluginChanged
	}
	return lease, release, nil
}
