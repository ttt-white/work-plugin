//go:build workrunner

package main
import ("path/filepath"; "runtime")
func packagedRuntime(exe string) string {
	var dir string
	if runtime.GOOS == "windows" {
		dir = filepath.Join(filepath.Dir(exe), "runner")
	} else if filepath.Base(filepath.Dir(exe)) == "MacOS" {
		dir = filepath.Join(filepath.Dir(exe), "..", "Resources", "runner")
	} else {
		return ""
	}
	if fileExists(filepath.Join(dir, "runtime", "manifest.json")) && fileExists(filepath.Join(dir, "e2e", "playwright.config.ts")) {
		return dir
	}
	return ""
}
