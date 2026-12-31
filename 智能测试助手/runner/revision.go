package main

// A web asset revision changes only on a workspace write or process restart.
// Reading the library and its token under one lock avoids binding a stale
// snapshot to a newer revision while an authorized scheduled run updates it.
func (v *workSession) libraryVersion() (Workspace, string) {
	w := v.w
	w.mu.Lock()
	defer w.mu.Unlock()
	rev := w.revision.Load()
	if v.kind == "web" {
		rev = w.generation
	}
	return w.state, digest([]any{w.boardEpoch, rev})[:24]
}

func (v *workSession) version() string {
	_, revision := v.libraryVersion()
	return revision
}
