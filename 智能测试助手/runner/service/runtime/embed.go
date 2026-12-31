// Package runtime embeds the version manifest used to package the runner.
package runtime

import _ "embed"

//go:embed manifest.json
var Manifest []byte
