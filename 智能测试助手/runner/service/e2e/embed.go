// Package e2e embeds the runner assets used by the desktop app.
package e2e

import _ "embed"

//go:embed examples.json
var Examples []byte

//go:embed families.json
var Families []byte

//go:embed replay-viewer.js
var ReplayViewer string
