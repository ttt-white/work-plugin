package main

// Completing a run changes the history revision. Only edits to the library or
// flow configuration should invalidate an editor's copy of the assets. Run
// preview validation still uses the full revision and its own input snapshot.
func (v *workSession) apiAssetVersionLocked() string {
	if v.kind != "api" {
		return v.version()
	}
	return digest([]any{"assets/1", v.w.boardEpoch, v.w.generation})[:24]
}
func (v *workSession) apiAssetSnapshot() (Workspace, string) {
	v.w.mu.Lock()
	defer v.w.mu.Unlock()
	return v.w.state, v.apiAssetVersionLocked()
}
